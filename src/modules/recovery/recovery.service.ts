import mysql, { Connection, FieldPacket, RowDataPacket } from 'mysql2/promise';
import { env } from '../../config/env';
import { decryptBackup, encryptBackup } from './recovery.crypto';
import { RecoveryError } from './recovery.errors';

const APP = 'stock-api';
const FORMAT = 1;
const BATCH_BYTES = 2 * 1024 * 1024; // keep each INSERT well under max_allowed_packet
const BATCH_ROWS = 500;

interface TableDump {
  columns: string[];
  rows: unknown[][];
}

interface BackupPayload {
  app: string;
  format: number;
  createdAt: string;
  database: string;
  tables: Record<string, TableDump>;
  /** Free-form data owned by the frontend (e.g. store info kept in localStorage). */
  extra?: unknown;
}

// Dedicated connection: dates come back as 'YYYY-MM-DD HH:mm:ss' strings so they
// can be re-inserted as-is (no timezone shifting), DECIMAL as numbers.
const open = (): Promise<Connection> =>
  mysql.createConnection({ ...env.db, dateStrings: true, decimalNumbers: true });

async function listTables(conn: Connection): Promise<string[]> {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT TABLE_NAME AS name FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
      ORDER BY TABLE_NAME`,
  );
  return rows.map((r) => String(r.name));
}

const encodeValue = (v: unknown) =>
  Buffer.isBuffer(v) ? { $b64: v.toString('base64') } : v;

const decodeValue = (v: unknown) =>
  v && typeof v === 'object' && '$b64' in (v as object)
    ? Buffer.from(String((v as { $b64: string }).$b64), 'base64')
    : v;

// ---------------------------------------------------------------- export
export async function exportBackup(passphrase: string, extra?: unknown) {
  const conn = await open();
  try {
    // One consistent snapshot, so related tables (ventes / vente_items...) match.
    await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT');

    const tables: Record<string, TableDump> = {};
    for (const name of await listTables(conn)) {
      const [rows, fields] = (await conn.query({
        sql: 'SELECT * FROM ??',
        values: [name],
        rowsAsArray: true,
      })) as unknown as [unknown[][], FieldPacket[]];
      tables[name] = {
        columns: fields.map((f) => f.name),
        rows: rows.map((r) => r.map(encodeValue)),
      };
    }
    await conn.query('COMMIT');

    const payload: BackupPayload = {
      app: APP,
      format: FORMAT,
      createdAt: new Date().toISOString(),
      database: env.db.database,
      tables,
      extra: extra ?? null,
    };
    const buffer = await encryptBackup(JSON.stringify(payload), passphrase);
    const counts = Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.rows.length]));
    return { buffer, tables: counts };
  } finally {
    await conn.end();
  }
}

// ---------------------------------------------------------------- import
function parsePayload(json: string): BackupPayload {
  let payload: BackupPayload;
  try {
    payload = JSON.parse(json);
  } catch {
    throw new RecoveryError(400, 'INVALID_FILE', 'The backup content is corrupted');
  }
  if (payload?.app !== APP || typeof payload.tables !== 'object' || !payload.tables) {
    throw new RecoveryError(400, 'INVALID_FILE', 'This backup does not belong to this application');
  }
  if (payload.format !== FORMAT) {
    throw new RecoveryError(400, 'UNSUPPORTED_VERSION', `Unsupported backup format (${payload.format})`);
  }
  return payload;
}

async function assertSameStructure(conn: Connection, payload: BackupPayload) {
  const [colRows] = await conn.query<RowDataPacket[]>(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()`,
  );
  const dbCols = new Map<string, Set<string>>();
  for (const r of colRows) {
    const t = String(r.t);
    if (!dbCols.has(t)) dbCols.set(t, new Set());
    dbCols.get(t)!.add(String(r.c));
  }

  for (const [name, dump] of Object.entries(payload.tables)) {
    const cols = dbCols.get(name);
    if (!cols) {
      throw new RecoveryError(400, 'SCHEMA_MISMATCH', `Table "${name}" does not exist in the current database`);
    }
    if (!Array.isArray(dump?.columns) || !Array.isArray(dump?.rows)) {
      throw new RecoveryError(400, 'INVALID_FILE', `Table "${name}" is malformed`);
    }
    for (const c of dump.columns) {
      if (!cols.has(c)) {
        throw new RecoveryError(400, 'SCHEMA_MISMATCH', `Column "${name}.${c}" does not exist in the current database`);
      }
    }
    for (const row of dump.rows) {
      if (!Array.isArray(row) || row.length !== dump.columns.length) {
        throw new RecoveryError(400, 'INVALID_FILE', `Table "${name}" is malformed`);
      }
    }
  }
}

async function insertBatches(conn: Connection, table: string, dump: TableDump) {
  if (!dump.rows.length) return;
  let batch: unknown[][] = [];
  let bytes = 0;
  const flush = async () => {
    if (!batch.length) return;
    await conn.query('INSERT INTO ?? (??) VALUES ?', [table, dump.columns, batch]);
    batch = [];
    bytes = 0;
  };
  for (const row of dump.rows) {
    const decoded = row.map(decodeValue);
    batch.push(decoded);
    bytes += decoded.reduce<number>((n, v) => n + (typeof v === 'string' ? v.length : 16), 0);
    if (bytes >= BATCH_BYTES || batch.length >= BATCH_ROWS) await flush();
  }
  await flush();
}

export async function importBackup(file: Buffer, passphrase: string) {
  // 1) decrypt + validate BEFORE touching the database
  const payload = parsePayload(await decryptBackup(file, passphrase));

  const conn = await open();
  try {
    await assertSameStructure(conn, payload);
    const dbTables = await listTables(conn);

    // 2) replace everything inside ONE transaction: any failure rolls back untouched
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    await conn.beginTransaction();
    try {
      for (const name of dbTables) await conn.query('DELETE FROM ??', [name]);
      for (const [name, dump] of Object.entries(payload.tables)) {
        await insertBatches(conn, name, dump);
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      console.error('Backup import failed (rolled back):', err);
      throw new RecoveryError(500, 'IMPORT_FAILED', 'Restore failed, no data was changed');
    } finally {
      await conn.query('SET FOREIGN_KEY_CHECKS = 1');
    }

    const counts = Object.fromEntries(
      Object.entries(payload.tables).map(([k, v]) => [k, v.rows.length]),
    );
    return { tables: counts, createdAt: payload.createdAt, extra: payload.extra ?? null };
  } finally {
    await conn.end();
  }
}
