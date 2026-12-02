import crypto from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import type { Pool } from 'pg';
import { InMemoryNonceStore, InMemoryQuarantineStorage, computeSha256, signCanonicalAssertion, buildCanonicalAssertionString } from '@ipr/shared';
import { createApp } from '../src/app.js';
import { AntivirusScannerService } from '../src/services/scanner.service.js';
import { ScannerUnavailableError, type AntivirusEngine } from '../src/services/antivirus/antivirus-engine.js';
import { TEST_SECRET_HEX, testEnv } from './helpers/bff.js';

const inventor = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
const attachmentId = 'c1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d';
const content = Buffer.from('%PDF-1.4 content waiting for a scanner');
const sha = crypto.createHash('sha256').update(content).digest('hex');

function uploadHeaders() {
  const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const nonce = 'u_' + Math.random().toString(36).slice(2) + Date.now();
  const bodyHash = computeSha256(content);
  const canonical = buildCanonicalAssertionString({
    method: 'POST', canonicalPath: `/api/v1/attachments/${attachmentId}/upload`, queryParams: '', operationScope: 'OP_UPLOAD_ATTACHMENT',
    actorId: inventor, roles: ['Student'], timestamp, nonce, bodyHash
  });
  return {
    'X-BFF-Signature': signCanonicalAssertion(canonical, TEST_SECRET_HEX), 'X-BFF-Actor-ID': inventor, 'X-BFF-Roles': 'Student',
    'X-BFF-Timestamp': timestamp, 'X-BFF-Nonce': nonce, 'X-BFF-Operation-Scope': 'OP_UPLOAD_ATTACHMENT', 'X-BFF-Body-Hash': bodyHash, 'content-type': 'application/pdf'
  };
}

describe('Upload while the antivirus scanner is unavailable (fail closed)', () => {
  let mockPool: { query: ReturnType<typeof vi.fn> };
  let scannerPool: { query: ReturnType<typeof vi.fn> };
  let storage: InMemoryQuarantineStorage;

  const uploadContext = () => ({ rows: [{
    out_attachment_id: attachmentId, out_disclosure_id: 'd1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d', out_file_name: 'spec.pdf',
    out_file_size_bytes: String(content.length), out_mime_type: 'application/pdf', out_sha256_hash: sha, out_storage_path: 'disclosures/x/key', out_token_id: 'tok'
  }] });

  const appWith = (engine: AntivirusEngine) => {
    mockPool = { query: vi.fn().mockResolvedValue(uploadContext()) };
    scannerPool = { query: vi.fn().mockResolvedValue({ rows: [] }) };
    storage = new InMemoryQuarantineStorage();
    return createApp(testEnv(), {
      dbPool: mockPool as unknown as Pool,
      scannerPool: scannerPool as unknown as Pool,
      quarantineStorage: storage,
      scannerService: new AntivirusScannerService(scannerPool as unknown as Pool, storage, engine),
      nonceStore: new InMemoryNonceStore(3600)
    });
  };

  const down: AntivirusEngine = {
    name: 'down', isRealScanner: true,
    scan: async () => { throw new ScannerUnavailableError('ClamAV is not reachable'); },
    ping: async () => { throw new ScannerUnavailableError('down'); }
  };

  it('answers 503 and records nothing: the file is neither clean nor failed, and the upload can be retried', async () => {
    const app = appWith(down);
    const res = await request(app).post(`/api/v1/attachments/${attachmentId}/upload`).set(uploadHeaders()).send(content);

    expect(res.status).toBe(503);
    expect(res.body.code).toBe('SCANNER_UNAVAILABLE');
    expect(scannerPool.query).not.toHaveBeenCalled(); // no scan result was recorded, the scan token is untouched
    expect(await storage.getQuarantineObject(attachmentId)).toBeNull(); // quarantined copy removed so a retry is possible
  });

  it('a retry succeeds once the scanner is back, and the file is promoted only then', async () => {
    let healthy = false;
    const flaky: AntivirusEngine = {
      name: 'flaky', isRealScanner: true,
      scan: async () => { if (!healthy) throw new ScannerUnavailableError('down'); return { status: 'CLEAN', details: 'ok' }; },
      ping: async () => undefined
    };
    const app = appWith(flaky);
    expect((await request(app).post(`/api/v1/attachments/${attachmentId}/upload`).set(uploadHeaders()).send(content)).status).toBe(503);
    healthy = true;
    const retry = await request(app).post(`/api/v1/attachments/${attachmentId}/upload`).set(uploadHeaders()).send(content);
    expect(retry.status).toBe(200);
    expect(retry.body.scanStatus).toBe('CLEAN');
    expect(scannerPool.query).toHaveBeenCalledTimes(1);
    expect((await storage.getApprovedObject(attachmentId))?.content.equals(content)).toBe(true);
  });

  it('records an infected verdict and never promotes the file', async () => {
    const infected: AntivirusEngine = { name: 'av', isRealScanner: true, scan: async () => ({ status: 'INFECTED', details: 'ClamAV: Test.Signature detected' }), ping: async () => undefined };
    const app = appWith(infected);
    const res = await request(app).post(`/api/v1/attachments/${attachmentId}/upload`).set(uploadHeaders()).send(content);
    expect(res.status).toBe(200);
    expect(res.body.scanStatus).toBe('INFECTED');
    expect(scannerPool.query.mock.calls[0][1].slice(4)).toEqual(['INFECTED', 'ClamAV: Test.Signature detected']);
    expect(await storage.getApprovedObject(attachmentId)).toBeNull();
  });

  it('the registration handler ignores any client-supplied storage path and chooses its own key', async () => {
    const app = appWith(down);
    const path = '/api/v1/attachments';
    const body = { disclosureId: 'd1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d', fileName: 'spec.pdf', fileSizeBytes: content.length, mimeType: 'application/pdf', sha256Hash: sha, storagePath: '../../etc/passwd' };
    mockPool.query.mockReset();
    mockPool.query.mockResolvedValueOnce({ rows: [{ out_attachment_id: attachmentId, out_token_id: 't', out_token_expires_at: new Date().toISOString() }] });
    const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const nonce = 'r_' + Math.random().toString(36).slice(2);
    const raw = JSON.stringify(body);
    const bodyHash = computeSha256(Buffer.from(raw));
    const canonical = buildCanonicalAssertionString({ method: 'POST', canonicalPath: path, queryParams: '', operationScope: 'OP_UPLOAD_ATTACHMENT', actorId: inventor, roles: ['Student'], timestamp, nonce, bodyHash });
    const res = await request(app).post(path).set({
      'X-BFF-Signature': signCanonicalAssertion(canonical, TEST_SECRET_HEX), 'X-BFF-Actor-ID': inventor, 'X-BFF-Roles': 'Student', 'X-BFF-Timestamp': timestamp,
      'X-BFF-Nonce': nonce, 'X-BFF-Operation-Scope': 'OP_UPLOAD_ATTACHMENT', 'X-BFF-Body-Hash': bodyHash, 'Content-Type': 'application/json'
    }).send(raw);

    expect(res.status).toBe(201);
    const storagePath = mockPool.query.mock.calls[0][1][6] as string;
    expect(storagePath).toMatch(/^disclosures\/d1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d\/[0-9a-f-]{36}$/);
    expect(storagePath).not.toContain('..');
  });
});
