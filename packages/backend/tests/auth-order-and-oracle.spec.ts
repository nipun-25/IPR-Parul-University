import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { Pool } from 'pg';
import {
  InMemoryNonceStore,
  computeSha256,
  signCanonicalAssertion,
  buildCanonicalAssertionString
} from '@ipr/shared';
import { createApp } from '../src/app.js';
import { BackendEnv } from '../src/config/env.config.js';

describe('Migration 012 Regression — Submission Auth Order & Read Existence Oracle', () => {
  const secretHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  let nonceStore: InMemoryNonceStore;
  let mockPool: { query: ReturnType<typeof vi.fn> };
  let app: ReturnType<typeof createApp>;

  const testEnv: BackendEnv = {
    NODE_ENV: 'test',
    PORT: 4002,
    CORS_ORIGIN: 'http://localhost:3000',
    LOG_LEVEL: 'silent',
    BFF_SHARED_SECRET: secretHex,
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

  const primaryId = '11111111-1111-4111-8111-111111111111';
  const coInventorId = '22222222-2222-4222-8222-222222222222';
  const outsiderId = '33333333-3333-4333-8333-333333333333';
  const adminId = '44444444-4444-4444-8444-444444444444';
  const foreignDisclosureId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const nonexistentDisclosureId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  function signHeaders(params: {
    method: 'GET' | 'POST';
    path: string;
    scope: string;
    actorId: string;
    roles: string[];
    body?: unknown;
  }) {
    const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const nonce = 'reg_' + Math.random().toString(36).slice(2) + Date.now();
    const rawBody = params.body !== undefined ? JSON.stringify(params.body) : '';
    const bodyHash = computeSha256(rawBody);
    const canonical = buildCanonicalAssertionString({
      method: params.method,
      canonicalPath: params.path,
      queryParams: '',
      operationScope: params.scope as never,
      actorId: params.actorId,
      roles: params.roles,
      timestamp,
      nonce,
      bodyHash
    });
    return {
      'Content-Type': 'application/json',
      'X-BFF-Signature': signCanonicalAssertion(canonical, secretHex),
      'X-BFF-Actor-ID': params.actorId,
      'X-BFF-Roles': params.roles.join(','),
      'X-BFF-Operation-Scope': params.scope,
      'X-BFF-Timestamp': timestamp,
      'X-BFF-Nonce': nonce,
      'X-BFF-Body-Hash': bodyHash
    };
  }

  beforeEach(() => {
    nonceStore = new InMemoryNonceStore(3600);
    mockPool = { query: vi.fn() };
    app = createApp(testEnv, { dbPool: mockPool as unknown as Pool, nonceStore });
  });

  it('1. unauthorized submission of existing SUBMITTED disclosure returns 403 FORBIDDEN (not 422)', async () => {
    mockPool.query.mockRejectedValueOnce(
      Object.assign(new Error('FORBIDDEN: Only the primary inventor may submit this disclosure'), { code: '42501' })
    );

    const res = await request(app)
      .post(`/api/v1/drafts/${foreignDisclosureId}/submit`)
      .set(signHeaders({
        method: 'POST',
        path: `/api/v1/drafts/${foreignDisclosureId}/submit`,
        scope: 'OP_SUBMIT_DISCLOSURE',
        actorId: outsiderId,
        roles: ['Student'],
        body: {}
      }))
      .send({});

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FORBIDDEN');
  });

  it('2. unauthorized submission of existing DRAFT disclosure returns 403 FORBIDDEN', async () => {
    mockPool.query.mockRejectedValueOnce(
      Object.assign(new Error('FORBIDDEN: Only the primary inventor may submit this disclosure'), { code: '42501' })
    );

    const res = await request(app)
      .post(`/api/v1/drafts/${foreignDisclosureId}/submit`)
      .set(signHeaders({
        method: 'POST',
        path: `/api/v1/drafts/${foreignDisclosureId}/submit`,
        scope: 'OP_SUBMIT_DISCLOSURE',
        actorId: coInventorId,
        roles: ['Student'],
        body: {}
      }))
      .send({});

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FORBIDDEN');
  });

  it('3. authorized primary-inventor submission succeeds (200 OK with trackingNumber)', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [{ tracking_number: 'IPR-202611009-Q7W' }] });

    const res = await request(app)
      .post(`/api/v1/drafts/${foreignDisclosureId}/submit`)
      .set(signHeaders({
        method: 'POST',
        path: `/api/v1/drafts/${foreignDisclosureId}/submit`,
        scope: 'OP_SUBMIT_DISCLOSURE',
        actorId: primaryId,
        roles: ['Student'],
        body: {}
      }))
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.trackingNumber).toBe('IPR-202611009-Q7W');
  });

  it('4. non-Administrator receives identical 403 DISCLOSURE_ACCESS_DENIED for foreign and nonexistent UUIDs across all 3 read endpoints', async () => {
    const endpoints = [
      (id: string) => `/api/v1/disclosures/${id}`,
      (id: string) => `/api/v1/disclosures/${id}/consents`,
      (id: string) => `/api/v1/disclosures/${id}/attachments`
    ];

    for (const buildPath of endpoints) {
      mockPool.query.mockRejectedValueOnce(
        Object.assign(new Error(`FORBIDDEN: Actor not authorized to access disclosure "${foreignDisclosureId}"`), { code: '42501' })
      );
      const foreignRes = await request(app)
        .get(buildPath(foreignDisclosureId))
        .set(signHeaders({
          method: 'GET',
          path: buildPath(foreignDisclosureId),
          scope: 'OP_VIEW_DISCLOSURE',
          actorId: outsiderId,
          roles: ['Student']
        }));

      mockPool.query.mockRejectedValueOnce(
        Object.assign(new Error(`FORBIDDEN: Actor not authorized to access disclosure "${nonexistentDisclosureId}"`), { code: '42501' })
      );
      const nonexistentRes = await request(app)
        .get(buildPath(nonexistentDisclosureId))
        .set(signHeaders({
          method: 'GET',
          path: buildPath(nonexistentDisclosureId),
          scope: 'OP_VIEW_DISCLOSURE',
          actorId: outsiderId,
          roles: ['Student']
        }));

      expect(foreignRes.status).toBe(403);
      expect(nonexistentRes.status).toBe(403);
      expect(foreignRes.body.code).toBe('DISCLOSURE_ACCESS_DENIED');
      expect(nonexistentRes.body.code).toBe('DISCLOSURE_ACCESS_DENIED');
    }
  });

  it('5. Administrator still receives 404 RESOURCE_NOT_FOUND for nonexistent UUIDs across all 3 read endpoints', async () => {
    for (const suffix of ['', '/consents', '/attachments']) {
      const p = `/api/v1/disclosures/${nonexistentDisclosureId}${suffix}`;
      mockPool.query.mockRejectedValueOnce(
        Object.assign(new Error(`NOT_FOUND: Disclosure "${nonexistentDisclosureId}" does not exist`), { code: 'P0002' })
      );
      const res = await request(app)
        .get(p)
        .set(signHeaders({
          method: 'GET',
          path: p,
          scope: 'OP_VIEW_DISCLOSURE',
          actorId: adminId,
          roles: ['Administrator']
        }));

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('RESOURCE_NOT_FOUND');
    }
  });

  it('6. legitimate co-inventor reads remain successful (200 OK) across all 3 read endpoints', async () => {
    mockPool.query.mockResolvedValueOnce({
      rows: [{
        id: foreignDisclosureId,
        trackingNumber: 'IPR-202611009-Q7W',
        title: 'Test',
        status: 'SUBMITTED',
        primaryInventorId: primaryId,
        assignedReviewerId: null,
        reviewStatus: 'NOT_ASSIGNED',
        legalClearanceStatus: 'NOT_CLEARED',
        pidcsData: {},
        submissionTimestamp: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }]
    });
    const r1 = await request(app)
      .get(`/api/v1/disclosures/${foreignDisclosureId}`)
      .set(signHeaders({ method: 'GET', path: `/api/v1/disclosures/${foreignDisclosureId}`, scope: 'OP_VIEW_DISCLOSURE', actorId: coInventorId, roles: ['Student'] }));
    expect(r1.status).toBe(200);

    mockPool.query.mockResolvedValueOnce({ rows: [] });
    const r2 = await request(app)
      .get(`/api/v1/disclosures/${foreignDisclosureId}/consents`)
      .set(signHeaders({ method: 'GET', path: `/api/v1/disclosures/${foreignDisclosureId}/consents`, scope: 'OP_VIEW_DISCLOSURE', actorId: coInventorId, roles: ['Student'] }));
    expect(r2.status).toBe(200);

    mockPool.query.mockResolvedValueOnce({ rows: [] });
    const r3 = await request(app)
      .get(`/api/v1/disclosures/${foreignDisclosureId}/attachments`)
      .set(signHeaders({ method: 'GET', path: `/api/v1/disclosures/${foreignDisclosureId}/attachments`, scope: 'OP_VIEW_DISCLOSURE', actorId: coInventorId, roles: ['Student'] }));
    expect(r3.status).toBe(200);
  });
});
