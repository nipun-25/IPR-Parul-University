import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { Pool } from 'pg';
import { InMemoryNonceStore, InMemoryQuarantineStorage } from '@ipr/shared';
import { createApp } from '../src/app.js';
import { signedHeaders, testEnv } from './helpers/bff.js';

const student = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
const legal = '33333333-3333-4333-8333-333333333333';
const DISCLOSURE = 'd1111111-1111-4111-8111-111111111111';
const FILE_A = 'f1111111-1111-4111-8111-111111111111';
const FILE_B = 'f2222222-2222-4222-8222-222222222222';

describe('Delete a draft and withdraw a pending disclosure (migration 030)', () => {
  let mockPool: { query: ReturnType<typeof vi.fn> };
  let storage: InMemoryQuarantineStorage;
  let app: ReturnType<typeof createApp>;
  beforeEach(() => {
    mockPool = { query: vi.fn() };
    storage = new InMemoryQuarantineStorage();
    app = createApp(testEnv(), { dbPool: mockPool as unknown as Pool, nonceStore: new InMemoryNonceStore(3600), quarantineStorage: storage });
  });
  const call = (method: 'post' | 'delete', path: string, scope: string, actorId: string, roles: string[], body?: unknown) =>
    request(app)[method](path)
      .set(signedHeaders({ method: method.toUpperCase(), path, scope, actorId, roles, body }))
      .send(body as object | undefined);
  const del = (id = DISCLOSURE, actorId = student, roles = ['Student']) => call('delete', `/api/v1/drafts/${id}`, 'OP_DELETE_DRAFT', actorId, roles);
  const withdraw = (body?: unknown, id = DISCLOSURE, actorId = student, roles = ['Student']) => call('post', `/api/v1/disclosures/${id}/withdraw`, 'OP_WITHDRAW_DISCLOSURE', actorId, roles, body ?? {});

  describe('DELETE /drafts/:id', () => {
    it('calls the gateway as the signed-in user and removes the stored bytes of every deleted file', async () => {
      await storage.putQuarantineObject(FILE_A, Buffer.from('a'), 'a.pdf', 'application/pdf');
      await storage.putQuarantineObject(FILE_B, Buffer.from('b'), 'b.pdf', 'application/pdf');
      mockPool.query.mockResolvedValueOnce({ rows: [{ ids: [FILE_A, FILE_B] }] });
      const res = await del();
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ success: true, deleted: true, disclosureId: DISCLOSURE, filesRemoved: 2 });
      expect(mockPool.query.mock.calls[0][0]).toContain('public.delete_draft_disclosure_v1');
      expect(mockPool.query.mock.calls[0][1][1]).toBe(DISCLOSURE);
      expect(mockPool.query.mock.calls[0][1][0]).toContain(student); // the verified assertion of the signed-in user
      expect(await storage.getQuarantineObject(FILE_A)).toBeNull();
      expect(await storage.getQuarantineObject(FILE_B)).toBeNull();
    });

    it('also removes a file that had already been promoted after a clean scan', async () => {
      const stored = await storage.putQuarantineObject(FILE_A, Buffer.from('a'), 'a.pdf', 'application/pdf');
      const scanned = await storage.updateScanStatus(FILE_A, 'SCAN_CLEAN', stored.sha256Checksum);
      await storage.promoteObject(FILE_A, scanned.version, scanned.sha256Checksum);
      expect(await storage.getApprovedObject(FILE_A)).not.toBeNull(); // the precondition: it really was promoted
      mockPool.query.mockResolvedValueOnce({ rows: [{ ids: [FILE_A] }] });
      expect((await del()).status).toBe(200);
      expect(await storage.getApprovedObject(FILE_A)).toBeNull();
    });

    it('succeeds for a draft without files', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ ids: [] }] });
      const res = await del();
      expect(res.status).toBe(200);
      expect(res.body.filesRemoved).toBe(0);
    });

    it('still succeeds when a stored file cannot be removed (the database rows are already gone)', async () => {
      const failing = { deleteObject: vi.fn().mockRejectedValue(new Error('disk error')) };
      const failingApp = createApp(testEnv(), { dbPool: mockPool as unknown as Pool, nonceStore: new InMemoryNonceStore(3600), quarantineStorage: failing as never });
      mockPool.query.mockResolvedValueOnce({ rows: [{ ids: [FILE_A] }] });
      const path = `/api/v1/drafts/${DISCLOSURE}`;
      const res = await request(failingApp).delete(path).set(signedHeaders({ method: 'DELETE', path, scope: 'OP_DELETE_DRAFT', actorId: student, roles: ['Student'] }));
      expect(res.status).toBe(200);
      expect(failing.deleteObject).toHaveBeenCalledWith(FILE_A);
    });

    it('maps gateway refusals: 404 missing, 403 not the primary inventor, 422 already submitted', async () => {
      mockPool.query.mockRejectedValueOnce(new Error('NOT_FOUND: Disclosure does not exist'));
      expect((await del()).status).toBe(404);
      mockPool.query.mockRejectedValueOnce(Object.assign(new Error('FORBIDDEN: Only the primary inventor may delete this draft'), { code: '42501' }));
      expect((await del()).status).toBe(403);
      mockPool.query.mockRejectedValueOnce(new Error('INVALID_STATE: This disclosure was already submitted to the IPR Cell, so it can be withdrawn but not deleted'));
      const res = await del();
      expect(res.status).toBe(422);
      expect(res.body.detail).toContain('withdrawn but not deleted');
    });

    it('rejects a bad id with 400 and never touches the database', async () => {
      expect((await del('not-a-uuid')).status).toBe(400);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('is closed to roles outside Student and Faculty at the scope check', async () => {
      const res = await del(DISCLOSURE, legal, ['Legal']);
      expect([401, 403]).toContain(res.status);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('rejects a request signed for a different scope', async () => {
      const path = `/api/v1/drafts/${DISCLOSURE}`;
      const res = await request(app).delete(path).set(signedHeaders({ method: 'DELETE', path, scope: 'OP_UPDATE_DRAFT', actorId: student, roles: ['Student'] }));
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(mockPool.query).not.toHaveBeenCalled();
    });
  });

  describe('POST /disclosures/:id/withdraw', () => {
    it('passes the reason to the gateway', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{}] });
      const res = await withdraw({ reason: 'Filed elsewhere' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ success: true, withdrawn: true, disclosureId: DISCLOSURE });
      expect(mockPool.query.mock.calls[0][0]).toContain('public.withdraw_disclosure_v1');
      expect(mockPool.query.mock.calls[0][1].slice(1)).toEqual([DISCLOSURE, 'Filed elsewhere']);
    });

    it('works without a reason (the gateway gets null)', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{}] });
      expect((await withdraw({})).status).toBe(200);
      expect(mockPool.query.mock.calls[0][1][2]).toBeNull();
    });

    it('rejects a reason that is too long or a body with unknown fields', async () => {
      expect((await withdraw({ reason: 'x'.repeat(1001) })).status).toBe(400);
      expect((await withdraw({ reason: 'ok', stage: 'GRANTED' })).status).toBe(400);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('explains why a case that the IPR Cell already accepted cannot be withdrawn (422)', async () => {
      mockPool.query.mockRejectedValueOnce(new Error('INVALID_STATE: The IPR Cell has already taken this case beyond Cell Review (DRAFTING), so it can no longer be withdrawn here. Please write to the IPR Cell in the case chat'));
      const res = await withdraw({});
      expect(res.status).toBe(422);
      expect(res.body.detail).toContain('beyond Cell Review');
    });

    it('maps 404, 403 and a validation refusal from the gateway', async () => {
      mockPool.query.mockRejectedValueOnce(new Error('NOT_FOUND: Disclosure does not exist'));
      expect((await withdraw({})).status).toBe(404);
      mockPool.query.mockRejectedValueOnce(Object.assign(new Error('FORBIDDEN: Only the primary inventor may withdraw this disclosure'), { code: '42501' }));
      expect((await withdraw({})).status).toBe(403);
      mockPool.query.mockRejectedValueOnce(new Error('VALIDATION_FAILED: The reason must be at most 1000 characters'));
      expect((await withdraw({})).status).toBe(400);
    });

    it('rejects a bad id with 400', async () => {
      expect((await withdraw({}, 'nope')).status).toBe(400);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('is closed to Legal at the scope check', async () => {
      const res = await withdraw({}, DISCLOSURE, legal, ['Legal']);
      expect([401, 403]).toContain(res.status);
      expect(mockPool.query).not.toHaveBeenCalled();
    });
  });
});
