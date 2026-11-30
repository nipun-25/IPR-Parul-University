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

describe('Task 2B-3B — Admin Legal Access, Assignment Management & Takeover', () => {
  const secretHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const csrfSecret = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
  let nonceStore: InMemoryNonceStore;
  let mockPool: { query: ReturnType<typeof vi.fn> };
  let app: ReturnType<typeof createApp>;

  const testEnv: BackendEnv = {
    NODE_ENV: 'test',
    PORT: 4005,
    CORS_ORIGIN: 'http://localhost:3000',
    LOG_LEVEL: 'silent',
    BFF_SHARED_SECRET: secretHex,
    CSRF_SECRET: csrfSecret,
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

  const adminId = '44444444-4444-4444-8444-444444444444';
  const legalId = '22222222-2222-4222-8222-222222222222';
  const studentId = '11111111-1111-4111-8111-111111111111';
  const disclosureId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const patentId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  function signHeaders(params: {
    method: 'GET' | 'POST';
    path: string;
    queryParams?: string;
    scope: string;
    actorId: string;
    roles: string[];
    body?: unknown;
    nonce?: string;
  }) {
    const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const nonce = params.nonce ?? 'leg_' + Math.random().toString(36).slice(2) + Date.now();
    const rawBody = params.body !== undefined ? JSON.stringify(params.body) : '';
    const bodyHash = computeSha256(rawBody);
    const canonical = buildCanonicalAssertionString({
      method: params.method,
      canonicalPath: params.path,
      queryParams: params.queryParams ?? '',
      operationScope: params.scope as never,
      actorId: params.actorId,
      roles: params.roles as never,
      timestamp,
      nonce,
      bodyHash
    });
    const signature = signCanonicalAssertion(canonical, secretHex);
    return {
      'X-BFF-Signature': signature,
      'X-BFF-Actor-ID': params.actorId,
      'X-BFF-Roles': params.roles.join(','),
      'X-BFF-Timestamp': timestamp,
      'X-BFF-Nonce': nonce,
      'X-BFF-Operation-Scope': params.scope,
      'X-BFF-Body-Hash': bodyHash
    };
  }

  beforeEach(() => {
    nonceStore = new InMemoryNonceStore();
    mockPool = { query: vi.fn() };
    app = createApp(testEnv, {
      nonceStore,
      dbPool: mockPool as unknown as Pool
    });
  });

  it('Administrator can record legal clearance via POST /api/v1/disclosures/:id/legal-clearance', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [] });
    const body = { clearanceStatus: 'CLEARED', clearanceNotes: 'Admin oversight clearance' };
    const res = await request(app)
      .post(`/api/v1/disclosures/${disclosureId}/legal-clearance`)
      .set(signHeaders({
        method: 'POST',
        path: `/api/v1/disclosures/${disclosureId}/legal-clearance`,
        scope: 'OP_LEGAL_CLEARANCE',
        actorId: adminId,
        roles: ['Administrator'],
        body
      }))
      .send(body);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(mockPool.query).toHaveBeenCalledWith(
      expect.stringContaining('public.record_legal_clearance_v1'),
      [expect.any(String), disclosureId, 'CLEARED', 'Admin oversight clearance']
    );
  });

  it('Administrator can assign Legal officer and perform Legal takeover', async () => {
    const assignBody = {
      assignedUserId: legalId,
      assignmentType: 'INTERNAL_LEGAL',
      notes: 'Assigning Internal Legal'
    };
    mockPool.query.mockResolvedValueOnce({
      rows: [
        {
          id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          disclosureId,
          assignedUserId: legalId,
          assignmentType: 'INTERNAL_LEGAL',
          status: 'ACTIVE',
          assignedById: adminId,
          assignedAt: '2026-11-30T10:00:00Z',
          notes: 'Assigning Internal Legal'
        }
      ]
    });

    const assignRes = await request(app)
      .post(`/api/v1/disclosures/${disclosureId}/legal-assignment`)
      .set(signHeaders({
        method: 'POST',
        path: `/api/v1/disclosures/${disclosureId}/legal-assignment`,
        scope: 'OP_ASSIGN_LEGAL_OFFICER',
        actorId: adminId,
        roles: ['Administrator'],
        body: assignBody
      }))
      .send(assignBody);
    expect(assignRes.status).toBe(200);
    expect(assignRes.body.assignment.assignmentType).toBe('INTERNAL_LEGAL');

    const takeoverBody = { notes: 'Urgent Admin takeover' };
    mockPool.query.mockResolvedValueOnce({
      rows: [
        {
          id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
          disclosureId,
          assignedUserId: adminId,
          assignmentType: 'ADMIN_TAKEOVER',
          status: 'ACTIVE',
          assignedById: adminId,
          assignedAt: '2026-11-30T10:05:00Z',
          notes: 'Urgent Admin takeover'
        }
      ]
    });

    const takeoverRes = await request(app)
      .post(`/api/v1/disclosures/${disclosureId}/legal-takeover`)
      .set(signHeaders({
        method: 'POST',
        path: `/api/v1/disclosures/${disclosureId}/legal-takeover`,
        scope: 'OP_ADMIN_LEGAL_TAKEOVER',
        actorId: adminId,
        roles: ['Administrator'],
        body: takeoverBody
      }))
      .send(takeoverBody);
    expect(takeoverRes.status).toBe(200);
    expect(takeoverRes.body.assignment.assignmentType).toBe('ADMIN_TAKEOVER');
  });

  it('Administrator can view assignment history, list patents, and assign patent Legal officer', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [] });
    const histRes = await request(app)
      .get(`/api/v1/disclosures/${disclosureId}/legal-assignment-history`)
      .set(signHeaders({
        method: 'GET',
        path: `/api/v1/disclosures/${disclosureId}/legal-assignment-history`,
        scope: 'OP_VIEW_DISCLOSURE',
        actorId: adminId,
        roles: ['Administrator']
      }));
    expect(histRes.status).toBe(200);

    mockPool.query.mockResolvedValueOnce({
      rows: [
        {
          id: patentId,
          disclosureId,
          disclosureTitle: 'Solar Patent',
          disclosureTrackingNumber: 'IPR-202611001-ABC',
          currentStage: 'FILING_PREPARATION',
          assignedLegalOfficerId: legalId,
          assignedLegalOfficerName: 'Internal Counsel',
          assignedLegalOfficerClassification: 'INTERNAL',
          currentHistoryId: null,
          filingDate: null,
          applicationNumber: null,
          createdAt: '2026-11-30T10:00:00Z',
          updatedAt: '2026-11-30T10:00:00Z',
          totalCount: '1'
        }
      ]
    });
    const listRes = await request(app)
      .get('/api/v1/patents')
      .set(signHeaders({
        method: 'GET',
        path: '/api/v1/patents',
        scope: 'OP_VIEW_DISCLOSURE',
        actorId: adminId,
        roles: ['Administrator']
      }));
    expect(listRes.status).toBe(200);
    expect(listRes.body.applications).toHaveLength(1);
    expect(listRes.body.pagination.totalCount).toBe(1);

    mockPool.query.mockResolvedValueOnce({ rows: [] });
    const assignPatentBody = { legalOfficerId: legalId };
    const assignPatentRes = await request(app)
      .post(`/api/v1/patents/${patentId}/assign-legal`)
      .set(signHeaders({
        method: 'POST',
        path: `/api/v1/patents/${patentId}/assign-legal`,
        scope: 'OP_ASSIGN_LEGAL_OFFICER',
        actorId: adminId,
        roles: ['Administrator'],
        body: assignPatentBody
      }))
      .send(assignPatentBody);
    expect(assignPatentRes.status).toBe(200);
  });

  it('Rejects non-Admin legal assignment/takeover, Student/Faculty legal clearance, replayed nonces, and forged HMAC', async () => {
    const assignBody = { assignedUserId: legalId, assignmentType: 'INTERNAL_LEGAL' };
    const legalAssignRes = await request(app)
      .post(`/api/v1/disclosures/${disclosureId}/legal-assignment`)
      .set(signHeaders({
        method: 'POST',
        path: `/api/v1/disclosures/${disclosureId}/legal-assignment`,
        scope: 'OP_ASSIGN_LEGAL_OFFICER',
        actorId: legalId,
        roles: ['Legal'],
        body: assignBody
      }))
      .send(assignBody);
    expect(legalAssignRes.status).toBe(403);

    const clearanceBody = { clearanceStatus: 'CLEARED', clearanceNotes: 'Attempt' };
    for (const role of ['Student', 'Faculty']) {
      const res = await request(app)
        .post(`/api/v1/disclosures/${disclosureId}/legal-clearance`)
        .set(signHeaders({
          method: 'POST',
          path: `/api/v1/disclosures/${disclosureId}/legal-clearance`,
          scope: 'OP_LEGAL_CLEARANCE',
          actorId: studentId,
          roles: [role],
          body: clearanceBody
        }))
        .send(clearanceBody);
      expect(res.status).toBe(403);
    }

    // Replayed nonce rejected (401)
    mockPool.query.mockResolvedValueOnce({ rows: [] });
    const fixedNonce = 'replay-nonce-12345';
    const headers = signHeaders({
      method: 'GET',
      path: '/api/v1/patents',
      scope: 'OP_VIEW_DISCLOSURE',
      actorId: adminId,
      roles: ['Administrator'],
      nonce: fixedNonce
    });
    const first = await request(app).get('/api/v1/patents').set(headers);
    expect(first.status).toBe(200);
    const replay = await request(app).get('/api/v1/patents').set(headers);
    expect(replay.status).toBe(409);

    // Forged HMAC signature rejected (401)
    const forged = await request(app)
      .get('/api/v1/patents')
      .set({ ...headers, 'X-BFF-Nonce': 'fresh-nonce-999', 'X-BFF-Signature': '0'.repeat(64) });
    expect(forged.status).toBe(401);
  });
});
