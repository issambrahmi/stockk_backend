import { pool } from '../../config/db';
import { RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import { ApiError } from '../../utils/ApiError';

/**
 * Create a POS sale.
 * body: {
 *   numero?, client_id?, user_id?, date_vente?, paye?, remise? (extra ticket discount),
 *   items: [ { product_id, quantite, prix_vente?, remise? } ]
 * }
 * - quantite may be a weight (e.g. 1.75 kg) since stock is DECIMAL.
 * - prix_vente defaults to the product's current prix_vente when omitted.
 * - line total = quantite*prix_vente - remise; ticket total subtracts an
 *   optional ticket-level remise on top.
 * - stock is decremented; if paye < total the rest becomes a client credit.
 */
export async function createVente(b: any) {
  if (!Array.isArray(b.items) || b.items.length === 0)
    throw new ApiError(400, 'at least one item is required');

  const numero = b.numero && String(b.numero).trim() ? String(b.numero).trim() : `V-${Date.now()}`;
  const paye = Number(b.paye) || 0;
  const ticketRemise = Number(b.remise) || 0;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // 1) header (totals filled after items)
    const [vh] = await conn.query<ResultSetHeader>(
      `INSERT INTO ventes (numero, client_id, user_id, date_vente, total, remise, paye)
       VALUES (?, ?, ?, ?, 0, 0, ?)`,
      [numero, b.client_id ?? null, b.user_id ?? null, b.date_vente ?? null, paye]
    );
    const venteId = vh.insertId;

    // 2) process each line
    let subtotal = 0;      // sum of line totals (after line remises)
    let lineRemises = 0;   // sum of line-level discounts (for reporting)

    for (const line of b.items) {
      const productId = Number(line.product_id);
      const qty = Number(line.quantite);
      if (!productId) throw new ApiError(400, 'each sale item needs a product_id');
      if (!qty || qty <= 0) throw new ApiError(400, 'each item needs quantite > 0');

      const [prows] = await conn.query<RowDataPacket[]>(
        'SELECT id, designation, quantite, prix_vente FROM products WHERE id = ?', [productId]
      );
      if (!prows.length) throw new ApiError(404, `product ${productId} not found`);
      const product = prows[0] as any;

      // sale price: explicit line price, else the product's current price
      const prixVente =
        line.prix_vente !== undefined && line.prix_vente !== null && line.prix_vente !== ''
          ? Number(line.prix_vente)
          : Number(product.prix_vente);
      if (isNaN(prixVente) || prixVente < 0) throw new ApiError(400, 'invalid prix_vente');

      const remise = Number(line.remise) || 0;
      if (remise < 0) throw new ApiError(400, 'remise cannot be negative');

      // NOTE: overselling is allowed — stock may go negative on purpose.

      const lineTotal = Math.max(0, qty * prixVente - remise);
      subtotal += lineTotal;
      lineRemises += remise;

      await conn.query(
        `INSERT INTO vente_items (vente_id, product_id, quantite, prix_vente, remise, prix_total)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [venteId, productId, qty, prixVente, remise, lineTotal]
      );

      // decrement stock
      await conn.query('UPDATE products SET quantite = quantite - ? WHERE id = ?', [qty, productId]);
    }

    // 3) final total (line totals minus any ticket-level remise)
    const total = Math.max(0, subtotal - ticketRemise);
    const remiseTotal = lineRemises + ticketRemise;
    await conn.query('UPDATE ventes SET total = ?, remise = ? WHERE id = ?', [total, remiseTotal, venteId]);

    // 4) unpaid remainder -> client credit (debt)
    const reste = total - paye;
    if (reste > 0) {
      if (!b.client_id)
        throw new ApiError(400, 'client is required when the sale is not fully paid');
      await conn.query(
        `INSERT INTO client_credits (client_id, type, montant, note, vente_id)
         VALUES (?, 'credit', ?, ?, ?)`,
        [b.client_id, reste, `Vente ${numero}`, venteId]
      );
    }

    await conn.commit();
    return getVenteById(venteId);
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

// Daily (or ranged) sales summary for the POS dashboard.
// Filters: ?date=YYYY-MM-DD (single day, default today) OR ?date_from&?date_to,
// plus optional ?user. Sales count on their date_vente, falling back to the
// day they were created.
export async function getSalesSummary(q: any) {
  const day = 'COALESCE(v.date_vente, DATE(v.created_at))';
  const where: string[] = [];
  const params: any[] = [];

  if (q.date_from || q.date_to) {
    if (q.date_from) { where.push(`${day} >= ?`); params.push(q.date_from); }
    if (q.date_to)   { where.push(`${day} <= ?`); params.push(q.date_to); }
  } else {
    where.push(`${day} = ?`);
    params.push(q.date || new Date().toISOString().slice(0, 10)); // default: today
  }
  if (q.user) { where.push('v.user_id = ?'); params.push(Number(q.user)); }

  const whereSql = `WHERE ${where.join(' AND ')}`;

  // headline totals
  const [totals] = await pool.query<RowDataPacket[]>(
    `SELECT
       COUNT(*)                          AS nb_ventes,
       COALESCE(SUM(v.total), 0)         AS chiffre_affaires,
       COALESCE(SUM(v.paye), 0)          AS total_paye,
       COALESCE(SUM(v.total - v.paye),0) AS total_credit,
       COALESCE(SUM(v.remise), 0)        AS total_remise
     FROM ventes v ${whereSql}`,
    params
  );

  // number of article lines + total quantity sold
  const [articles] = await pool.query<RowDataPacket[]>(
    `SELECT
       COUNT(*)                       AS nb_lignes,
       COALESCE(SUM(vi.quantite), 0)  AS total_quantite
     FROM vente_items vi
     JOIN ventes v ON v.id = vi.vente_id
     ${whereSql}`,
    params
  );

  // breakdown per seller
  const [par_user] = await pool.query<RowDataPacket[]>(
    `SELECT
       v.user_id, u.nom AS user_nom,
       COUNT(*)                  AS nb_ventes,
       COALESCE(SUM(v.total), 0) AS chiffre_affaires
     FROM ventes v
     LEFT JOIN users u ON u.id = v.user_id
     ${whereSql}
     GROUP BY v.user_id, u.nom
     ORDER BY chiffre_affaires DESC`,
    params
  );

  // top 5 products by revenue
  const [top_produits] = await pool.query<RowDataPacket[]>(
    `SELECT
       vi.product_id, p.designation,
       COALESCE(SUM(vi.quantite), 0)   AS quantite,
       COALESCE(SUM(vi.prix_total), 0) AS montant
     FROM vente_items vi
     JOIN ventes v    ON v.id = vi.vente_id
     LEFT JOIN products p ON p.id = vi.product_id
     ${whereSql}
     GROUP BY vi.product_id, p.designation
     ORDER BY montant DESC
     LIMIT 5`,
    params
  );

  return {
    ...(totals[0] as any),
    ...(articles[0] as any),
    par_user,
    top_produits,
  };
}

export async function listVentes(q: any) {
  const where: string[] = [];
  const params: any[] = [];

  if (q.search)   { where.push('v.numero LIKE ?');   params.push(`%${q.search}%`); }
  if (q.client)   { where.push('v.client_id = ?');   params.push(Number(q.client)); }
  if (q.user)     { where.push('v.user_id = ?');     params.push(Number(q.user)); }
  if (q.date_from){ where.push('v.date_vente >= ?'); params.push(q.date_from); }
  if (q.date_to)  { where.push('v.date_vente <= ?'); params.push(q.date_to); }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const order    = String(q.order).toLowerCase() === 'asc' ? 'ASC' : 'DESC';

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       v.id, v.numero,
       v.client_id, c.nom AS client_nom,
       v.user_id, u.nom AS user_nom,
       v.date_vente, v.total, v.remise, v.paye, (v.total - v.paye) AS reste,
       (SELECT COUNT(*) FROM vente_items vi WHERE vi.vente_id = v.id) AS nb_articles,
       v.created_at
     FROM ventes v
     LEFT JOIN clients c ON c.id = v.client_id
     LEFT JOIN users u   ON u.id = v.user_id
     ${whereSql}
     ORDER BY v.date_vente ${order}, v.id ${order}`,
    params
  );
  return { data: rows };
}

export async function getVenteById(id: number) {
  const [head] = await pool.query<RowDataPacket[]>(
    `SELECT
       v.id, v.numero,
       v.client_id, c.nom AS client_nom,
       v.user_id, u.nom AS user_nom,
       v.date_vente, v.total, v.remise, v.paye, (v.total - v.paye) AS reste, v.created_at
     FROM ventes v
     LEFT JOIN clients c ON c.id = v.client_id
     LEFT JOIN users u   ON u.id = v.user_id
     WHERE v.id = ?`, [id]
  );
  if (!head.length) throw new ApiError(404, 'Vente not found');

  const [items] = await pool.query<RowDataPacket[]>(
    `SELECT vi.id, vi.product_id, p.designation, vi.quantite, vi.prix_vente, vi.remise, vi.prix_total
     FROM vente_items vi
     LEFT JOIN products p ON p.id = vi.product_id
     WHERE vi.vente_id = ?`, [id]
  );

  return { ...head[0], items };
}

// delete = put stock back + reverse the client credit, then remove
export async function deleteVente(id: number) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [chk] = await conn.query<RowDataPacket[]>('SELECT id FROM ventes WHERE id = ?', [id]);
    if (!chk.length) throw new ApiError(404, 'Vente not found');

    const [items] = await conn.query<RowDataPacket[]>(
      'SELECT product_id, quantite FROM vente_items WHERE vente_id = ?', [id]
    );
    for (const it of items as any[]) {
      await conn.query('UPDATE products SET quantite = quantite + ? WHERE id = ?', [it.quantite, it.product_id]);
    }

    await conn.query("DELETE FROM client_credits WHERE vente_id = ? AND type = 'credit'", [id]);
    await conn.query('DELETE FROM ventes WHERE id = ?', [id]);

    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}
