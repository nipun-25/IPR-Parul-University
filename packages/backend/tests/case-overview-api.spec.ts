import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { Pool } from 'pg';
import { InMemoryNonceStore, InMemoryQuarantineStorage } from '@ipr/shared';
import { createApp } from '../src/app.js';
import { signedHeaders, testEnv } from './helpers/bff.js';

const admin = '11111111-1111-4111-8111-111111111111';
const officer = '55555555-5555-4555-8555-555555555555';
const d1 = 'd1111111-1111-4111-8111-111111111111';
const d2 = 'd2222222-2222-4222-8222-222222222222';

describe('Case overview and bulk Legal assignment (migration 021)', () => {
  let mockPool: { query: ReturnType<typeof vi.fn> };
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    mockPool = { query: vi.fn() };
    app = createApp(testEnv(), {
      dbPool: mockPool as unknown as Pool,
      nonceStore: new InMemoryNonceStore(3600),
      quarantineStorage: new InMemoryQuarantineStorage()
    });
  });

  const overview = (query: string, roles = ['Administrator'], actor = admin) =>
    request(app).get(`/api/v1/case-overview${query ? `?${query}` : ''}`).set(signedHeaders({ path: '/api/v1/case-overview', query, scope: 'OP_VIEW_DISCLOSURE', actorId: actor, roles }));
  const bulk = (body: unknown, roles = ['Administrator'], actor = admin) =>
    request(app).post('/api/v1/disclosures/bulk-legal-assignment').set(signedHeaders({ method: 'POST', path: '/api/v1/disclosures/bulk-legal-assignment', scope: 'OP_ASSIGN_LEGAL_OFFICER', actorId: actor, roles, body })).send(body as object);

  describe('GET /case-overview', () => {
    it('passes filters to the gateway, treating the "to" day as inclusive', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ overview: { total: 1, stageCounts: { FER: 1 }, items: [] } }] });
      const res = await overview(`stage=FER&handlerId=${officer}&q=solar&from=2030-02-01&to=2030-02-28&limit=10&offset=20`);
      expect(res.status).toBe(200);
      expect(res.body.overview.total).toBe(1);
      const [sql, params] = mockPool.query.mock.calls[0];
      expect(String(sql)).toContain('list_case_overview_v1');
      expect(params.slice(1)).toEqual(['FER', officer, 'solar', '2030-02-01T00:00:00Z', '2030-03-01T00:00:00.000Z', 10, 20]);
    });

    it('uses sensible defaults and sends nulls for absent filters', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ overview: { total: 0, stageCounts: {}, items: [] } }] });
      expect((await overview('')).status).toBe(200);
      expect(mockPool.query.mock.calls[0][1].slice(1)).toEqual([null, null, null, null, null, 25, 0]);
    });

    it('rejects bad input before touching the database', async () => {
      for (const q of ['limit=500', 'limit=0', 'offset=-1', 'from=31-12-2030', 'handlerId=nope', 'extra=1']) {
        expect((await overview(q)).status, q).toBe(400);
      }
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('turns a role refusal and an unknown stage into proper errors', async () => {
      mockPool.query.mockRejectedValueOnce(new Error('FORBIDDEN: Actor does not hold an allowed role'));
      expect((await overview('', ['Student'], 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11')).status).toBe(403);
      mockPool.query.mockRejectedValueOnce(new Error('INVALID_ARGUMENT: Unknown stage "NONSENSE"'));
      expect((await overview('stage=NONSENSE')).status).toBe(400);
    });
  });

  describe('POST /disclosures/bulk-legal-assignment', () => {
    const ok = { disclosureIds: [d1, d2], assignedUserId: officer, assignmentType: 'INTERNAL_LEGAL', notes: ' batch ' };

    it('returns what was assigned and what failed, with reasons', async () => {
      const outcome = { assigned: [{ disclosureId: d1, title: 'A' }], failed: [{ disclosureId: d2, title: 'B', reason: 'Legal can only be assigned to SUBMITTED disclosures (current: DRAFT)' }] };
      mockPool.query.mockResolvedValueOnce({ rows: [{ outcome }] });
      const res = await bulk(ok);
      expect(res.status).toBe(200);
      expect(res.body.assigned).toHaveLength(1);
      expect(res.body.failed[0].reason).toContain('current: DRAFT');
      const [sql, params] = mockPool.query.mock.calls[0];
      expect(String(sql)).toContain('bulk_assign_disclosure_legal_v1');
      expect(params.slice(1)).toEqual([[d1, d2], officer, 'INTERNAL_LEGAL', 'batch']);
    });

    it('validates the request before touching the database', async () => {
      const bad: unknown[] = [
        { ...ok, disclosureIds: [] },
        { ...ok, disclosureIds: ['not-a-uuid'] },
        { ...ok, disclosureIds: Array.from({ length: 101 }, (_, i) => `d${String(i).padStart(7, '0')}-1111-4111-8111-111111111111`) },
        { ...ok, assignmentType: 'ADMIN_TAKEOVER' },
        { ...ok, assignedUserId: 'x' },
        { ...ok, surprise: true }
      ];
      for (const b of bad) expect((await bulk(b)).status).toBe(400);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('maps a gateway refusal to 403', async () => {
      mockPool.query.mockRejectedValueOnce(new Error('FORBIDDEN: Actor does not hold an allowed role'));
      expect((await bulk(ok, ['Legal'], officer)).status).toBe(403);
    });
  });
});
