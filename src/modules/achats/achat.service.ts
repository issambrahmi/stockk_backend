import { pool } from '../../config/db';
import { RowDataPacket, ResultSetHeader, PoolConnection } from 'mysql2/promise';
import { ApiError } from '../../utils/ApiError';

// creates a product inside an existing transaction, returns its id
async function createProductTx(conn: PoolConnection, line: any): Promise<number> {
  if (!line.designation) throw new ApiError(400, 'new product line needs a designation');
  const [r] = await conn.query<ResultSetHeader>(
    `INSERT INTO products (designation, quantite, prix_achat, prix_vente, date_expiration)
     VALUES (?, 0, ?, ?, ?)`,
    [
      line.designation,
      Number(line.prix_achat) || 0,
      Number(line.prix_vente) || 0,
      line.date_expiration || null,
    ]
  );
  const productId = r.insertId;

  const barcodes: string[] = Array.isArray(line.barcodes) ? line.barcodes.filter(Boolean) : [];
  for (const code of barcodes) {
    await conn.query('INSERT INTO product_barcodes (product_id, barcode) VALUES (?, ?)', [productId, code]);
  }
  return productId;
}

export async function createAchat(b: any) {
  if (!b.numero) throw new ApiError(400, 'numero is required');
  if (!Array.isArray(b.items) || b.items.length === 0)
    throw new ApiError(400, 'at least one item is required');

  const paye = Number(b.paye) || 0;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // 1) insert achat header (total filled after items)
    const [ah] = await conn.query<ResultSetHeader>(
      `INSERT INTO achats (numero, fournisseur_id, user_id, date_achat, total, paye)
       VALUES (?, ?, ?, ?, 0, ?)`,
      [b.numero, b.fournisseur_id ?? null, b.user_id ?? null, b.date_achat ?? null, paye]
    );
    const achatId = ah.insertId;

    // 2) process each line
    let total = 0;
    for (const line of b.items) {
      const qty       = Number(line.quantite);
      const prixAchat = Number(line.prix_achat);
      if (!qty || qty <= 0)                   throw new ApiError(400, 'each item needs quantite > 0');
      if (prixAchat < 0 || isNaN(prixAchat))  throw new ApiError(400, 'invalid prix_achat');

      // create product if it doesn't exist
      let productId = line.product_id ? Number(line.product_id) : null;
      if (!productId) {
        productId = await createProductTx(conn, line);
      } else {
        const [chk] = await conn.query<RowDataPacket[]>('SELECT id FROM products WHERE id = ?', [productId]);
        if (!chk.length) throw new ApiError(404, `product ${productId} not found`);
      }

      const lineTotal = qty * prixAchat;
      total += lineTotal;

      await conn.query(
        `INSERT INTO achat_items (achat_id, product_id, quantite, prix_achat, prix_vente, prix_total)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [achatId, productId, qty, prixAchat, line.prix_vente ?? null, lineTotal]
      );

      // update product: restock + new prix_achat, and prix_vente only if provided
      if (line.prix_vente !== undefined && line.prix_vente !== null && line.prix_vente !== '') {
        await conn.query(
          `UPDATE products SET quantite = quantite + ?, prix_achat = ?, prix_vente = ? WHERE id = ?`,
          [qty, prixAchat, Number(line.prix_vente), productId]
        );
      } else {
        await conn.query(
          `UPDATE products SET quantite = quantite + ?, prix_achat = ? WHERE id = ?`,
          [qty, prixAchat, productId]
        );
      }

      // optional expiry date (from bill import or manual entry)
      if (line.date_expiration) {
        await conn.query(
          `UPDATE products SET date_expiration = ? WHERE id = ?`,
          [line.date_expiration, productId]
        );
      }
    }

    // 3) set the real total
    await conn.query('UPDATE achats SET total = ? WHERE id = ?', [total, achatId]);

    // 4) credit: if underpaid, the rest is owed to the fournisseur
    const reste = total - paye;
    if (reste > 0) {
      if (!b.fournisseur_id)
        throw new ApiError(400, 'fournisseur is required when the achat is not fully paid');
      await conn.query(
        `INSERT INTO fournisseur_credits (fournisseur_id, type, montant, note, achat_id)
         VALUES (?, 'credit', ?, ?, ?)`,
        [b.fournisseur_id, reste, `Achat ${b.numero}`, achatId]
      );
    }

    await conn.commit();
    return getAchatById(achatId);
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

export async function listAchats(q: any) {
  const where: string[] = [];
  const params: any[] = [];

  if (q.search)      { where.push('a.numero LIKE ?');      params.push(`%${q.search}%`); }
  if (q.fournisseur) { where.push('a.fournisseur_id = ?'); params.push(Number(q.fournisseur)); }
  if (q.user)        { where.push('a.user_id = ?');        params.push(Number(q.user)); }
  if (q.date_from)   { where.push('a.date_achat >= ?');    params.push(q.date_from); }
  if (q.date_to)     { where.push('a.date_achat <= ?');    params.push(q.date_to); }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const order    = String(q.order).toLowerCase() === 'asc' ? 'ASC' : 'DESC';

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       a.id, a.numero, a.fournisseur_id, f.nom AS fournisseur_nom,
       a.user_id, u.nom AS user_nom,
       a.date_achat, a.total, a.paye, (a.total - a.paye) AS reste,
       (SELECT COUNT(*) FROM achat_items ai WHERE ai.achat_id = a.id) AS nb_articles,
       a.created_at
     FROM achats a
     LEFT JOIN fournisseurs f ON f.id = a.fournisseur_id
     LEFT JOIN users u        ON u.id = a.user_id
     ${whereSql}
     ORDER BY a.date_achat ${order}, a.id ${order}`,
    params
  );
  return { data: rows };
}

export async function getAchatById(id: number) {
  const [head] = await pool.query<RowDataPacket[]>(
    `SELECT
       a.id, a.numero, a.fournisseur_id, f.nom AS fournisseur_nom,
       a.user_id, u.nom AS user_nom,
       a.date_achat, a.total, a.paye, (a.total - a.paye) AS reste, a.created_at
     FROM achats a
     LEFT JOIN fournisseurs f ON f.id = a.fournisseur_id
     LEFT JOIN users u        ON u.id = a.user_id
     WHERE a.id = ?`, [id]
  );
  if (!head.length) throw new ApiError(404, 'Achat not found');

  const [items] = await pool.query<RowDataPacket[]>(
    `SELECT ai.id, ai.product_id, p.designation, ai.quantite, ai.prix_achat, ai.prix_vente, ai.prix_total
     FROM achat_items ai
     LEFT JOIN products p ON p.id = ai.product_id
     WHERE ai.achat_id = ?`, [id]
  );

  return { ...head[0], items };
}

// delete = reverse stock + reverse the original credit, then remove
export async function deleteAchat(id: number) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [chk] = await conn.query<RowDataPacket[]>('SELECT id FROM achats WHERE id = ?', [id]);
    if (!chk.length) throw new ApiError(404, 'Achat not found');

    const [items] = await conn.query<RowDataPacket[]>(
      'SELECT product_id, quantite FROM achat_items WHERE achat_id = ?', [id]
    );
    for (const it of items as any[]) {
      await conn.query('UPDATE products SET quantite = quantite - ? WHERE id = ?', [it.quantite, it.product_id]);
    }

    await conn.query("DELETE FROM fournisseur_credits WHERE achat_id = ? AND type = 'credit'", [id]);
    await conn.query('DELETE FROM achats WHERE id = ?', [id]);

    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}
