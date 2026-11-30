import { AppError } from '../middleware/error-handler.middleware.js';

export function isDatabaseUnavailable(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const errRecord = err as Record<string, unknown>;
  const code = typeof errRecord.code === 'string' ? errRecord.code : '';
  const msg = typeof errRecord.message === 'string' ? errRecord.message : '';

  if (['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET', 'EHOSTUNREACH', 'EPIPE'].includes(code)) {
    return true;
  }
  if (code.startsWith('08') || code.startsWith('57P')) {
    return true;
  }
  if (/Connection terminated|timeout exceeded when trying to connect|client has already been released|could not connect to server/i.test(msg)) {
    return true;
  }
  return false;
}

/**
 * Returns true only when PostgreSQL explicitly reports PASSWORD_CHANGE_REQUIRED
 * (never treats generic SQLSTATE 42501 as a password-change requirement).
 */
export function isPasswordChangeRequired(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const errRecord = err as Record<string, unknown>;
  const code = typeof errRecord.code === 'string' ? errRecord.code : '';
  const msg = typeof errRecord.message === 'string' ? errRecord.message : '';
  return code === 'PASSWORD_CHANGE_REQUIRED' || msg.includes('PASSWORD_CHANGE_REQUIRED');
}

export function createPasswordChangeRequiredError(): AppError {
  return new AppError({
    statusCode: 403,
    code: 'PASSWORD_CHANGE_REQUIRED',
    title: 'Password Change Required',
    detail: 'You must change your temporary password before accessing protected operations.'
  });
}
