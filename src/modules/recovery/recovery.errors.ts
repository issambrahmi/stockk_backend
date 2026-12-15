import { ApiError } from '../../utils/ApiError';

export type RecoveryCode =
  | 'FORBIDDEN'
  | 'WRONG_PASSWORD'
  | 'WRONG_ADMIN_PASSWORD'
  | 'WRONG_PASSPHRASE'
  | 'INVALID_FILE'
  | 'UNSUPPORTED_VERSION'
  | 'SCHEMA_MISMATCH'
  | 'IMPORT_FAILED';

/** ApiError carrying a stable machine-readable code so the UI can translate it. */
export class RecoveryError extends ApiError {
  constructor(status: number, public code: RecoveryCode, message: string) {
    super(status, message);
  }
}
