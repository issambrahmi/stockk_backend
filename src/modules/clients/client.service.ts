import { pool } from '../../config/db';
import { RowDataPacket, ResultSetHeader } from 'mysql2';
import { ApiError } from '../../utils/ApiError';

const CLIENT_SELECT = `
  SELECT
    c.id, c.nom, c.telephone, c.email, c.adresse, c.image_url,
    COALESCE(SUM(CASE WHEN cc.type='credit'    THEN cc.montant ELSE 0 END), 0)          AS credit_total,
    COALESCE(SUM(CASE WHEN cc.type='versement' THEN cc.montant ELSE 0 END), 0)          AS paye,
    COALESCE(SUM(CASE WHEN cc.type='credit'    THEN cc.montant ELSE -cc.montant END), 0) AS reste,
    c.created_at, c.updated_at
  FROM clients c
  LEFT JOIN client_credits cc ON cc.client_id = c.id`;

const SORT_MAP: Record<string, string> = {
  credit_total: 'credit_total',
  reste:        'reste',
  created_at:   'c.created_at',
};

export async function listClients(q: any) {
  const where: string[] = [];
  const params: any[] = [];
  if (q.search) { where.push('c.nom LIKE ?'); params.push(`%${q.search}%`); }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const sortCol  = SORT_MAP[q.sort] || 'c.created_at';
  const order    = String(q.order).toLowerCase() === 'asc' ? 'ASC' : 'DESC';

  const [rows] = await pool.query<RowDataPacket[]>(
    `${CLIENT_SELECT} ${whereSql} GROUP BY c.id ORDER BY ${sortCol} ${order}`, params
  );
  return { data: rows };
}

// internal helper
export async function getClientById(id: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `${CLIENT_SELECT} WHERE c.id = ? GROUP BY c.id`, [id]
  );
  if (!rows.length) throw new ApiError(404, 'Client not found');
  return rows[0];
}

export async function createClient(b: any) {
  if (!b.nom) throw new ApiError(400, 'nom is required');
  const [r] = await pool.query<ResultSetHeader>(
    `INSERT INTO clients (nom, telephone, email, adresse, image_url) VALUES (?, ?, ?, ?, ?)`,
    [b.nom, b.telephone ?? null, b.email ?? null, b.adresse ?? null, b.image_url ?? null]
  );
  return getClientById(r.insertId);
}

export async function updateClient(id: number, b: any) {
  const sets: string[] = [];
  const params: any[] = [];
  for (const k of ['nom', 'telephone', 'email', 'adresse', 'image_url']) {
    if (b[k] !== undefined) { sets.push(`${k} = ?`); params.push(b[k]); }
  }
  if (!sets.length) return getClientById(id);
  params.push(id);
  const [r] = await pool.query<ResultSetHeader>(
    `UPDATE clients SET ${sets.join(', ')} WHERE id = ?`, params
  );
  if (!r.affectedRows) throw new ApiError(404, 'Client not found');
  return getClientById(id);
}

export async function deleteClient(id: number) {
  const [r] = await pool.query<ResultSetHeader>('DELETE FROM clients WHERE id = ?', [id]);
  if (!r.affectedRows) throw new ApiError(404, 'Client not found');
}

export async function getStats() {
  const [rows] = await pool.query<RowDataPacket[]>(`
    SELECT
      (SELECT COUNT(*) FROM clients) AS clients_total,
      COALESCE(SUM(CASE WHEN type='credit'    THEN montant ELSE 0 END), 0)        AS credit_total,
      COALESCE(SUM(CASE WHEN type='versement' THEN montant ELSE 0 END), 0)        AS paye,
      COALESCE(SUM(CASE WHEN type='credit'    THEN montant ELSE -montant END), 0) AS reste
    FROM client_credits`);
  return rows[0];
}

// ---------- credit / versement history ----------

export async function getClientCredits(clientId: number) {
  await getClientById(clientId);

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, client_id, type, montant, note, created_at
     FROM client_credits WHERE client_id = ? ORDER BY created_at ASC, id ASC`, [clientId]
  );

  let running = 0;
  const withBalance = (rows as any[]).map(row => {
    running += row.type === 'credit' ? Number(row.montant) : -Number(row.montant);
    return { ...row, reste_apres: running };
  });

  // A versement reduces the outstanding credit. Walk the ledger chronologically:
  // credits add to the open balance, versements pay it down; once fully paid the
  // cycle settles back to zero (credit / paye / reste all 0).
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

export async function addClientCredit(clientId: number, b: any) {
  await getClientById(clientId);
  if (b.type !== 'credit' && b.type !== 'versement')
    throw new ApiError(400, "type must be 'credit' or 'versement'");
  const montant = Number(b.montant);
  if (!montant || montant <= 0) throw new ApiError(400, 'montant must be greater than 0');

  await pool.query<ResultSetHeader>(
    `INSERT INTO client_credits (client_id, type, montant, note) VALUES (?, ?, ?, ?)`,
    [clientId, b.type, montant, b.note ?? null]
  );
  return getClientCredits(clientId);
}

export async function deleteClientCredit(clientId: number, creditId: number) {
  const [r] = await pool.query<ResultSetHeader>(
    'DELETE FROM client_credits WHERE id = ? AND client_id = ?', [creditId, clientId]
  );
  if (!r.affectedRows) throw new ApiError(404, 'Credit entry not found');
  return getClientCredits(clientId);
}
