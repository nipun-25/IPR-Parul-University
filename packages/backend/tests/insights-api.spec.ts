import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { Pool } from 'pg';
import { InMemoryNonceStore, InMemoryQuarantineStorage } from '@ipr/shared';
import { createApp } from '../src/app.js';
import { signedHeaders, testEnv } from './helpers/bff.js';

const admin = '66666666-6666-4666-8666-666666666666';
const legal = '55555555-5555-4555-8555-555555555555';
const student = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';

describe('Leaderboard and analytics APIs (migration 025)', () => {
  let mockPool: { query: ReturnType<typeof vi.fn> };
  let app: ReturnType<typeof createApp>;
  beforeEach(() => {
    mockPool = { query: vi.fn() };
    app = createApp(testEnv(), { dbPool: mockPool as unknown as Pool, nonceStore: new InMemoryNonceStore(3600), quarantineStorage: new InMemoryQuarantineStorage() });
  });
  const get = (path: string, scope: string, actorId: string, roles: string[], query = '') =>
    request(app).get(path + (query ? `?${query}` : '')).set(signedHeaders({ method: 'GET', path, scope, actorId, roles, query }));

  it('shows the leaderboard to a student, defaulting to the Total tab and all years', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [{ result: { stage: 'TOTAL', year: null, entries: [{ rank: 1, name: 'A B', points: 1.5 }] } }] });
    const res = await get('/api/v1/leaderboard', 'OP_VIEW_LEADERBOARD', student, ['Student']);
    expect(res.status).toBe(200);
    expect(res.body.leaderboard.entries[0].name).toBe('A B');
    const [sql, params] = mockPool.query.mock.calls[0];
    expect(String(sql)).toContain('get_leaderboard_v1');
    expect(params[1]).toBe('TOTAL');
    expect(params[2]).toBeNull();
  });

  it('passes the stage tab and year through', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [{ result: { entries: [] } }] });
    const res = await get('/api/v1/leaderboard', 'OP_VIEW_LEADERBOARD', legal, ['Legal'], 'stage=grant&year=2026');
    expect(res.status).toBe(200);
    expect(mockPool.query.mock.calls[0][1].slice(1)).toEqual(['GRANT', 2026]);
  });

  it('rejects an unknown stage tab and a bad year before the database', async () => {
    expect((await get('/api/v1/leaderboard', 'OP_VIEW_LEADERBOARD', student, ['Student'], 'stage=BOGUS')).status).toBe(400);
    expect((await get('/api/v1/leaderboard', 'OP_VIEW_LEADERBOARD', student, ['Student'], 'year=abc')).status).toBe(400);
    expect(mockPool.query).not.toHaveBeenCalled();
  });

  it('gives the analytics to the Administrator only', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [{ result: { year: 2026, totals: { submitted: 3 } } }] });
    const ok = await get('/api/v1/analytics', 'OP_VIEW_ANALYTICS', admin, ['Administrator'], 'year=2026');
    expect(ok.status).toBe(200);
    expect(ok.body.analytics.totals.submitted).toBe(3);
    expect(String(mockPool.query.mock.calls[0][0])).toContain('get_analytics_v1');
    expect(mockPool.query.mock.calls[0][1][1]).toBe(2026);
    mockPool.query.mockClear();
    for (const [id, roles] of [[legal, ['Legal']], [student, ['Student']]] as const) {
      expect((await get('/api/v1/analytics', 'OP_VIEW_ANALYTICS', id, [...roles])).status).toBe(403);
    }
    expect(mockPool.query).not.toHaveBeenCalled();
  });

  it('gives each role its calendar window and rejects bad dates before the database', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [{ result: [{ kind: 'HEARING', at: '2030-02-05T09:00:00Z' }] }] });
    const ok = await get('/api/v1/calendar', 'OP_VIEW_CALENDAR', student, ['Student'], 'from=2030-02-01&to=2030-02-28');
    expect(ok.status).toBe(200);
    expect(ok.body.events[0].kind).toBe('HEARING');
    expect(String(mockPool.query.mock.calls[0][0])).toContain('get_calendar_events_v1');
    expect(mockPool.query.mock.calls[0][1].slice(1)).toEqual(['2030-02-01', '2030-02-28']);
    mockPool.query.mockClear();
    expect((await get('/api/v1/calendar', 'OP_VIEW_CALENDAR', student, ['Student'], 'from=2030-02-01')).status).toBe(400);
    expect((await get('/api/v1/calendar', 'OP_VIEW_CALENDAR', student, ['Student'], 'from=2030-02-31&to=nope')).status).toBe(400);
    expect(mockPool.query).not.toHaveBeenCalled();
  });

  it('maps a database refusal to 403', async () => {
    mockPool.query.mockRejectedValueOnce(Object.assign(new Error('FORBIDDEN: Not permitted to view the leaderboard'), { code: '42501' }));
    expect((await get('/api/v1/leaderboard', 'OP_VIEW_LEADERBOARD', student, ['Student'])).status).toBe(403);
  });
});
