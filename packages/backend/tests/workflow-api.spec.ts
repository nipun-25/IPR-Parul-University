import crypto from 'node:crypto';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { Pool } from 'pg';
import { InMemoryNonceStore, InMemoryQuarantineStorage, computeSha256, buildCanonicalAssertionString, signCanonicalAssertion } from '@ipr/shared';
import { createApp } from '../src/app.js';
import { renderEmailTemplate } from '../src/services/email-templates.js';
import { signedHeaders, testEnv, TEST_SECRET_HEX } from './helpers/bff.js';

const legal = '55555555-5555-4555-8555-555555555555';
const student = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
const patentId = 'b1111111-1111-4111-8111-111111111111';
const disclosureId = 'd2222222-2222-4222-8222-222222222222';
const attachmentId = 'c1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d';

describe('Workflow APIs (migration 020): Cell Review, hearing, revisions, stage chat', () => {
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

  const post = (path: string, scope: string, body: unknown, actorId = legal, roles = ['Legal']) =>
    request(app).post(path).set(signedHeaders({ method: 'POST', path, scope, actorId, roles, body })).send(body as object);
  const get = (path: string, scope: string, actorId = student, roles = ['Student']) =>
    request(app).get(path).set(signedHeaders({ path, scope, actorId, roles }));

  describe('POST /patents/:id/cell-review', () => {
    it('records an accept without a remark', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ decide_cell_review_v1: 'dec-1' }] });
      const res = await post(`/api/v1/patents/${patentId}/cell-review`, 'OP_DECIDE_CELL_REVIEW', { decision: 'ACCEPTED' });
      expect(res.status).toBe(201);
      expect(res.body.decisionId).toBe('dec-1');
      const [sql, params] = mockPool.query.mock.calls[0];
      expect(String(sql)).toContain('decide_cell_review_v1');
      expect(params.slice(1)).toEqual([patentId, 'ACCEPTED', null]);
    });

    it('requires a remark for a revision request or a rejection before touching the database', async () => {
      for (const decision of ['REVISION_REQUESTED', 'REJECTED']) {
        const res = await post(`/api/v1/patents/${patentId}/cell-review`, 'OP_DECIDE_CELL_REVIEW', { decision });
        expect(res.status).toBe(400);
      }
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('rejects unknown decisions and extra fields', async () => {
      expect((await post(`/api/v1/patents/${patentId}/cell-review`, 'OP_DECIDE_CELL_REVIEW', { decision: 'MAYBE' })).status).toBe(400);
      expect((await post(`/api/v1/patents/${patentId}/cell-review`, 'OP_DECIDE_CELL_REVIEW', { decision: 'ACCEPTED', stage: 'GRANTED' })).status).toBe(400);
    });

    it('turns gateway refusals into 403 and 422', async () => {
      mockPool.query.mockRejectedValueOnce(new Error('FORBIDDEN: Not permitted to decide this case'));
      expect((await post(`/api/v1/patents/${patentId}/cell-review`, 'OP_DECIDE_CELL_REVIEW', { decision: 'ACCEPTED' })).status).toBe(403);
      mockPool.query.mockRejectedValueOnce(new Error('INVALID_STATE: The disclosure is with the inventor for revision; wait for it to be resubmitted'));
      const res = await post(`/api/v1/patents/${patentId}/cell-review`, 'OP_DECIDE_CELL_REVIEW', { decision: 'ACCEPTED' });
      expect(res.status).toBe(422);
      expect(res.body.detail).toContain('with the inventor for revision');
    });

    it('is not available to a student', async () => {
      const res = await post(`/api/v1/patents/${patentId}/cell-review`, 'OP_DECIDE_CELL_REVIEW', { decision: 'ACCEPTED' }, student, ['Student']);
      expect(res.status).toBeGreaterThanOrEqual(401);
      expect(res.status).toBeLessThan(500);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('rejects a malformed patent id', async () => {
      expect((await post('/api/v1/patents/not-a-uuid/cell-review', 'OP_DECIDE_CELL_REVIEW', { decision: 'ACCEPTED' })).status).toBe(400);
    });
  });

  describe('POST /patents/:id/hearing', () => {
    it('stores a hearing date and notes', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{}] });
      const res = await post(`/api/v1/patents/${patentId}/hearing`, 'OP_SET_PATENT_HEARING', { hearingAt: '2026-12-20T10:30:00+05:30', notes: 'Room 4' });
      expect(res.status).toBe(200);
      expect(mockPool.query.mock.calls[0][1].slice(1)).toEqual([patentId, '2026-12-20T10:30:00+05:30', 'Room 4']);
    });

    it('refuses a date without a timezone offset', async () => {
      const res = await post(`/api/v1/patents/${patentId}/hearing`, 'OP_SET_PATENT_HEARING', { hearingAt: '2026-12-20T10:30:00' });
      expect(res.status).toBe(400);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('explains when the date is not in the future', async () => {
      mockPool.query.mockRejectedValueOnce(new Error('VALIDATION_FAILED: The hearing date and time must be in the future'));
      const res = await post(`/api/v1/patents/${patentId}/hearing`, 'OP_SET_PATENT_HEARING', { hearingAt: '2020-01-01T00:00:00Z' });
      expect(res.status).toBe(400);
      expect(res.body.detail).toContain('in the future');
    });
  });

  describe('workflow and revisions', () => {
    it('returns the workflow facts', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ result: { capacity: 'LEGAL', currentStage: 'FER', hearingAt: null, decisions: [] } }] });
      const res = await get(`/api/v1/patents/${patentId}/workflow`, 'OP_VIEW_PATENT_WORKFLOW', legal, ['Legal']);
      expect(res.status).toBe(200);
      expect(res.body.workflow.currentStage).toBe('FER');
    });

    it('hides a case from a stranger as 403', async () => {
      mockPool.query.mockRejectedValueOnce(Object.assign(new Error('FORBIDDEN: Not permitted to view this case'), { code: '42501' }));
      expect((await get(`/api/v1/patents/${patentId}/workflow`, 'OP_VIEW_PATENT_WORKFLOW')).status).toBe(403);
    });

    it('lists the filer\'s open revision requests', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{
        out_disclosure_id: disclosureId, out_tracking_number: 'IPR-202612003-A7Q', out_title: 'Drone',
        out_requested_at: new Date('2026-12-02T10:00:00Z'), out_remark: 'Add figures', out_revision_count: 1
      }] });
      const res = await get('/api/v1/revisions/mine', 'OP_VIEW_PATENT_WORKFLOW');
      expect(res.status).toBe(200);
      expect(res.body.revisions).toEqual([{ disclosureId, trackingNumber: 'IPR-202612003-A7Q', title: 'Drone', requestedAt: '2026-12-02T10:00:00.000Z', remark: 'Add figures', revisionCount: 1 }]);
    });
  });

  describe('stage chat', () => {
    it('reads the thread', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ result: { currentStage: 'DRAFTING', canPost: true, blockedReason: null, messages: [] } }] });
      const res = await get(`/api/v1/disclosures/${disclosureId}/chat`, 'OP_VIEW_PATENT_WORKFLOW');
      expect(res.status).toBe(200);
      expect(res.body.thread.canPost).toBe(true);
    });

    it('posts a message with files', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ post_patent_message_v1: 'msg-1' }] });
      const res = await post(`/api/v1/disclosures/${disclosureId}/chat`, 'OP_PATENT_CHAT', { body: ' hello ', attachmentIds: [attachmentId] }, student, ['Student']);
      expect(res.status).toBe(201);
      expect(mockPool.query.mock.calls[0][1].slice(1)).toEqual([disclosureId, 'hello', [attachmentId]]);
    });

    it('refuses an empty message and more than five files', async () => {
      expect((await post(`/api/v1/disclosures/${disclosureId}/chat`, 'OP_PATENT_CHAT', { body: '   ' })).status).toBe(400);
      const many = Array.from({ length: 6 }, () => crypto.randomUUID());
      expect((await post(`/api/v1/disclosures/${disclosureId}/chat`, 'OP_PATENT_CHAT', { body: 'x', attachmentIds: many })).status).toBe(400);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('shows the person why they cannot write', async () => {
      mockPool.query.mockRejectedValueOnce(new Error('FORBIDDEN: You can reply here during Drafting, FER and Hearing. Legal can write at every stage.'));
      const res = await post(`/api/v1/disclosures/${disclosureId}/chat`, 'OP_PATENT_CHAT', { body: 'hi' }, student, ['Student']);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('CHAT_NOT_ALLOWED');
      expect(res.body.detail).toContain('Drafting, FER and Hearing');
    });

    it('does not leak internals for a plain access refusal', async () => {
      mockPool.query.mockRejectedValueOnce(Object.assign(new Error('FORBIDDEN: Not permitted to use the chat for this case'), { code: '42501' }));
      const res = await post(`/api/v1/disclosures/${disclosureId}/chat`, 'OP_PATENT_CHAT', { body: 'hi' }, student, ['Student']);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ACCESS_DENIED');
    });

    it('registers a chat file with a server-chosen storage key', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ out_attachment_id: attachmentId }] });
      const body = { fileName: 'draft.pdf', fileSizeBytes: 100, mimeType: 'application/pdf', sha256Hash: 'a'.repeat(64) };
      const res = await post(`/api/v1/disclosures/${disclosureId}/chat/attachments`, 'OP_PATENT_CHAT', body);
      expect(res.status).toBe(201);
      expect(res.body.attachmentId).toBe(attachmentId);
      const params = mockPool.query.mock.calls[0][1];
      expect(params[6]).toMatch(new RegExp(`^chat/${disclosureId}/[0-9a-f-]{36}$`));
      const withPath = await post(`/api/v1/disclosures/${disclosureId}/chat/attachments`, 'OP_PATENT_CHAT', { ...body, storagePath: '../../etc' });
      expect(withPath.status).toBe(400);
    });

    it('uploads chat file bytes through the chat gateway and the scanner', async () => {
      const content = Buffer.from('%PDF-1.4 chat file');
      const sha = crypto.createHash('sha256').update(content).digest('hex');
      const scanAndRecord = vi.fn().mockResolvedValue({ scanStatus: 'CLEAN', scanDetails: 'ok' });
      const scannerApp = createApp(testEnv(), {
        dbPool: mockPool as unknown as Pool,
        nonceStore: new InMemoryNonceStore(3600),
        quarantineStorage: new InMemoryQuarantineStorage(),
        scannerService: { scanAndRecord } as never
      });
      mockPool.query.mockResolvedValueOnce({ rows: [{
        out_attachment_id: attachmentId, out_disclosure_id: disclosureId, out_file_name: 'draft.pdf',
        out_file_size_bytes: String(content.length), out_mime_type: 'application/pdf', out_sha256_hash: sha,
        out_storage_path: 'chat/x/y', out_token_id: 'tok-1'
      }] });
      const path = `/api/v1/chat-attachments/${attachmentId}/upload`;
      const headers = signedHeaders({ method: 'POST', path, scope: 'OP_UPLOAD_CHAT_ATTACHMENT', actorId: legal, roles: ['Legal'] });
      headers['X-BFF-Body-Hash'] = computeSha256(content);
      // The signature covers the body hash, so sign again with the real hash of the bytes.
      const canonical = buildCanonicalAssertionString({
        method: 'POST', canonicalPath: path, queryParams: '', operationScope: 'OP_UPLOAD_CHAT_ATTACHMENT',
        actorId: legal, roles: ['Legal'] as never, timestamp: headers['X-BFF-Timestamp'], nonce: headers['X-BFF-Nonce'], bodyHash: headers['X-BFF-Body-Hash']
      });
      headers['X-BFF-Signature'] = signCanonicalAssertion(canonical, TEST_SECRET_HEX);
      headers['Content-Type'] = 'application/pdf';

      const res = await request(scannerApp).post(path).set(headers).send(content);
      expect(res.status).toBe(200);
      expect(res.body.scanStatus).toBe('CLEAN');
      expect(String(mockPool.query.mock.calls[0][0])).toContain('get_chat_attachment_upload_context_v1');
      expect(scanAndRecord).toHaveBeenCalledWith(expect.objectContaining({ attachmentId, tokenId: 'tok-1', sha256Hash: sha }));
    });

    it('tells the uploader when someone else registered the file', async () => {
      const content = Buffer.from('%PDF-1.4 chat file');
      mockPool.query.mockRejectedValueOnce(new Error('FORBIDDEN: Only the person who registered this file may upload its content'));
      const path = `/api/v1/chat-attachments/${attachmentId}/upload`;
      const headers = signedHeaders({ method: 'POST', path, scope: 'OP_UPLOAD_CHAT_ATTACHMENT', actorId: student, roles: ['Student'] });
      headers['X-BFF-Body-Hash'] = computeSha256(content);
      const canonical = buildCanonicalAssertionString({
        method: 'POST', canonicalPath: path, queryParams: '', operationScope: 'OP_UPLOAD_CHAT_ATTACHMENT',
        actorId: student, roles: ['Student'] as never, timestamp: headers['X-BFF-Timestamp'], nonce: headers['X-BFF-Nonce'], bodyHash: headers['X-BFF-Body-Hash']
      });
      headers['X-BFF-Signature'] = signCanonicalAssertion(canonical, TEST_SECRET_HEX);
      headers['Content-Type'] = 'application/pdf';
      const res = await request(app).post(path).set(headers).send(content);
      expect(res.status).toBe(403);
      expect(res.body.detail).toContain('registered this file');
    });
  });

  describe('email templates', () => {
    it('renders the revision request with the remark and a link', () => {
      const mail = renderEmailTemplate('REVISION_REQUESTED', { title: 'Drone', trackingNumber: 'IPR-1', remark: 'Add figures', link: '/student/tracking?tracking=IPR-1' }, 'https://ipr.example');
      expect(mail.subject).toBe('Action Required: Revision requested for IPR-1');
      expect(mail.text).toContain('Remark from the IPR Cell: Add figures');
      expect(mail.text).toContain('https://ipr.example/student/tracking?tracking=IPR-1');
    });

    it('renders the hearing date without inventing details', () => {
      const mail = renderEmailTemplate('HEARING_SCHEDULED', { title: 'Drone', trackingNumber: 'IPR-1', when: '20 Dec 2026, 10:30 AM IST', link: '/student/tracking' }, 'https://ipr.example');
      expect(mail.subject).toContain('20 Dec 2026, 10:30 AM IST');
      expect(mail.text).toContain('scheduled for 20 Dec 2026, 10:30 AM IST');
      expect(mail.text).not.toContain('Notes:');
    });
  });
});
