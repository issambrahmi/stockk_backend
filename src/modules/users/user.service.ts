import { pool } from '../../config/db';
import { RowDataPacket, ResultSetHeader } from 'mysql2';
import { ApiError } from '../../utils/ApiError';
import { hashPassword } from '../../utils/hash';

const ROLES = ['admin', 'gerant', 'vendeur', 'vendeur_plus'];

// never selects password; computes credit summary from the ledger
const USER_SELECT = `
  SELECT
    u.id, u.nom, u.username, u.email, u.telephone, u.adresse,
    u.role, u.salaire, u.image_url, u.is_active,
    COALESCE(SUM(CASE WHEN uc.type='credit'    THEN uc.montant ELSE 0 END), 0)          AS credit_total,
    COALESCE(SUM(CASE WHEN uc.type='versement' THEN uc.montant ELSE 0 END), 0)          AS paye,
    COALESCE(SUM(CASE WHEN uc.type='credit'    THEN uc.montant ELSE -uc.montant END), 0) AS reste,
    u.created_at, u.updated_at
  FROM users u
  LEFT JOIN user_credits uc ON uc.user_id = u.id`;

const USER_SORT_MAP: Record<string, string> = {
  credit_total: 'credit_total',
  reste:        'reste',
  created_at:   'u.created_at',
};

export async function listUsers(q: any) {
  const where: string[] = [];
  const params: any[] = [];

  if (q.search) { where.push('u.nom LIKE ?'); params.push(`%${q.search}%`); }
  if (q.role)   { where.push('u.role = ?');   params.push(q.role); }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const sortCol  = USER_SORT_MAP[q.sort] || 'u.created_at';
  const order    = String(q.order).toLowerCase() === 'asc' ? 'ASC' : 'DESC';

  const [rows] = await pool.query<RowDataPacket[]>(
    `${USER_SELECT} ${whereSql} GROUP BY u.id ORDER BY ${sortCol} ${order}`, params
  );
  return { data: rows };
}

// internal helper — returns a user without the password
export async function getUserById(id: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `${USER_SELECT} WHERE u.id = ? GROUP BY u.id`, [id]
  );
  if (!rows.length) throw new ApiError(404, 'User not found');
  return rows[0];
}

export async function createUser(b: any) {
  if (!b.nom || !b.username || !b.password)
    throw new ApiError(400, 'nom, username and password are required');
  if (b.role && !ROLES.includes(b.role)) throw new ApiError(400, 'invalid role');

  const hashed = await hashPassword(String(b.password));
  const [r] = await pool.query<ResultSetHeader>(
    `INSERT INTO users
      (nom, username, password, email, telephone, adresse, role, salaire, image_url, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      b.nom, b.username, hashed,
      b.email ?? null, b.telephone ?? null, b.adresse ?? null,
      b.role ?? 'vendeur', Number(b.salaire) || 0,
      b.image_url ?? null, b.is_active === false ? 0 : 1,
    ]
  );
  return getUserById(r.insertId);
}

export async function updateUser(id: number, b: any) {
  if (b.role && !ROLES.includes(b.role)) throw new ApiError(400, 'invalid role');

  const sets: string[] = [];
  const params: any[] = [];
  const simple = ['nom', 'username', 'email', 'telephone', 'adresse', 'role', 'salaire', 'image_url'];
  for (const k of simple) {
    if (b[k] !== undefined) { sets.push(`${k} = ?`); params.push(b[k]); }
  }
  if (b.is_active !== undefined) { sets.push('is_active = ?'); params.push(b.is_active ? 1 : 0); }
  if (b.password) { sets.push('password = ?'); params.push(await hashPassword(String(b.password))); }

  if (!sets.length) return getUserById(id);
  params.push(id);
  const [r] = await pool.query<ResultSetHeader>(
    `UPDATE users SET ${sets.join(', ')} WHERE id = ?`, params
  );
  if (!r.affectedRows) throw new ApiError(404, 'User not found');
  return getUserById(id);
}

export async function deleteUser(id: number) {
  const [r] = await pool.query<ResultSetHeader>('DELETE FROM users WHERE id = ?', [id]);
  if (!r.affectedRows) throw new ApiError(404, 'User not found');
}

export async function getStats() {
  const [rows] = await pool.query<RowDataPacket[]>(`
    SELECT
      (SELECT COUNT(*) FROM users) AS users_total,
      COALESCE(SUM(CASE WHEN type='credit'    THEN montant ELSE 0 END), 0)        AS credit_total,
      COALESCE(SUM(CASE WHEN type='versement' THEN montant ELSE 0 END), 0)        AS paye,
      COALESCE(SUM(CASE WHEN type='credit'    THEN montant ELSE -montant END), 0) AS reste
    FROM user_credits`);
  return rows[0];
}

// ---------- credit / versement history ----------

export async function getUserCredits(userId: number) {
  await getUserById(userId);

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, user_id, type, montant, note, created_at
     FROM user_credits WHERE user_id = ? ORDER BY created_at ASC, id ASC`, [userId]
  );

  let running = 0;
  const withBalance = (rows as any[]).map(row => {
    running += row.type === 'credit' ? Number(row.montant) : -Number(row.montant);
    return { ...row, reste_apres: running };
  });

  const credit_total = (rows as any[]).reduce((s, r) => s + (r.type === 'credit'    ? Number(r.montant) : 0), 0);
  const paye         = (rows as any[]).reduce((s, r) => s + (r.type === 'versement' ? Number(r.montant) : 0), 0);

  return {
    summary: { credit_total, paye, reste: credit_total - paye },
    data: withBalance.reverse(),
  };
}

export async function addUserCredit(userId: number, b: any) {
  await getUserById(userId);
  if (b.type !== 'credit' && b.type !== 'versement')
    throw new ApiError(400, "type must be 'credit' or 'versement'");
  const montant = Number(b.montant);
  if (!montant || montant <= 0) throw new ApiError(400, 'montant must be greater than 0');

  await pool.query<ResultSetHeader>(
    `INSERT INTO user_credits (user_id, type, montant, note) VALUES (?, ?, ?, ?)`,
    [userId, b.type, montant, b.note ?? null]
  );
  return getUserCredits(userId);
}

export async function deleteUserCredit(userId: number, creditId: number) {
  const [r] = await pool.query<ResultSetHeader>(
    'DELETE FROM user_credits WHERE id = ? AND user_id = ?', [creditId, userId]
  );
  if (!r.affectedRows) throw new ApiError(404, 'Credit entry not found');
  return getUserCredits(userId);
}
