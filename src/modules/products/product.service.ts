import { pool } from '../../config/db';
import { RowDataPacket, ResultSetHeader } from 'mysql2';
import { ApiError } from '../../utils/ApiError';

const STATUS_SQL = `
  CASE
    WHEN p.quantite <= p.qnt_alerte      THEN 'faible'
    WHEN p.quantite <= p.qnt_alerte * 3  THEN 'moyene'
    ELSE 'eleve'
  END`;

const BASE_SELECT = `
  SELECT
    p.id, p.designation, p.category_id, c.name AS category_name,
    p.quantite, p.prix_achat, p.prix_vente,
    p.prix_gros, p.prix_semi_gros,
    p.box_qty, p.box_price,
    p.qnt_alerte, p.is_favorite, p.image_url, p.date_expiration,
    (p.quantite * p.prix_achat) AS valeur_achat,
    (p.quantite * p.prix_vente) AS valeur_vente,
    ${STATUS_SQL} AS status,
    GROUP_CONCAT(pb.barcode) AS barcodes,
    p.created_at, p.updated_at
  FROM products p
  LEFT JOIN categories c        ON c.id = p.category_id
  LEFT JOIN product_barcodes pb ON pb.product_id = p.id`;

const SORT_MAP: Record<string, string> = {
  price: 'p.prix_vente',
  designation: 'p.designation',
  quantite: 'p.quantite',
  created_at: 'p.created_at',
};

function splitBarcodes(row: any) {
  row.barcodes = row.barcodes ? String(row.barcodes).split(',') : [];
  return row;
}

export async function listProducts(q: any) {
  const where: string[] = [];
  const having: string[] = [];
  const params: any[] = [];

  if (q.search) {
    const like = `%${q.search}%`;
    where.push(`(p.designation LIKE ? OR EXISTS (
      SELECT 1 FROM product_barcodes b WHERE b.product_id = p.id AND b.barcode LIKE ?
    ))`);
    params.push(like, like);
  }
  if (q.category) { where.push('p.category_id = ?'); params.push(Number(q.category)); }
  if (q.status)   { having.push('status = ?');        params.push(q.status); }
  if (q.favorite === '1' || q.favorite === 'true' || q.favorite === true) {
    where.push('p.is_favorite = 1');
  }

  const whereSql  = where.length  ? `WHERE ${where.join(' AND ')}`   : '';
  const havingSql = having.length ? `HAVING ${having.join(' AND ')}` : '';

  const sortCol = SORT_MAP[q.sort] || 'p.created_at';
  const order   = String(q.order).toLowerCase() === 'desc' ? 'DESC' : 'ASC';

  const [rows] = await pool.query<RowDataPacket[]>(
    `${BASE_SELECT} ${whereSql} GROUP BY p.id ${havingSql} ORDER BY ${sortCol} ${order}`,
    params
  );
  return { data: rows.map(splitBarcodes) };
}

export async function getProductById(id: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `${BASE_SELECT} WHERE p.id = ? GROUP BY p.id`, [id]
  );
  if (!rows.length) throw new ApiError(404, 'Product not found');
  return splitBarcodes(rows[0]);
}

// exact barcode match — what a scanner sends on the POS page
export async function getProductByBarcode(code: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT product_id FROM product_barcodes WHERE barcode = ? LIMIT 1', [code]
  );
  if (!rows.length) throw new ApiError(404, 'No product with this barcode');
  return getProductById((rows[0] as any).product_id);
}

// all products flagged as favorite (for the POS quick panel)
export async function listFavorites() {
  const [rows] = await pool.query<RowDataPacket[]>(
    `${BASE_SELECT} WHERE p.is_favorite = 1 GROUP BY p.id ORDER BY p.designation ASC`
  );
  return { data: rows.map(splitBarcodes) };
}

// add / remove a product from favorites
export async function setFavorite(id: number, favorite: boolean) {
  const [r] = await pool.query<ResultSetHeader>(
    'UPDATE products SET is_favorite = ? WHERE id = ?', [favorite ? 1 : 0, id]
  );
  if (!r.affectedRows) throw new ApiError(404, 'Product not found');
  return getProductById(id);
}

export async function createProduct(b: any) {
  if (!b.designation) throw new ApiError(400, 'designation is required');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [r] = await conn.query<ResultSetHeader>(
      `INSERT INTO products
        (designation, category_id, quantite, prix_achat, prix_vente,
         prix_gros, prix_semi_gros, box_qty, box_price,
         qnt_alerte, is_favorite, image_url, date_expiration)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        b.designation,
        b.category_id ?? null,
        Number(b.quantite) || 0,
        Number(b.prix_achat) || 0,
        Number(b.prix_vente) || 0,
        b.prix_gros ?? null,
        b.prix_semi_gros ?? null,
        b.box_qty ?? null,
        b.box_price ?? null,
        Number(b.qnt_alerte) || 0,
        b.is_favorite ? 1 : 0,
        b.image_url ?? null,
        b.date_expiration ?? null,
      ]
    );
    const id = r.insertId;

    const barcodes: string[] = Array.isArray(b.barcodes) ? b.barcodes.filter(Boolean) : [];
    for (const code of barcodes) {
      await conn.query('INSERT INTO product_barcodes (product_id, barcode) VALUES (?, ?)', [id, code]);
    }

    await conn.commit();
    return getProductById(id);
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

export async function updateProduct(id: number, b: any) {
  const allowed = [
    'designation', 'category_id', 'quantite', 'prix_achat', 'prix_vente',
    'prix_gros', 'prix_semi_gros',
    'box_qty', 'box_price', 'qnt_alerte', 'is_favorite', 'image_url',
    'date_expiration',
  ];

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const sets: string[] = [];
    const params: any[] = [];
    for (const key of allowed) {
      if (b[key] !== undefined) {
        sets.push(`${key} = ?`);
        params.push(key === 'is_favorite' ? (b[key] ? 1 : 0) : b[key]);
      }
    }

    if (sets.length) {
      params.push(id);
      const [r] = await conn.query<ResultSetHeader>(
        `UPDATE products SET ${sets.join(', ')} WHERE id = ?`, params
      );
      if (!r.affectedRows) throw new ApiError(404, 'Product not found');
    }

    if (Array.isArray(b.barcodes)) {
      await conn.query('DELETE FROM product_barcodes WHERE product_id = ?', [id]);
      for (const code of b.barcodes.filter(Boolean)) {
        await conn.query('INSERT INTO product_barcodes (product_id, barcode) VALUES (?, ?)', [id, code]);
      }
    }

    await conn.commit();
    return getProductById(id);
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

export async function deleteProduct(id: number) {
  const [r] = await pool.query<ResultSetHeader>('DELETE FROM products WHERE id = ?', [id]);
  if (!r.affectedRows) throw new ApiError(404, 'Product not found');
}

export async function getStats() {
  const [rows] = await pool.query<RowDataPacket[]>(`
    SELECT
      Count(*)                                        AS total_stock,
      COALESCE(SUM(CASE WHEN quantite <= qnt_alerte THEN 1 ELSE 0 END), 0) AS low_stock_count,
      COALESCE(SUM(quantite * prix_achat), 0)                            AS purchase_value,
      COALESCE(SUM(quantite * prix_vente), 0)                            AS selling_value
    FROM products`);
  return rows[0];
}
