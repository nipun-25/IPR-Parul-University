import {
  computeSha256,
  signCanonicalAssertion,
  buildCanonicalAssertionString,
  type OperationScope
} from '@ipr/shared';
import type { BackendEnv } from '../../src/config/env.config.js';

export const TEST_SECRET_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

export const testEnv = (overrides: Partial<BackendEnv> = {}): BackendEnv => ({
  NODE_ENV: 'test',
  PORT: 4010,
  CORS_ORIGIN: 'http://localhost:3000',
  LOG_LEVEL: 'silent',
  BFF_SHARED_SECRET: TEST_SECRET_HEX,
  DB_HOST: 'localhost',
  DB_PORT: 5432,
  DB_NAME: 'ipr_test',
  DB_USER: 'ipr_app',
  DB_PASSWORD: 'secret',
  DB_SSL: false,
  SMTP_HOST: 'smtp.gmail.com',
  SMTP_PORT: 587,
  SMTP_USER: 'test@example.com',
  SMTP_PASSWORD: 'test-password',
  ...overrides
});

/** Headers the BFF would send for a request, signed with the shared test secret. */
export function signedHeaders(params: {
  method?: string;
  path: string;
  query?: string;
  scope: OperationScope | string;
  actorId: string;
  roles: string[];
  body?: unknown;
}): Record<string, string> {
  const method = params.method ?? 'GET';
  const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const nonce = 'n_' + Math.random().toString(36).slice(2) + Date.now();
  const raw = params.body !== undefined ? JSON.stringify(params.body) : '';
  const bodyHash = computeSha256(Buffer.from(raw));
  const canonical = buildCanonicalAssertionString({
    method,
    canonicalPath: params.path,
    queryParams: params.query ?? '',
    operationScope: params.scope as OperationScope,
    actorId: params.actorId,
    roles: params.roles as never,
    timestamp,
    nonce,
    bodyHash
  });
  return {
    'X-BFF-Signature': signCanonicalAssertion(canonical, TEST_SECRET_HEX),
    'X-BFF-Actor-ID': params.actorId,
    'X-BFF-Roles': params.roles.join(','),
    'X-BFF-Timestamp': timestamp,
    'X-BFF-Nonce': nonce,
    'X-BFF-Operation-Scope': params.scope,
    'X-BFF-Body-Hash': bodyHash,
    'X-Request-ID': 'req_' + Date.now(),
    'Content-Type': 'application/json'
  };
}
