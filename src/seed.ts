import { pool } from './config/db';
import { RowDataPacket } from 'mysql2';
import { hashPassword } from './utils/hash';

async function seed() {
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT id FROM users WHERE username = 'admin' LIMIT 1"
  );
  if (rows.length) {
    console.log('✓ Admin already exists, skipping');
    process.exit(0);
  }

  const hashed = await hashPassword('admin');
  await pool.query(
    `INSERT INTO users (nom, username, password, role, is_active)
     VALUES (?, ?, ?, 'admin', 1)`,
    ['Administrateur', 'admin', hashed]
  );
  console.log('✓ Default admin created → username: admin  password: admin');
  process.exit(0);
}

seed().catch(err => { console.error(err); process.exit(1); });
