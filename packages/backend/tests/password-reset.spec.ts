import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { Pool } from 'pg';
import { InMemoryNonceStore, computeSha256 } from '@ipr/shared';
import { createApp } from '../src/app.js';
import { BackendEnv } from '../src/config/env.config.js';
import { EmailService } from '../src/services/email.service.js';

describe('Forgot password (migration 032)', () => {
  let pool: { query: ReturnType<typeof vi.fn> };
  let mail: { sendEmail: ReturnType<typeof vi.fn>; verifyConnection: ReturnType<typeof vi.fn> };
  let app: ReturnType<typeof createApp>;
  let csrf = '';
  let cookie = '';

  const env: BackendEnv = {
    NODE_ENV: 'test',
    PORT: 4005,
    CORS_ORIGIN: 'http://localhost:3000',
    APP_BASE_URL: 'https://portal.example',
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
    SMTP_USER: 'ipr-portal@paruluniversity.ac.in',
    SMTP_PASSWORD: 'smtp-secret-pass'
  };

  beforeEach(async () => {
    pool = { query: vi.fn().mockResolvedValue({ rows: [] }) };
    mail = { sendEmail: vi.fn().mockResolvedValue(undefined), verifyConnection: vi.fn() };
    app = createApp(env, { dbPool: pool as unknown as Pool, emailService: mail as unknown as EmailService, nonceStore: new InMemoryNonceStore() });
    const res = await request(app).get('/api/v1/auth/csrf').set('Origin', 'http://localhost:3000');
    csrf = res.body.csrfToken;
    cookie = res.headers['set-cookie']?.[0] || '';
  });

  const post = (path: string, body: object) =>
    request(app).post(`/api/v1/auth/${path}`).set('Origin', 'http://localhost:3000').set('X-CSRF-Token', csrf).set('Cookie', cookie).send(body);

  it('emails a fragment link whose token matches the stored hash, and never returns the token', async () => {
    pool.query.mockResolvedValueOnce({ rows: [{ out_email: 'adviser@firm.example', out_full_name: 'A <b>Adviser</b>' }] });
    const res = await post('forgot-password', { email: 'Adviser@Firm.example' }).expect(200);

    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toContain('create_password_reset_v1');
    expect(params[0]).toBe('adviser@firm.example');
    const [to, , text, html] = mail.sendEmail.mock.calls[0];
    expect(to).toBe('adviser@firm.example');
    const token = /https:\/\/portal\.example\/reset-password#token=([a-f0-9]{64})/.exec(text)![1];
    expect(params[1]).toBe(computeSha256(token));
    expect(html).toContain('A &lt;b&gt;Adviser&lt;/b&gt;');
    expect(JSON.stringify(res.body)).not.toContain(token);
  });

  it('answers an unknown account exactly like a known one, without sending mail', async () => {
    const unknown = await post('forgot-password', { email: 'nobody@paruluniversity.ac.in' }).expect(200);
    expect(mail.sendEmail).not.toHaveBeenCalled();
    pool.query.mockResolvedValueOnce({ rows: [{ out_email: 'a@paruluniversity.ac.in', out_full_name: 'A' }] });
    mail.sendEmail.mockRejectedValueOnce(new Error('smtp down'));
    const known = await post('forgot-password', { email: 'a@paruluniversity.ac.in' }).expect(200);
    expect(known.body).toEqual(unknown.body);
  });

  it('sets the new password using the token hash and records the change', async () => {
    const token = 'ab'.repeat(32);
    pool.query.mockResolvedValueOnce({ rows: [{ out_user_id: '11111111-1111-1111-1111-111111111111', out_email: 'a@paruluniversity.ac.in' }] });
    await post('reset-password', { token, newPassword: 'NewPassw0rd!' }).expect(200);

    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toContain('complete_password_reset_v1');
    expect(params[0]).toBe(computeSha256(token));
    expect(params[1]).toMatch(/^\$argon2id\$/);
    expect(params[1]).not.toContain('NewPassw0rd!');
    expect(pool.query.mock.calls.some((c) => String(c[0]).includes('record_auth_event_v1'))).toBe(true);
  });

  it('refuses a used or expired link, a malformed token and a weak password', async () => {
    pool.query.mockRejectedValueOnce(new Error('INVALID_RESET_TOKEN'));
    const bad = await post('reset-password', { token: 'cd'.repeat(32), newPassword: 'NewPassw0rd!' }).expect(400);
    expect(bad.body.code).toBe('INVALID_RESET_TOKEN');
    pool.query.mockClear();
    await post('reset-password', { token: 'short', newPassword: 'NewPassw0rd!' }).expect(400);
    await post('reset-password', { token: 'cd'.repeat(32), newPassword: 'weak' }).expect(400);
    expect(pool.query).not.toHaveBeenCalled();
  });

  it('requires the CSRF token and the portal origin', async () => {
    await request(app).post('/api/v1/auth/forgot-password').set('Origin', 'http://localhost:3000').send({ email: 'a@paruluniversity.ac.in' }).expect(403);
    await request(app).post('/api/v1/auth/reset-password').set('Origin', 'http://evil.example').set('X-CSRF-Token', csrf).set('Cookie', cookie).send({ token: 'ab'.repeat(32), newPassword: 'NewPassw0rd!' }).expect(403);
    expect(pool.query).not.toHaveBeenCalled();
  });
});
