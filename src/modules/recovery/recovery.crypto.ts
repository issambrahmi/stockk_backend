import crypto from 'crypto';
import zlib from 'zlib';
import { promisify } from 'util';
import { RecoveryError } from './recovery.errors';

/**
 * Backup file layout (binary):
 *
 *   "STKBAK" (6) | version (1) | salt (16) | iv (12) | auth tag (16) | ciphertext
 *
 *  - key        = scrypt(passphrase, salt, N=2^15, r=8, p=1) -> 32 bytes
 *  - cipher     = AES-256-GCM (the 7 header bytes are authenticated as AAD)
 *  - plaintext  = gzip(JSON)
 *
 * GCM authenticates the data: a wrong passphrase or any tampering fails decryption.
 */
const MAGIC = Buffer.from('STKBAK');
const VERSION = 1;
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = MAGIC.length + 1;
const SCRYPT_OPTS = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

const scrypt = promisify(crypto.scrypt) as (
  password: crypto.BinaryLike,
  salt: crypto.BinaryLike,
  keylen: number,
  options: crypto.ScryptOptions,
) => Promise<Buffer>;
const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

const deriveKey = (passphrase: string, salt: Buffer) =>
  scrypt(passphrase.normalize('NFKC'), salt, 32, SCRYPT_OPTS);

export async function encryptBackup(json: string, passphrase: string): Promise<Buffer> {
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const key = await deriveKey(passphrase, salt);
  const header = Buffer.concat([MAGIC, Buffer.from([VERSION])]);

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(header);
  const compressed = await gzip(Buffer.from(json, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();

  return Buffer.concat([header, salt, iv, tag, encrypted]);
}

export async function decryptBackup(file: Buffer, passphrase: string): Promise<string> {
  const minLen = HEADER_LEN + SALT_LEN + IV_LEN + TAG_LEN + 1;
  if (file.length < minLen || !file.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new RecoveryError(400, 'INVALID_FILE', 'This is not a valid backup file');
  }
  const version = file[MAGIC.length];
  if (version !== VERSION) {
    throw new RecoveryError(400, 'UNSUPPORTED_VERSION', `Unsupported backup version (${version})`);
  }

  let offset = HEADER_LEN;
  const salt = file.subarray(offset, (offset += SALT_LEN));
  const iv = file.subarray(offset, (offset += IV_LEN));
  const tag = file.subarray(offset, (offset += TAG_LEN));
  const data = file.subarray(offset);

  const key = await deriveKey(passphrase, salt);
  let compressed: Buffer;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(file.subarray(0, HEADER_LEN));
    decipher.setAuthTag(tag);
    compressed = Buffer.concat([decipher.update(data), decipher.final()]);
  } catch {
    throw new RecoveryError(400, 'WRONG_PASSPHRASE', 'Wrong passphrase or corrupted backup file');
  }

  try {
    return (await gunzip(compressed)).toString('utf8');
  } catch {
    throw new RecoveryError(400, 'INVALID_FILE', 'The backup content is corrupted');
  }
}
