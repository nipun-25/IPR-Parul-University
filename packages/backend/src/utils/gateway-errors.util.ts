import type { Request } from 'express';
import type { Pool } from 'pg';
import { AppError } from '../middleware/error-handler.middleware.js';
import {
  createPasswordChangeRequiredError,
  isDatabaseUnavailable,
  isPasswordChangeRequired
} from './db-error.util.js';

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function requireGatewayContext(
  dbPool: Pool | undefined,
  req: Request,
  assertionDetail = 'Verified request assertion is required to invoke database gateway.'
): { pool: Pool; assertionJson: string } {
  if (!dbPool) {
    throw new AppError({
      statusCode: 503,
      code: 'DATABASE_UNAVAILABLE',
      title: 'Database Unavailable',
      detail: 'Database connection pool is not configured.'
    });
  }
  if (!req.assertion) {
    throw new AppError({
      statusCode: 401,
      code: 'BFF_ASSERTION_MISSING',
      title: 'Missing Request Assertion',
      detail: assertionDetail
    });
  }
  return { pool: dbPool, assertionJson: JSON.stringify(req.assertion) };
}

export function requireUuidParam(value: string | undefined, label = 'Resource'): string {
  if (!value || !UUID_REGEX.test(value)) {
    throw new AppError({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      title: 'Validation Failed',
      detail: `${label} identifier must be a valid UUID.`
    });
  }
  return value;
}

/**
 * Translates errors raised by SECURITY DEFINER gateways into HTTP problem responses.
 * Gateways prefix their messages with a code (FORBIDDEN:, NOT_FOUND:, INVALID_STATE:, ...).
 */
export function mapGatewayError(err: unknown, resource = 'resource'): unknown {
  if (err instanceof AppError) return err;

  const rec = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : {};
  const msg = typeof rec.message === 'string' ? rec.message : '';

  if (isPasswordChangeRequired(err)) return createPasswordChangeRequiredError();

  if (isDatabaseUnavailable(err)) {
    return new AppError({
      statusCode: 503,
      code: 'DATABASE_UNAVAILABLE',
      title: 'Database Unavailable',
      detail: 'Database connection failed or service is temporarily unavailable.'
    });
  }

  if (/BFF_SIGNATURE_INVALID|BFF_ASSERTION|UNAUTHORIZED:/.test(msg)) {
    return new AppError({
      statusCode: 401,
      code: 'BFF_ASSERTION_INVALID',
      title: 'Invalid Request Assertion',
      detail: 'Request assertion could not be verified.'
    });
  }

  if (msg.includes('NOT_FOUND') || rec.code === 'P0002') {
    return new AppError({
      statusCode: 404,
      code: 'RESOURCE_NOT_FOUND',
      title: 'Resource Not Found',
      detail: `The requested ${resource} does not exist.`
    });
  }

  if (msg.includes('FORBIDDEN') || msg.includes('BFF_SCOPE_AUTHORIZATION_DENIED') || rec.code === '42501' || msg.includes('insufficient_privilege')) {
    return new AppError({
      statusCode: 403,
      code: 'ACCESS_DENIED',
      title: 'Forbidden Resource Access',
      detail: `You are not authorized to access this ${resource}.`
    });
  }

  if (msg.includes('INVALID_ARGUMENT') || msg.includes('VALIDATION_FAILED')) {
    return new AppError({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      title: 'Validation Failed',
      detail: msg.replace(/^[^:]*:\s*/, '') || 'The request was not valid.'
    });
  }

  if (msg.includes('INVALID_STATE')) {
    return new AppError({
      statusCode: 422,
      code: 'INVALID_WORKFLOW_STATE',
      title: 'Not Available',
      detail: msg.replace(/^[^:]*:\s*/, '') || 'The resource is not in a state that allows this request.'
    });
  }

  return err;
}
