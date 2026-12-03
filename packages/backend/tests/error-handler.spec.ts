import { describe, it, expect, vi } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { globalErrorHandler, AppError } from '../src/middleware/error-handler.middleware.js';
import { BackendEnv } from '../src/config/env.config.js';

function invokeErrorHandler(err: unknown, url: string) {
  let statusCode = 200;
  let contentType = '';
  let body: unknown;

  const req = {
    originalUrl: url,
    url,
    baseUrl: '',
    path: url.split('?')[0],
    method: 'GET',
    headers: {}
  } as unknown as Request;

  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    contentType(type: string) {
      contentType = type;
      return this;
    },
    json(payload: unknown) {
      body = payload;
      return this;
    }
  } as unknown as Response;

  globalErrorHandler(err, req, res, vi.fn() as unknown as NextFunction);
  return { statusCode, contentType, body: body as Record<string, unknown> };
}

describe('RFC 7807 Centralized Error Handling (Gate A1)', () => {
  const testEnv: BackendEnv = {
    NODE_ENV: 'test',
    PORT: 4001,
    CORS_ORIGIN: 'http://localhost:3000',
    LOG_LEVEL: 'silent',
    BFF_SHARED_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    DB_HOST: 'localhost',
    DB_PORT: 5432,
    DB_NAME: 'ipr_test',
    DB_USER: 'ipr_app',
    DB_PASSWORD: 'secret',
    DB_SSL: false,
    SMTP_HOST: 'smtp.gmail.com',
    SMTP_PORT: 587,
    SMTP_USER: 'test@example.com',
    SMTP_PASSWORD: 'test-password'
  };

  const app = createApp(testEnv);

  it('formats SQLSTATE mapped errors as application/problem+json', () => {
    const err = Object.assign(new Error('Database gateway error'), { code: 'IPR01' });
    const res = invokeErrorHandler(err, '/api/v1/disclosures?sensitive_query_param=secret123');

    expect(res.statusCode).toBe(400);
    expect(res.contentType).toContain('application/problem+json');
    expect(res.body).toMatchObject({
      type: 'https://ipr.paruluniversity.ac.in/errors/AUTH_INVALID_PARAMETERS',
      title: 'Invalid Authorization',
      status: 400,
      code: 'AUTH_INVALID_PARAMETERS',
      instance: '/api/v1/disclosures'
    });
    expect(res.body.instance).not.toContain('sensitive_query_param');
  });

  it('formats custom AppError correctly', () => {
    const err = new AppError({
      statusCode: 422,
      code: 'VALIDATION_FAILED',
      title: 'Validation Failed',
      detail: 'The submitted entity failed business validation.'
    });
    const res = invokeErrorHandler(err, '/api/v1/drafts');

    expect(res.statusCode).toBe(422);
    expect(res.contentType).toContain('application/problem+json');
    expect(res.body).toMatchObject({
      type: 'https://ipr.paruluniversity.ac.in/errors/VALIDATION_FAILED',
      title: 'Validation Failed',
      status: 422,
      code: 'VALIDATION_FAILED',
      detail: 'The submitted entity failed business validation.',
      instance: '/api/v1/drafts'
    });
  });

  it('formats 404 Route Not Found as RFC 7807 problem details', async () => {
    const res = await request(app)
      .get('/unknown-endpoint?query=value')
      .expect(404);

    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body).toMatchObject({
      type: 'https://ipr.paruluniversity.ac.in/errors/ROUTE_NOT_FOUND',
      title: 'Not Found',
      status: 404,
      code: 'ROUTE_NOT_FOUND',
      instance: '/unknown-endpoint'
    });
  });
});
