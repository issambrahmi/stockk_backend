import { pool } from '../../config/db';
import { RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import { ApiError } from '../../utils/ApiError';

/**
 * Create a standalone return (retour): pick product(s) + qty.
 * body: { numero?, client_id?, user_id?, date_retour?, items: [ { product_id, quantite, prix_vente? } ] }
 * - Refund is cash (money out) = sum(quantite * prix_vente).
 * - prix_vente defaults to the product's current selling price.
 * - Returned items are always added back to stock.
 */
export async function createRetour(b: any) {
  if (!Array.isArray(b.items) || b.items.length === 0)
    throw new ApiError(400, 'at least one item is required');

  const numero = b.numero && String(b.numero).trim() ? String(b.numero).trim() : `R-${Date.now()}`;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [rh] = await conn.query<ResultSetHeader>(
      `INSERT INTO retours (numero, client_id, user_id, date_retour, total)
       VALUES (?, ?, ?, ?, 0)`,
      [numero, b.client_id ?? null, b.user_id ?? null, b.date_retour ?? null]
    );
    const retourId = rh.insertId;

    let total = 0;
    for (const line of b.items) {
      const productId = Number(line.product_id);
      const qty = Number(line.quantite);
      if (!productId) throw new ApiError(400, 'each return item needs a product_id');
      if (!qty || qty <= 0) throw new ApiError(400, 'each item needs quantite > 0');

      const [prows] = await conn.query<RowDataPacket[]>(
        'SELECT id, prix_vente FROM products WHERE id = ?', [productId]
      );
      if (!prows.length) throw new ApiError(404, `product ${productId} not found`);

      const prixVente =
        line.prix_vente !== undefined && line.prix_vente !== null && line.prix_vente !== ''
          ? Number(line.prix_vente)
          : Number((prows[0] as any).prix_vente);
      if (isNaN(prixVente) || prixVente < 0) throw new ApiError(400, 'invalid prix_vente');

      const lineTotal = qty * prixVente;
      total += lineTotal;

      await conn.query(
        `INSERT INTO retour_items (retour_id, product_id, quantite, prix_vente, prix_total)
         VALUES (?, ?, ?, ?, ?)`,
        [retourId, productId, qty, prixVente, lineTotal]
      );

      // put the item back in stock
      await conn.query('UPDATE products SET quantite = quantite + ? WHERE id = ?', [qty, productId]);
    }

    await conn.query('UPDATE retours SET total = ? WHERE id = ?', [total, retourId]);

    await conn.commit();
    return getRetourById(retourId);
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

export async function listRetours(q: any) {
  const where: string[] = [];
  const params: any[] = [];
  if (q.search)    { where.push('r.numero LIKE ?');    params.push(`%${q.search}%`); }
  if (q.client)    { where.push('r.client_id = ?');    params.push(Number(q.client)); }
  if (q.user)      { where.push('r.user_id = ?');      params.push(Number(q.user)); }
  if (q.date_from) { where.push('r.date_retour >= ?'); params.push(q.date_from); }
  if (q.date_to)   { where.push('r.date_retour <= ?'); params.push(q.date_to); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const order = String(q.order).toLowerCase() === 'asc' ? 'ASC' : 'DESC';

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       r.id, r.numero,
       r.client_id, c.nom AS client_nom,
       r.user_id, u.nom AS user_nom,
       r.date_retour, r.total,
       (SELECT COUNT(*) FROM retour_items ri WHERE ri.retour_id = r.id) AS nb_articles,
       r.created_at
     FROM retours r
     LEFT JOIN clients c ON c.id = r.client_id
     LEFT JOIN users u   ON u.id = r.user_id
     ${whereSql}
     ORDER BY r.date_retour ${order}, r.id ${order}`,
    params
  );
  return { data: rows };
}

export async function getRetourById(id: number) {
  const [head] = await pool.query<RowDataPacket[]>(
    `SELECT
       r.id, r.numero,
       r.client_id, c.nom AS client_nom,
       r.user_id, u.nom AS user_nom,
       r.date_retour, r.total, r.created_at
     FROM retours r
     LEFT JOIN clients c ON c.id = r.client_id
     LEFT JOIN users u   ON u.id = r.user_id
     WHERE r.id = ?`, [id]
  );
  if (!head.length) throw new ApiError(404, 'Retour not found');

  const [items] = await pool.query<RowDataPacket[]>(
    `SELECT ri.id, ri.product_id, p.designation, ri.quantite, ri.prix_vente, ri.prix_total
     FROM retour_items ri
     LEFT JOIN products p ON p.id = ri.product_id
     WHERE ri.retour_id = ?`, [id]
  );
  return { ...head[0], items };
}

// delete = take the returned stock back out, then remove
export async function deleteRetour(id: number) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [chk] = await conn.query<RowDataPacket[]>('SELECT id FROM retours WHERE id = ?', [id]);
    if (!chk.length) throw new ApiError(404, 'Retour not found');

    const [items] = await conn.query<RowDataPacket[]>(
      'SELECT product_id, quantite FROM retour_items WHERE retour_id = ?', [id]
    );
    for (const it of items as any[]) {
      await conn.query('UPDATE products SET quantite = quantite - ? WHERE id = ?', [it.quantite, it.product_id]);
    }
    await conn.query('DELETE FROM retours WHERE id = ?', [id]);
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}
