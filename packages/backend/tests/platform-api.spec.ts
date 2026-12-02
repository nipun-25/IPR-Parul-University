import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import type { Pool } from 'pg';
import { InMemoryNonceStore, InMemoryQuarantineStorage } from '@ipr/shared';
import { createApp } from '../src/app.js';
import { RealtimeHub } from '../src/services/realtime.service.js';
import { buildContentDisposition } from '../src/controllers/attachment-download.controller.js';
import { recordAuthEvent } from '../src/controllers/audit.controller.js';
import { signedHeaders, testEnv } from './helpers/bff.js';

const student = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
const admin = '44444444-4444-4444-8444-444444444444';
const attachmentId = 'c1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d';
const notificationId = '99999999-9999-4999-8999-999999999999';
const content = Buffer.from('%PDF-1.4 the real file bytes');
const sha = crypto.createHash('sha256').update(content).digest('hex');

describe('Platform APIs (migration 019): download, notifications, live stream, audit log', () => {
  let mockPool: { query: ReturnType<typeof vi.fn> };
  let storage: InMemoryQuarantineStorage;
  let hub: RealtimeHub;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    mockPool = { query: vi.fn() };
    storage = new InMemoryQuarantineStorage();
    hub = new RealtimeHub();
    app = createApp(testEnv(), {
      dbPool: mockPool as unknown as Pool,
      nonceStore: new InMemoryNonceStore(3600),
      quarantineStorage: storage,
      realtimeHub: hub
    });
  });

  const get = (path: string, scope: string, actorId = student, roles = ['Student'], query = '') =>
    request(app).get(path + (query ? `?${query}` : '')).set(signedHeaders({ path, query, scope, actorId, roles }));

  async function storeApproved(bytes = content) {
    const meta = await storage.putQuarantineObject(attachmentId, bytes, 'spec.pdf', 'application/pdf');
    const clean = await storage.updateScanStatus(attachmentId, 'SCAN_CLEAN', meta.sha256Checksum);
    await storage.promoteObject(attachmentId, clean.version, meta.sha256Checksum);
  }
  const authorized = (over: Record<string, unknown> = {}) =>
    mockPool.query.mockResolvedValueOnce({ rows: [{ out_file_name: 'spec.pdf', out_mime_type: 'application/pdf', out_file_size_bytes: String(content.length), out_sha256_hash: sha, ...over }] });

  describe('GET /attachments/:id/download', () => {
    it('streams the stored bytes as an attachment with hardened headers', async () => {
      await storeApproved();
      authorized();
      const res = await get(`/api/v1/attachments/${attachmentId}/download`, 'OP_DOWNLOAD_ATTACHMENT').buffer(true).parse((r, cb) => {
        const chunks: Buffer[] = []; r.on('data', (c) => chunks.push(c)); r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
      expect(res.status).toBe(200);
      expect((res.body as Buffer).equals(content)).toBe(true);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toMatch(/^attachment; filename="spec.pdf"/);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(String(mockPool.query.mock.calls[0][0])).toContain('authorize_attachment_download_v1');
    });

    it('sends unknown types as opaque downloads', async () => {
      await storeApproved();
      authorized({ out_mime_type: 'text/html' });
      const res = await get(`/api/v1/attachments/${attachmentId}/download`, 'OP_DOWNLOAD_ATTACHMENT');
      expect(res.headers['content-type']).toContain('application/octet-stream');
    });

    it('returns 403 when the database refuses the actor, without touching storage', async () => {
      await storeApproved();
      mockPool.query.mockRejectedValueOnce(Object.assign(new Error('FORBIDDEN: Actor not authorized to download attachment'), { code: '42501' }));
      const res = await get(`/api/v1/attachments/${attachmentId}/download`, 'OP_DOWNLOAD_ATTACHMENT', '55555555-5555-4555-8555-555555555555', ['Legal']);
      expect(res.status).toBe(403);
    });

    it('returns 422 for a file that is not clean', async () => {
      mockPool.query.mockRejectedValueOnce(new Error('INVALID_STATE: Attachment is not available for download (scan status: INFECTED)'));
      const res = await get(`/api/v1/attachments/${attachmentId}/download`, 'OP_DOWNLOAD_ATTACHMENT');
      expect(res.status).toBe(422);
      expect(res.body.detail).toContain('INFECTED');
    });

    it('returns 404 when the registered file has no content in storage (for example after a restart of the old in-memory store)', async () => {
      authorized();
      const res = await get(`/api/v1/attachments/${attachmentId}/download`, 'OP_DOWNLOAD_ATTACHMENT');
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('FILE_NOT_AVAILABLE');
    });

    it('refuses to send bytes that do not match the checksum registered at upload', async () => {
      await storeApproved(Buffer.from('different bytes'));
      authorized();
      const res = await get(`/api/v1/attachments/${attachmentId}/download`, 'OP_DOWNLOAD_ATTACHMENT');
      expect(res.status).toBe(500);
      expect(res.body.code).toBe('FILE_INTEGRITY_ERROR');
    });

    it('validates the id before touching the database', async () => {
      expect((await get('/api/v1/attachments/not-a-uuid/download', 'OP_DOWNLOAD_ATTACHMENT')).status).toBe(400);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('passes the signed scope to the gateway, which refuses any scope but its own', async () => {
      await storeApproved();
      mockPool.query.mockRejectedValueOnce(new Error('BFF_SCOPE_AUTHORIZATION_DENIED: Assertion scope "OP_VIEW_DISCLOSURE" does not match required gateway scope "OP_DOWNLOAD_ATTACHMENT"'));
      const res = await get(`/api/v1/attachments/${attachmentId}/download`, 'OP_VIEW_DISCLOSURE');
      expect(res.status).toBe(403);
      expect(JSON.parse(mockPool.query.mock.calls[0][1][0]).operation_scope).toBe('OP_VIEW_DISCLOSURE');
    });

    it('builds a safe Content-Disposition for hostile or non-ASCII file names', () => {
      expect(buildContentDisposition('Résumé "final".pdf')).toBe(`attachment; filename="R_sum_ _final_.pdf"; filename*=UTF-8''R%C3%A9sum%C3%A9%20_final_.pdf`);
      expect(buildContentDisposition('a\r\nSet-Cookie: x=1.pdf')).not.toMatch(/[\r\n]/);
    });
  });

  describe('notifications', () => {
    const row = (over: Record<string, unknown> = {}) => ({
      out_id: notificationId, out_kind: 'PATENT_STAGE_CHANGED', out_title: 'Patent stage updated', out_body: 'Moved to Drafting',
      out_link: '/student/tracking?tracking=IPR-1', out_disclosure_id: null, out_read_at: null,
      out_created_at: new Date('2026-12-02T10:00:00Z'), out_total_count: '7', out_unread_count: '3', ...over
    });

    it('lists the actor\'s notifications with counts and drops unsafe links', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [row(), row({ out_id: '88888888-8888-4888-8888-888888888888', out_link: '//evil.example/x' }), row({ out_id: '77777777-7777-4777-8777-777777777777', out_link: 'https://evil.example' })] });
      const res = await get('/api/v1/notifications', 'OP_VIEW_NOTIFICATIONS', student, ['Student'], 'limit=5&unreadOnly=true');
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ success: true, totalCount: 7, unreadCount: 3 });
      expect(res.body.items[0]).toMatchObject({ id: notificationId, link: '/student/tracking?tracking=IPR-1', readAt: null, createdAt: '2026-12-02T10:00:00.000Z' });
      expect(res.body.items[1].link).toBeNull();
      expect(res.body.items[2].link).toBeNull();
      expect(mockPool.query.mock.calls[0][1].slice(1)).toEqual([5, 0, true]);
    });

    it('returns an empty list with zero counts', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });
      const res = await get('/api/v1/notifications', 'OP_VIEW_NOTIFICATIONS');
      expect(res.body).toMatchObject({ items: [], totalCount: 0, unreadCount: 0 });
    });

    it('validates the query', async () => {
      expect((await get('/api/v1/notifications', 'OP_VIEW_NOTIFICATIONS', student, ['Student'], 'limit=0')).status).toBe(400);
      expect((await get('/api/v1/notifications', 'OP_VIEW_NOTIFICATIONS', student, ['Student'], 'limit=500')).status).toBe(400);
      expect((await get('/api/v1/notifications', 'OP_VIEW_NOTIFICATIONS', student, ['Student'], 'bogus=1')).status).toBe(400);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('marks one read, marks all read, and deletes — each with the management scope', async () => {
      mockPool.query.mockResolvedValue({ rows: [{ mark_all_notifications_read_v1: 4 }] });
      const read = await request(app).post(`/api/v1/notifications/${notificationId}/read`).set(signedHeaders({ method: 'POST', path: `/api/v1/notifications/${notificationId}/read`, scope: 'OP_MANAGE_NOTIFICATIONS', actorId: student, roles: ['Student'] })).send();
      expect(read.status).toBe(200);
      const all = await request(app).post('/api/v1/notifications/read-all').set(signedHeaders({ method: 'POST', path: '/api/v1/notifications/read-all', scope: 'OP_MANAGE_NOTIFICATIONS', actorId: student, roles: ['Student'] })).send();
      expect(all.body).toEqual({ success: true, updated: 4 });
      const del = await request(app).delete(`/api/v1/notifications/${notificationId}`).set(signedHeaders({ method: 'DELETE', path: `/api/v1/notifications/${notificationId}`, scope: 'OP_MANAGE_NOTIFICATIONS', actorId: student, roles: ['Student'] })).send();
      expect(del.status).toBe(200);
      const sql = mockPool.query.mock.calls.map((c) => String(c[0]));
      expect(sql[0]).toContain('mark_notification_read_v1');
      expect(sql[1]).toContain('mark_all_notifications_read_v1');
      expect(sql[2]).toContain('delete_notification_v1');
    });

    it('returns 404 for someone else\'s notification (the database reports NOT_FOUND)', async () => {
      mockPool.query.mockRejectedValueOnce(new Error('NOT_FOUND: Notification does not exist'));
      const res = await request(app).post(`/api/v1/notifications/${notificationId}/read`).set(signedHeaders({ method: 'POST', path: `/api/v1/notifications/${notificationId}/read`, scope: 'OP_MANAGE_NOTIFICATIONS', actorId: student, roles: ['Student'] })).send();
      expect(res.status).toBe(404);
    });

    it('rejects the wrong scope and a malformed id', async () => {
      const bad = await request(app).post(`/api/v1/notifications/${notificationId}/read`).set(signedHeaders({ method: 'POST', path: `/api/v1/notifications/${notificationId}/read`, scope: 'OP_VIEW_NOTIFICATIONS', actorId: student, roles: ['Student'] })).send();
      expect(bad.status).toBeGreaterThanOrEqual(400);
      const malformed = await request(app).post('/api/v1/notifications/not-a-uuid/read').set(signedHeaders({ method: 'POST', path: '/api/v1/notifications/not-a-uuid/read', scope: 'OP_MANAGE_NOTIFICATIONS', actorId: student, roles: ['Student'] })).send();
      expect(malformed.status).toBe(400);
    });
  });

  describe('GET /audit-log', () => {
    const audit = (over: Record<string, unknown> = {}) => ({
      out_id: notificationId, out_occurred_at: new Date('2026-12-02T09:00:00Z'), out_actor_id: admin, out_actor_email: 'admin@x.in', out_actor_roles: ['Administrator'],
      out_action: 'PATENT_STAGE_CHANGED', out_entity_type: 'PATENT_APPLICATION', out_entity_id: attachmentId, out_details: { to_stage: 'DRAFTING' }, out_ip_address: null, out_total_count: '12', ...over
    });

    it('passes every filter to the gateway and maps the rows', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [audit()] });
      const q = 'action=PATENT_STAGE_CHANGED&actorEmail=admin&entityType=PATENT_APPLICATION&from=2026-12-01T00:00:00Z&to=2026-12-03T00:00:00Z&limit=10&offset=20';
      const res = await get('/api/v1/audit-log', 'OP_VIEW_AUDIT_LOG', admin, ['Administrator'], q);
      expect(res.status).toBe(200);
      expect(res.body.totalCount).toBe(12);
      expect(res.body.items[0]).toMatchObject({ action: 'PATENT_STAGE_CHANGED', actorEmail: 'admin@x.in', details: { to_stage: 'DRAFTING' }, occurredAt: '2026-12-02T09:00:00.000Z' });
      expect(mockPool.query.mock.calls[0][1].slice(1)).toEqual(['PATENT_STAGE_CHANGED', 'admin', 'PATENT_APPLICATION', '2026-12-01T00:00:00Z', '2026-12-03T00:00:00Z', 10, 20]);
    });

    it('is Administrator-only: the scope registry blocks other roles before the database', async () => {
      const res = await get('/api/v1/audit-log', 'OP_VIEW_AUDIT_LOG', student, ['Student']);
      expect(res.status).toBe(403);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('maps a database refusal to 403 and rejects unknown actions and dates', async () => {
      mockPool.query.mockRejectedValueOnce(Object.assign(new Error('FORBIDDEN: not an Administrator'), { code: '42501' }));
      expect((await get('/api/v1/audit-log', 'OP_VIEW_AUDIT_LOG', admin, ['Administrator'])).status).toBe(403);
      expect((await get('/api/v1/audit-log', 'OP_VIEW_AUDIT_LOG', admin, ['Administrator'], 'action=DROP_TABLE')).status).toBe(400);
      expect((await get('/api/v1/audit-log', 'OP_VIEW_AUDIT_LOG', admin, ['Administrator'], 'from=yesterday')).status).toBe(400);
    });

    it('recordAuthEvent never throws and never logs the email on failure', async () => {
      const pool = { query: vi.fn().mockRejectedValue(new Error('db down')) };
      await expect(recordAuthEvent(pool as unknown as Pool, 'AUTH_LOGIN_FAILED', 'someone@x.in', null, '1.2.3.4')).resolves.toBeUndefined();
      expect(pool.query.mock.calls[0][1]).toEqual(['AUTH_LOGIN_FAILED', 'someone@x.in', null, '1.2.3.4']);
      await expect(recordAuthEvent(undefined, 'AUTH_LOGIN_SUCCESS', 'a@b.c', null, undefined)).resolves.toBeUndefined();
    });
  });

  describe('GET /notifications/stream (server-sent events)', () => {
    let server: http.Server;
    let port: number;

    beforeEach(async () => {
      server = app.listen(0, '127.0.0.1');
      await new Promise<void>((r) => server.once('listening', () => r()));
      port = (server.address() as AddressInfo).port;
    });
    afterEach(async () => {
      await hub.stop();
      await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections?.(); });
    });

    function openStream(actorId: string, roles = ['Student'], scope = 'OP_VIEW_NOTIFICATIONS') {
      const path = '/api/v1/notifications/stream';
      return new Promise<{ status: number; chunks: string[]; close: () => void; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
        const req = http.get({ host: '127.0.0.1', port, path, headers: signedHeaders({ path, scope, actorId, roles }) }, (res) => {
          const chunks: string[] = [];
          res.setEncoding('utf8');
          res.on('data', (d) => chunks.push(d));
          resolve({ status: res.statusCode ?? 0, chunks, headers: res.headers, close: () => req.destroy() });
        });
        req.on('error', reject);
      });
    }
    const until = async (cond: () => boolean) => { for (let i = 0; i < 100 && !cond(); i += 1) await new Promise((r) => setTimeout(r, 20)); };

    it('opens an event stream, pushes events only to the right user, and cleans up on disconnect', async () => {
      const mine = await openStream(student);
      const theirs = await openStream('66666666-6666-4666-8666-666666666666');
      expect(mine.status).toBe(200);
      expect(mine.headers['content-type']).toContain('text/event-stream');
      expect(mine.headers['cache-control']).toContain('no-cache');
      await until(() => mine.chunks.join('').includes('event: ready'));
      expect(mine.chunks.join('')).toContain('event: ready');
      expect(hub.connectionCount(student)).toBe(1);

      hub.handleDatabaseEvent(JSON.stringify({ type: 'notification', recipient: student, id: notificationId }));
      await until(() => mine.chunks.join('').includes(notificationId));
      expect(mine.chunks.join('')).toContain(`event: notification\ndata: {"id":"${notificationId}"}`);
      expect(theirs.chunks.join('')).not.toContain(notificationId);

      mine.close();
      await until(() => hub.connectionCount(student) === 0);
      expect(hub.connectionCount(student)).toBe(0);
      theirs.close();
    });

    it('refuses a stream opened with the wrong scope', async () => {
      const res = await openStream(student, ['Student'], 'OP_DOWNLOAD_ATTACHMENT');
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(hub.connectionCount()).toBe(0);
      res.close();
    });
  });
});
