import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { Pool } from 'pg';
import {
  InMemoryNonceStore,
  computeSha256,
  signCanonicalAssertion,
  buildCanonicalAssertionString,
  RecordPatentStageTransitionSchema
} from '@ipr/shared';
import { createApp } from '../src/app.js';
import { BackendEnv } from '../src/config/env.config.js';

describe('Submitter patent tracking (GET /api/v1/tracking/mine) and stage validation', () => {
  const secretHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const studentId = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
  const disclosureId = 'b1111111-2222-3333-4444-555555555555';
  const patentId = 'e1111111-2222-3333-4444-555555555555';
  let mockPool: { query: ReturnType<typeof vi.fn> };
  let app: ReturnType<typeof createApp>;

  const testEnv: BackendEnv = {
    NODE_ENV: 'test', PORT: 4003, CORS_ORIGIN: 'http://localhost:3000', LOG_LEVEL: 'silent',
    BFF_SHARED_SECRET: secretHex, DB_HOST: 'localhost', DB_PORT: 5432, DB_NAME: 'ipr_test',
    DB_USER: 'ipr_app', DB_PASSWORD: 'secret', DB_SSL: false,
    SMTP_HOST: 'smtp.gmail.com', SMTP_PORT: 587, SMTP_USER: 'test@example.com', SMTP_PASSWORD: 'test-password'
  };

  beforeEach(() => {
    mockPool = { query: vi.fn() };
    app = createApp(testEnv, { dbPool: mockPool as unknown as Pool, nonceStore: new InMemoryNonceStore(3600) });
  });

  function headers(path: string, roles: string[] = ['Student'], scope = 'OP_VIEW_DISCLOSURE', method = 'GET', bodyObj?: unknown) {
    const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const nonce = 'nonce_' + Math.random().toString(36).slice(2) + Date.now();
    const bodyHash = computeSha256(Buffer.from(bodyObj ? JSON.stringify(bodyObj) : ''));
    const canonical = buildCanonicalAssertionString({ method, canonicalPath: path, queryParams: '', operationScope: scope, actorId: studentId, roles, timestamp, nonce, bodyHash });
    return {
      'X-BFF-Signature': signCanonicalAssertion(canonical, secretHex),
      'X-BFF-Actor-ID': studentId,
      'X-BFF-Roles': roles.join(','),
      'X-BFF-Timestamp': timestamp,
      'X-BFF-Nonce': nonce,
      'X-BFF-Operation-Scope': scope,
      'X-BFF-Body-Hash': bodyHash,
      'X-Request-ID': 'req_' + Date.now(),
      'Content-Type': 'application/json'
    };
  }

  it('returns the submitter\'s own tracking rows from list_my_patent_tracking_v1, mapped to camelCase', async () => {
    mockPool.query.mockResolvedValueOnce({
      rows: [
        {
          out_disclosure_id: disclosureId,
          out_tracking_number: 'IPR-202612001-AAA',
          out_title: 'Smart Irrigation Controller',
          out_disclosure_status: 'SUBMITTED',
          out_submitted_at: new Date('2026-12-01T10:00:00Z'),
          out_patent_application_id: patentId,
          out_current_stage: 'DRAFTING',
          out_stage_updated_at: new Date('2026-12-02T10:00:00Z'),
          out_handler_assigned: true,
          out_stage_history: [
            { stage: 'CELL_REVIEW', at: '2026-12-01T11:00:00+00:00' },
            { stage: 'DRAFTING', at: '2026-12-02T10:00:00+00:00' }
          ]
        },
        {
          out_disclosure_id: 'c1111111-2222-3333-4444-555555555555',
          out_tracking_number: 'IPR-202612002-BBB',
          out_title: 'Awaiting assignment',
          out_disclosure_status: 'SUBMITTED',
          out_submitted_at: '2026-12-01T12:00:00Z',
          out_patent_application_id: null,
          out_current_stage: null,
          out_stage_updated_at: null,
          out_handler_assigned: false,
          out_stage_history: []
        }
      ]
    });

    const path = '/api/v1/tracking/mine';
    const res = await request(app).get(path).set(headers(path));

    expect(res.status).toBe(200);
    expect(mockPool.query).toHaveBeenCalledTimes(1);
    const [sql, params] = mockPool.query.mock.calls[0];
    expect(sql).toContain('public.list_my_patent_tracking_v1($1::jsonb)');
    expect(JSON.parse(params[0])).toMatchObject({ actor_id: studentId, operation_scope: 'OP_VIEW_DISCLOSURE' });
    expect(res.body.items).toEqual([
      {
        disclosureId,
        trackingNumber: 'IPR-202612001-AAA',
        title: 'Smart Irrigation Controller',
        disclosureStatus: 'SUBMITTED',
        submittedAt: '2026-12-01T10:00:00.000Z',
        patentApplicationId: patentId,
        currentStage: 'DRAFTING',
        stageUpdatedAt: '2026-12-02T10:00:00.000Z',
        handlerAssigned: true,
        stageHistory: [
          { stage: 'CELL_REVIEW', at: '2026-12-01T11:00:00+00:00' },
          { stage: 'DRAFTING', at: '2026-12-02T10:00:00+00:00' }
        ]
      },
      expect.objectContaining({ trackingNumber: 'IPR-202612002-BBB', currentStage: null, patentApplicationId: null, handlerAssigned: false, stageHistory: [] })
    ]);
  });

  it('maps a database role refusal to 403', async () => {
    mockPool.query.mockRejectedValueOnce(Object.assign(new Error('FORBIDDEN: Actor lacks required role'), { code: '42501' }));
    const path = '/api/v1/tracking/mine';
    const res = await request(app).get(path).set(headers(path, ['Legal']));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('TRACKING_ACCESS_DENIED');
  });

  it('rejects an unsigned request before reaching the database', async () => {
    const res = await request(app).get('/api/v1/tracking/mine');
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(mockPool.query).not.toHaveBeenCalled();
  });

  it('rejects unknown or legacy stage names before reaching the database', async () => {
    for (const toStage of ['FORMALITIES_CHECK', 'FILED', 'drafting']) {
      const path = `/api/v1/patents/${patentId}/stage-transition`;
      const body = { toStage, transitionReason: 'Moving on' };
      const res = await request(app).post(path).set(headers(path, ['Administrator'], 'OP_TRANSITION_PATENT_STAGE', 'POST', body)).send(body);
      expect(res.status).toBe(400);
    }
    expect(mockPool.query).not.toHaveBeenCalled();
  });

  it('stage-change schema accepts the approved stages and requires a note', () => {
    for (const toStage of ['CELL_REVIEW', 'DRAFTING', 'FILING', 'PUBLISHING', 'FER', 'HEARING', 'GRANTED', 'REJECTED', 'ABANDONED']) {
      expect(RecordPatentStageTransitionSchema.safeParse({ toStage, transitionReason: 'ok' }).success).toBe(true);
    }
    expect(RecordPatentStageTransitionSchema.safeParse({ toStage: 'FER', transitionReason: '   ' }).success).toBe(false);
  });
});
