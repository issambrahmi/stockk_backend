import { pool } from '../../config/db';
import { RowDataPacket, ResultSetHeader } from 'mysql2';
import { ApiError } from '../../utils/ApiError';

const FOURNISSEUR_SELECT = `
  SELECT
    f.id, f.nom, f.telephone, f.email, f.adresse, f.image_url,
    COALESCE(SUM(CASE WHEN fc.type='credit'    THEN fc.montant ELSE 0 END), 0)          AS credit_total,
    COALESCE(SUM(CASE WHEN fc.type='versement' THEN fc.montant ELSE 0 END), 0)          AS paye,
    COALESCE(SUM(CASE WHEN fc.type='credit'    THEN fc.montant ELSE -fc.montant END), 0) AS reste,
    f.created_at, f.updated_at
  FROM fournisseurs f
  LEFT JOIN fournisseur_credits fc ON fc.fournisseur_id = f.id`;

const SORT_MAP: Record<string, string> = {
  credit_total: 'credit_total',
  reste:        'reste',
  created_at:   'f.created_at',
};

export async function listFournisseurs(q: any) {
  const where: string[] = [];
  const params: any[] = [];
  if (q.search) { where.push('f.nom LIKE ?'); params.push(`%${q.search}%`); }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const sortCol  = SORT_MAP[q.sort] || 'f.created_at';
  const order    = String(q.order).toLowerCase() === 'asc' ? 'ASC' : 'DESC';

  const [rows] = await pool.query<RowDataPacket[]>(
    `${FOURNISSEUR_SELECT} ${whereSql} GROUP BY f.id ORDER BY ${sortCol} ${order}`, params
  );
  return { data: rows };
}

// internal helper
export async function getFournisseurById(id: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `${FOURNISSEUR_SELECT} WHERE f.id = ? GROUP BY f.id`, [id]
  );
  if (!rows.length) throw new ApiError(404, 'Fournisseur not found');
  return rows[0];
}

export async function createFournisseur(b: any) {
  if (!b.nom) throw new ApiError(400, 'nom is required');
  const [r] = await pool.query<ResultSetHeader>(
    `INSERT INTO fournisseurs (nom, telephone, email, adresse, image_url) VALUES (?, ?, ?, ?, ?)`,
    [b.nom, b.telephone ?? null, b.email ?? null, b.adresse ?? null, b.image_url ?? null]
  );
  return getFournisseurById(r.insertId);
}

export async function updateFournisseur(id: number, b: any) {
  const sets: string[] = [];
  const params: any[] = [];
  for (const k of ['nom', 'telephone', 'email', 'adresse', 'image_url']) {
    if (b[k] !== undefined) { sets.push(`${k} = ?`); params.push(b[k]); }
  }
  if (!sets.length) return getFournisseurById(id);
  params.push(id);
  const [r] = await pool.query<ResultSetHeader>(
    `UPDATE fournisseurs SET ${sets.join(', ')} WHERE id = ?`, params
  );
  if (!r.affectedRows) throw new ApiError(404, 'Fournisseur not found');
  return getFournisseurById(id);
}

export async function deleteFournisseur(id: number) {
  const [r] = await pool.query<ResultSetHeader>('DELETE FROM fournisseurs WHERE id = ?', [id]);
  if (!r.affectedRows) throw new ApiError(404, 'Fournisseur not found');
}

export async function getStats() {
  const [rows] = await pool.query<RowDataPacket[]>(`
    SELECT
      (SELECT COUNT(*) FROM fournisseurs) AS fournisseurs_total,
      COALESCE(SUM(CASE WHEN type='credit'    THEN montant ELSE 0 END), 0)        AS credit_total,
      COALESCE(SUM(CASE WHEN type='versement' THEN montant ELSE 0 END), 0)        AS paye,
      COALESCE(SUM(CASE WHEN type='credit'    THEN montant ELSE -montant END), 0) AS reste
    FROM fournisseur_credits`);
  return rows[0];
}

// ---------- credit / versement history ----------

export async function getFournisseurCredits(fournisseurId: number) {
  await getFournisseurById(fournisseurId);

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, fournisseur_id, type, montant, note, created_at
     FROM fournisseur_credits WHERE fournisseur_id = ? ORDER BY created_at ASC, id ASC`, [fournisseurId]
  );

  let running = 0;
  const withBalance = (rows as any[]).map(row => {
    running += row.type === 'credit' ? Number(row.montant) : -Number(row.montant);
    return { ...row, reste_apres: running };
  });

  // A versement pays down the outstanding credit; settles to zero when fully paid.
  let openCredit = 0;
  let openPaid = 0;
  for (const r of rows as any[]) {
    if (r.type === 'credit') openCredit += Number(r.montant);
    else openPaid += Number(r.montant);
    if (openCredit > 0 && openPaid >= openCredit) { openCredit = 0; openPaid = 0; }
  }
  const remaining = Math.max(0, openCredit - openPaid);

  return {
    summary: { credit_total: remaining, paye: openPaid, reste: remaining },
    data: withBalance.reverse(),
  };
}

export async function addFournisseurCredit(fournisseurId: number, b: any) {
  await getFournisseurById(fournisseurId);
  if (b.type !== 'credit' && b.type !== 'versement')
    throw new ApiError(400, "type must be 'credit' or 'versement'");
  const montant = Number(b.montant);
  if (!montant || montant <= 0) throw new ApiError(400, 'montant must be greater than 0');

  await pool.query<ResultSetHeader>(
    `INSERT INTO fournisseur_credits (fournisseur_id, type, montant, note) VALUES (?, ?, ?, ?)`,
    [fournisseurId, b.type, montant, b.note ?? null]
  );
  return getFournisseurCredits(fournisseurId);
}

export async function deleteFournisseurCredit(fournisseurId: number, creditId: number) {
  const [r] = await pool.query<ResultSetHeader>(
    'DELETE FROM fournisseur_credits WHERE id = ? AND fournisseur_id = ?', [creditId, fournisseurId]
  );
  if (!r.affectedRows) throw new ApiError(404, 'Credit entry not found');
  return getFournisseurCredits(fournisseurId);
}
