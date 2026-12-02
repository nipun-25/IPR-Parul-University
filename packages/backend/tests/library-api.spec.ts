import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { Pool } from 'pg';
import {
  InMemoryNonceStore, InMemoryQuarantineStorage, computeSha256, buildCanonicalAssertionString, signCanonicalAssertion
} from '@ipr/shared';
import { createApp } from '../src/app.js';
import { ScannerUnavailableError } from '../src/services/antivirus/antivirus-engine.js';
import { sniffLibraryFile } from '../src/controllers/library.controller.js';
import { signedHeaders, testEnv, TEST_SECRET_HEX } from './helpers/bff.js';

const admin = '66666666-6666-4666-8666-666666666666';
const student = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
const DOC = 'd1111111-1111-4111-8111-111111111111';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');
const DOCX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40), Buffer.from('word/document.xml')]);
const ZIP_NOT_DOCX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40), Buffer.from('other/file.txt')]);

describe('Library APIs (migration 028)', () => {
  let mockPool: { query: ReturnType<typeof vi.fn> };
  let scanBytes: ReturnType<typeof vi.fn>;
  let app: ReturnType<typeof createApp>;
  beforeEach(() => {
    mockPool = { query: vi.fn() };
    scanBytes = vi.fn().mockResolvedValue({ status: 'CLEAN', details: 'ok' });
    app = createApp(testEnv(), { dbPool: mockPool as unknown as Pool, nonceStore: new InMemoryNonceStore(3600), quarantineStorage: new InMemoryQuarantineStorage(), scannerService: { scanBytes } as never });
  });
  const call = (method: 'get' | 'post' | 'delete', path: string, scope: string, actorId: string, roles: string[], body?: unknown, query = '') =>
    request(app)[method](path + (query ? `?${query}` : ''))
      .set(signedHeaders({ method: method.toUpperCase(), path, scope, actorId, roles, body, query }))
      .send(body as object | undefined);
  const upload = (content: Buffer, name = 'policy.pdf', id = DOC, actorId = admin, roles = ['Administrator']) => {
    const path = `/api/v1/library/${id}/file`;
    const query = `name=${encodeURIComponent(name)}`;
    const headers = signedHeaders({ method: 'POST', path, query, scope: 'OP_MANAGE_LIBRARY', actorId, roles });
    headers['X-BFF-Body-Hash'] = computeSha256(content);
    headers['X-BFF-Signature'] = signCanonicalAssertion(buildCanonicalAssertionString({
      method: 'POST', canonicalPath: path, queryParams: query, operationScope: 'OP_MANAGE_LIBRARY', actorId, roles: roles as never,
      timestamp: headers['X-BFF-Timestamp'], nonce: headers['X-BFF-Nonce'], bodyHash: headers['X-BFF-Body-Hash']
    }), TEST_SECRET_HEX);
    headers['Content-Type'] = 'application/octet-stream';
    return request(app).post(`${path}?${query}`).set(headers).send(content);
  };

  it('lists published documents for any role and asks for unpublished ones only when told to', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [{ result: [{ id: DOC, title: 'IPR Policy' }] }] });
    const res = await call('get', '/api/v1/library', 'OP_VIEW_LIBRARY', student, ['Student']);
    expect(res.status).toBe(200);
    expect(res.body.documents[0].title).toBe('IPR Policy');
    expect(mockPool.query.mock.calls[0][1][1]).toBe(false);
    mockPool.query.mockResolvedValueOnce({ rows: [{ result: [] }] });
    await call('get', '/api/v1/library', 'OP_VIEW_LIBRARY', admin, ['Administrator'], undefined, 'includeUnpublished=true');
    expect(mockPool.query.mock.calls[1][1][1]).toBe(true);
  });

  it('maps the database refusal for a student asking for unpublished documents to 403', async () => {
    mockPool.query.mockRejectedValueOnce(Object.assign(new Error('FORBIDDEN: Only an Administrator can see unpublished documents'), { code: '42501' }));
    expect((await call('get', '/api/v1/library', 'OP_VIEW_LIBRARY', student, ['Student'], undefined, 'includeUnpublished=true')).status).toBe(403);
  });

  it('returns one document, and 400 for a bad id, 404 for a missing one', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [{ result: { id: DOC, bodyText: 'Hello' } }] });
    const res = await call('get', `/api/v1/library/${DOC}`, 'OP_VIEW_LIBRARY', student, ['Student']);
    expect(res.body.document.bodyText).toBe('Hello');
    expect((await call('get', '/api/v1/library/not-a-uuid', 'OP_VIEW_LIBRARY', student, ['Student'])).status).toBe(400);
    mockPool.query.mockRejectedValueOnce(new Error('NOT_FOUND: Document does not exist'));
    expect((await call('get', `/api/v1/library/${DOC}`, 'OP_VIEW_LIBRARY', student, ['Student'])).status).toBe(404);
  });

  it('serves a PDF inline and a Word file as an attachment, never sniffed', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [{ out_data: PDF, out_name: 'IPR Policy.pdf', out_mime: 'application/pdf' }] });
    const pdf = await call('get', `/api/v1/library/${DOC}/file`, 'OP_VIEW_LIBRARY', student, ['Student']);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.headers['content-disposition']).toContain('inline');
    expect(pdf.headers['x-content-type-options']).toBe('nosniff');
    mockPool.query.mockResolvedValueOnce({ rows: [{ out_data: DOCX, out_name: 'Policy.docx', out_mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }] });
    const docx = await call('get', `/api/v1/library/${DOC}/file`, 'OP_VIEW_LIBRARY', student, ['Student']);
    expect(docx.headers['content-disposition']).toContain('attachment');
  });

  it('saves a document: create 201, update 200, and refuses bad input before the database', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [{ id: DOC }] });
    const created = await call('post', '/api/v1/library', 'OP_MANAGE_LIBRARY', admin, ['Administrator'], { category: 'POLICY', title: 'IPR Policy', kind: 'FILE', versionLabel: 'v1', sortOrder: 1, isPublished: false });
    expect(created.status).toBe(201);
    expect(mockPool.query.mock.calls[0][1].slice(1)).toEqual([null, 'POLICY', 'IPR Policy', '', 'FILE', null, null, 'v1', 1, false]);
    mockPool.query.mockResolvedValueOnce({ rows: [{ id: DOC }] });
    expect((await call('post', '/api/v1/library', 'OP_MANAGE_LIBRARY', admin, ['Administrator'], { id: DOC, category: 'RESOURCE', title: 'Forms', kind: 'LINK', linkUrl: 'https://example.test/forms', isPublished: true })).status).toBe(200);
    mockPool.query.mockClear();
    for (const bad of [
      { category: 'OTHER', title: 'T', kind: 'TEXT', bodyText: 'x' },
      { category: 'RESOURCE', title: 'T', kind: 'LINK', linkUrl: 'javascript:alert(1)' },
      { category: 'RESOURCE', title: 'T', kind: 'LINK', linkUrl: 'ftp://example.test/x' },
      { category: 'RESOURCE', title: 'T', kind: 'TEXT', bodyText: '   ' },
      { category: 'RESOURCE', title: '', kind: 'TEXT', bodyText: 'x' },
      { category: 'RESOURCE', title: 'T', kind: 'TEXT', bodyText: 'x', extra: 1 }
    ]) {
      expect((await call('post', '/api/v1/library', 'OP_MANAGE_LIBRARY', admin, ['Administrator'], bad)).status).toBe(400);
    }
    expect(mockPool.query).not.toHaveBeenCalled();
  });

  it('keeps every management route to the Administrator', async () => {
    expect((await call('post', '/api/v1/library', 'OP_MANAGE_LIBRARY', student, ['Student'], { category: 'RESOURCE', title: 'T', kind: 'TEXT', bodyText: 'x' })).status).toBe(403);
    expect((await call('delete', `/api/v1/library/${DOC}`, 'OP_MANAGE_LIBRARY', student, ['Student'])).status).toBe(403);
    expect((await upload(PDF, 'a.pdf', DOC, student, ['Student'])).status).toBe(403);
    expect(mockPool.query).not.toHaveBeenCalled();
  });

  describe('file upload', () => {
    it('stores a scanned PDF with the type taken from its bytes and the name from the query', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{}] });
      const res = await upload(PDF, 'IPR Policy v1.pdf');
      expect(res.status).toBe(200);
      expect(scanBytes).toHaveBeenCalledTimes(1);
      const [sql, params] = mockPool.query.mock.calls[0];
      expect(String(sql)).toContain('set_library_file_v1');
      expect(params[1]).toBe(DOC);
      expect(params[3]).toBe('IPR Policy v1.pdf');
      expect(params[4]).toBe('application/pdf');
    });

    it('accepts a Word file', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{}] });
      expect((await upload(DOCX, 'Policy.docx')).status).toBe(200);
      expect(mockPool.query.mock.calls[0][1][4]).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    });

    it('refuses other types, even when they are named .pdf, before scanning or storing', async () => {
      const res = await upload(Buffer.from('MZ\x90\x00 an executable'), 'safe.pdf');
      expect(res.status).toBe(415);
      expect((await upload(ZIP_NOT_DOCX, 'x.docx')).status).toBe(415);
      expect(scanBytes).not.toHaveBeenCalled();
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('refuses an infected file and stores nothing', async () => {
      scanBytes.mockResolvedValueOnce({ status: 'INFECTED', details: 'EICAR' });
      const res = await upload(PDF);
      expect(res.status).toBe(422);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('stores nothing when the scanner is down', async () => {
      scanBytes.mockRejectedValueOnce(new ScannerUnavailableError('down'));
      expect((await upload(PDF)).status).toBe(503);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('needs a name and a valid id', async () => {
      expect((await upload(PDF, '')).status).toBe(400);
      expect((await upload(PDF, 'a.pdf', 'not-a-uuid')).status).toBe(400);
      expect(mockPool.query).not.toHaveBeenCalled();
    });
  });

  it('deletes a document and reports a missing one as 404', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [{}] });
    expect((await call('delete', `/api/v1/library/${DOC}`, 'OP_MANAGE_LIBRARY', admin, ['Administrator'])).status).toBe(200);
    mockPool.query.mockRejectedValueOnce(new Error('NOT_FOUND: Document does not exist'));
    expect((await call('delete', `/api/v1/library/${DOC}`, 'OP_MANAGE_LIBRARY', admin, ['Administrator'])).status).toBe(404);
  });

  it('sniffs types from the first bytes only', () => {
    expect(sniffLibraryFile(PDF)).toBe('application/pdf');
    expect(sniffLibraryFile(DOCX)).toContain('wordprocessingml');
    expect(sniffLibraryFile(ZIP_NOT_DOCX)).toBeNull();
    expect(sniffLibraryFile(Buffer.from('plain text'))).toBeNull();
  });
});
