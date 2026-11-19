import { pool } from '../../config/db';
import { RowDataPacket } from 'mysql2';
import { ApiError } from '../../utils/ApiError';
import { comparePassword } from '../../utils/hash';

export async function login(username: string, password: string) {
  if (!username || !password) throw new ApiError(400, 'username and password are required');

  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT * FROM users WHERE username = ? LIMIT 1', [username]
  );
  if (!rows.length) throw new ApiError(401, 'Invalid credentials');

  const user = rows[0] as any;
  if (!user.is_active) throw new ApiError(403, 'Account is disabled');

  const ok = await comparePassword(password, user.password);
  if (!ok) throw new ApiError(401, 'Invalid credentials');

  const { password: _pw, ...safe } = user; // strip password before returning
  return safe;
}
