import { RowDataPacket } from 'mysql2';
import { NextFunction, Request, Response } from 'express';
import { pool } from '../../config/db';
import { asyncHandler } from '../../utils/asyncHandler';
import { comparePassword } from '../../utils/hash';
import { RecoveryError } from './recovery.errors';
import * as service from './recovery.service';

/**
 * The API has no sessions/JWT (offline app), so the client sends the id of the
 * logged-in user + that user's account password. We check that it is an ACTIVE user (an
 * ADMIN when `adminOnly`) and that the password really is that account's password. The
 * password can have any length (even empty): it is only compared with the stored hash.
 *
 * The verified password is kept in res.locals.password.
 */
const requirePassword = (adminOnly: boolean, read: (req: Request, res: Response) => unknown) =>
  asyncHandler(async (req, res, next) => {
    const forbidden = () =>
      new RecoveryError(403, 'FORBIDDEN', adminOnly ? 'Administrator access only' : 'Access denied');

    const id = Number(req.header('x-user-id'));
    if (!Number.isInteger(id) || id <= 0) throw forbidden();

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT password FROM users WHERE id = ? AND is_active = 1 ${adminOnly ? "AND role = 'admin'" : ''} LIMIT 1`,
      [id],
    );
    if (!rows.length) throw forbidden();

    const password = read(req, res);
    const ok = typeof password === 'string' && (await comparePassword(password, String(rows[0].password)));
    if (!ok) {
      throw adminOnly
        ? new RecoveryError(403, 'WRONG_ADMIN_PASSWORD', 'Wrong administrator password')
        : new RecoveryError(403, 'WRONG_PASSWORD', 'Wrong password');
    }

    res.locals.password = password;
    next();
  });

/** Export (download): ANY active user, with their own password. Password is in the JSON body. */
export const requireUserBody = requirePassword(false, (req) => req.body?.password);

/**
 * Import body (binary, can be huge) = [4 bytes: JSON length][JSON {adminPassword, backupPassword?}][backup file].
 * The passwords travel in the body, not in headers, because HTTP headers are size-limited
 * and a password may have any length.
 */
interface ImportFrame {
  adminPassword: string;
  backupPassword?: string;
  file: Buffer;
}

export function parseImportFrame(req: Request, res: Response, next: NextFunction) {
  const body = req.body;
  const invalid = () => new RecoveryError(400, 'INVALID_FILE', 'No backup file received');
  if (!Buffer.isBuffer(body) || body.length < 4) throw invalid();
  const metaLen = body.readUInt32BE(0);
  if (metaLen > 4 * 1024 * 1024 || body.length < 4 + metaLen) throw invalid();

  let meta: { adminPassword?: unknown; backupPassword?: unknown };
  try {
    meta = JSON.parse(body.subarray(4, 4 + metaLen).toString('utf8'));
  } catch {
    throw invalid();
  }
  if (typeof meta.adminPassword !== 'string') throw invalid();

  const frame: ImportFrame = {
    adminPassword: meta.adminPassword,
    backupPassword: typeof meta.backupPassword === 'string' ? meta.backupPassword : undefined,
    file: body.subarray(4 + metaLen),
  };
  res.locals.frame = frame;
  next();
}

/** Import (restore): ADMIN ONLY, with the admin's own password. */
export const requireAdminFrame = requirePassword(true, (_req, res) => (res.locals.frame as ImportFrame | undefined)?.adminPassword);

const pad = (n: number) => String(n).padStart(2, '0');

export const exportBackup = asyncHandler(async (req, res) => {
  // The file is encrypted with the (verified) password of the user who downloads it.
  const { buffer, tables } = await service.exportBackup(res.locals.password as string, req.body?.extra);
  const d = new Date();
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;

  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="stock-backup-${stamp}.stkbak"`);
  res.setHeader('Content-Length', buffer.length);
  res.setHeader('X-Backup-Rows', String(Object.values(tables).reduce((a, b) => a + b, 0)));
  res.send(buffer);
});

export const importBackup = asyncHandler(async (_req, res) => {
  const frame = res.locals.frame as ImportFrame;
  // Normally the backup was encrypted with the admin password. If it was downloaded by another
  // user, or the admin password changed since (or on a fresh install), the client sends the
  // password the backup was made with.
  const passphrase = frame.backupPassword !== undefined ? frame.backupPassword : frame.adminPassword;

  if (!frame.file.length) throw new RecoveryError(400, 'INVALID_FILE', 'No backup file received');
  res.json({ success: true, data: await service.importBackup(frame.file, passphrase) });
});

/** Router-level error handler: adds the `code` field the UI translates. */
export function recoveryErrorHandler(err: unknown, _req: Request, res: Response, next: NextFunction) {
  if (err instanceof RecoveryError) {
    return res.status(err.status).json({ success: false, message: err.message, code: err.code });
  }
  next(err);
}
