import { RowDataPacket } from 'mysql2';
import { NextFunction, Request, Response } from 'express';
import { pool } from '../../config/db';
import { asyncHandler } from '../../utils/asyncHandler';
import { RecoveryError } from './recovery.errors';
import * as service from './recovery.service';

const MIN_PASSPHRASE = 8;

/**
 * The API has no sessions/JWT (offline app), so the client sends the id of the
 * logged-in user and we check it really is an active admin.
 */
export const requireAdmin = asyncHandler(async (req, _res, next) => {
  const id = Number(req.header('x-user-id'));
  if (Number.isInteger(id) && id > 0) {
    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT id FROM users WHERE id = ? AND role = 'admin' AND is_active = 1 LIMIT 1",
      [id],
    );
    if (rows.length) return next();
  }
  throw new RecoveryError(403, 'FORBIDDEN', 'Administrator access only');
});

const pad = (n: number) => String(n).padStart(2, '0');

export const exportBackup = asyncHandler(async (req, res) => {
  const { passphrase, extra } = req.body ?? {};
  if (typeof passphrase !== 'string' || passphrase.length < MIN_PASSPHRASE) {
    throw new RecoveryError(400, 'WEAK_PASSPHRASE', `Passphrase must have at least ${MIN_PASSPHRASE} characters`);
  }
  const { buffer, tables } = await service.exportBackup(passphrase, extra);
  const d = new Date();
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;

  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="stock-backup-${stamp}.stkbak"`);
  res.setHeader('Content-Length', buffer.length);
  res.setHeader('X-Backup-Rows', String(Object.values(tables).reduce((a, b) => a + b, 0)));
  res.send(buffer);
});

export const importBackup = asyncHandler(async (req, res) => {
  let passphrase = '';
  try {
    passphrase = decodeURIComponent(String(req.header('x-backup-passphrase') ?? ''));
  } catch {
    passphrase = '';
  }
  if (!passphrase) throw new RecoveryError(400, 'WRONG_PASSPHRASE', 'Passphrase is required');
  if (!Buffer.isBuffer(req.body) || !req.body.length) {
    throw new RecoveryError(400, 'INVALID_FILE', 'No backup file received');
  }
  res.json({ success: true, data: await service.importBackup(req.body, passphrase) });
});

/** Router-level error handler: adds the `code` field the UI translates. */
export function recoveryErrorHandler(err: unknown, _req: Request, res: Response, next: NextFunction) {
  if (err instanceof RecoveryError) {
    return res.status(err.status).json({ success: false, message: err.message, code: err.code });
  }
  next(err);
}
