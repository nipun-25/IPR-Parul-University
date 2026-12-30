import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { Pool } from 'pg';
import {
  InMemoryNonceStore, InMemoryQuarantineStorage, computeSha256, buildCanonicalAssertionString, signCanonicalAssertion
} from '@ipr/shared';
import { createApp } from '../src/app.js';
import { ScannerUnavailableError } from '../src/services/antivirus/antivirus-engine.js';
import { signedHeaders, testEnv, TEST_SECRET_HEX } from './helpers/bff.js';

const admin = '66666666-6666-4666-8666-666666666666';
const legal = '55555555-5555-4555-8555-555555555555';
const student = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
const patentId = 'b1111111-1111-4111-8111-111111111111';
const instituteId = 'c1111111-1111-4111-8111-111111111111';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake-png-body')]);

describe('Forms foundation APIs (migration 022): institutes, agent profile, filing details', () => {
  let mockPool: { query: ReturnType<typeof vi.fn> };
  let scanBytes: ReturnType<typeof vi.fn>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    mockPool = { query: vi.fn() };
    scanBytes = vi.fn().mockResolvedValue({ status: 'CLEAN', details: 'ok' });
    app = createApp(testEnv(), {
      dbPool: mockPool as unknown as Pool,
      nonceStore: new InMemoryNonceStore(3600),
      quarantineStorage: new InMemoryQuarantineStorage(),
      scannerService: { scanBytes } as never
    });
  });

  const call = (method: 'get' | 'post' | 'put' | 'delete', path: string, scope: string, actorId: string, roles: string[], body?: unknown, query = '') =>
    request(app)[method](path + (query ? `?${query}` : ''))
      .set(signedHeaders({ method: method.toUpperCase(), path, scope, actorId, roles, body, query }))
      .send(body as object | undefined);

  const rawPost = (path: string, scope: string, content: Buffer, actorId = admin, roles = ['Administrator']) => {
    const headers = signedHeaders({ method: 'POST', path, scope, actorId, roles });
    headers['X-BFF-Body-Hash'] = computeSha256(content);
    headers['X-BFF-Signature'] = signCanonicalAssertion(buildCanonicalAssertionString({
      method: 'POST', canonicalPath: path, queryParams: '', operationScope: scope as never, actorId, roles: roles as never,
      timestamp: headers['X-BFF-Timestamp'], nonce: headers['X-BFF-Nonce'], bodyHash: headers['X-BFF-Body-Hash']
    }), TEST_SECRET_HEX);
    headers['Content-Type'] = 'image/png';
    return request(app).post(path).set(headers).send(content);
  };

  describe('institutes', () => {
    it('lists the active institutes for any signed-in role', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ id: instituteId, name: 'Test Institute (TI)', isActive: true }, { id: 'c2222222-2222-4222-8222-222222222222', name: 'Inactive', isActive: false }] });
      const res = await call('get', '/api/v1/institutes', 'OP_VIEW_INSTITUTES', student, ['Student']);
      expect(res.status).toBe(200);
      expect(res.body.institutes).toEqual([{ id: instituteId, name: 'Test Institute (TI)', isActive: true }]);
      const [sql] = mockPool.query.mock.calls[0];
      expect(String(sql)).toContain('list_institutes_ordered_v1');
    });

    it('passes includeInactive through for the Administrator', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ id: instituteId, name: 'Active', isActive: true }, { id: 'c2222222-2222-4222-8222-222222222222', name: 'Inactive', isActive: false }] });
      const res = await call('get', '/api/v1/institutes', 'OP_VIEW_INSTITUTES', admin, ['Administrator'], undefined, 'includeInactive=true');
      expect(res.status).toBe(200);
      expect(res.body.institutes).toHaveLength(2);
    });

    it('creates an institute', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ result: { id: instituteId, name: 'New Institute' } }] });
      const body = { name: 'New Institute', addressLine: 'Test Road', city: 'Vadodara', state: 'Gujarat', pincode: '391760', isActive: true };
      const res = await call('post', '/api/v1/institutes', 'OP_MANAGE_INSTITUTES', admin, ['Administrator'], body);
      expect(res.status).toBe(201);
      expect(mockPool.query.mock.calls[0][1].slice(1)).toEqual([null, 'New Institute', 'Test Road', 'Vadodara', 'Gujarat', '391760', true]);
    });

    it('updates an institute when an id is given', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ result: { id: instituteId } }] });
      const res = await call('post', '/api/v1/institutes', 'OP_MANAGE_INSTITUTES', admin, ['Administrator'], { id: instituteId, name: 'Renamed', isActive: false });
      expect(res.status).toBe(200);
      expect(mockPool.query.mock.calls[0][1][1]).toBe(instituteId);
      expect(mockPool.query.mock.calls[0][1][7]).toBe(false);
    });

    it('rejects a bad pincode or a blank name before the database', async () => {
      const bad = await call('post', '/api/v1/institutes', 'OP_MANAGE_INSTITUTES', admin, ['Administrator'], { name: 'X', pincode: '12' });
      const blank = await call('post', '/api/v1/institutes', 'OP_MANAGE_INSTITUTES', admin, ['Administrator'], { name: '   ' });
      expect(bad.status).toBe(400);
      expect(blank.status).toBe(400);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('reports a duplicate name with the reason', async () => {
      mockPool.query.mockRejectedValueOnce(new Error('VALIDATION_FAILED: An institute with this name already exists'));
      const res = await call('post', '/api/v1/institutes', 'OP_MANAGE_INSTITUTES', admin, ['Administrator'], { name: 'Dup' });
      expect(res.status).toBe(400);
      expect(res.body.detail).toBe('An institute with this name already exists');
    });

    it('refuses a non-administrator at the scope check', async () => {
      const res = await call('post', '/api/v1/institutes', 'OP_MANAGE_INSTITUTES', student, ['Student'], { name: 'X' });
      expect(res.status).toBe(403);
      expect(mockPool.query).not.toHaveBeenCalled();
    });
  });

  describe('agent profile', () => {
    it('reads the profile for Legal', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ result: { fullName: null, hasSignature: false } }] });
      const res = await call('get', '/api/v1/agent-profile', 'OP_VIEW_AGENT_PROFILE', legal, ['Legal']);
      expect(res.status).toBe(200);
      expect(res.body.profile.hasSignature).toBe(false);
    });

    it('does not let a Student read it', async () => {
      const res = await call('get', '/api/v1/agent-profile', 'OP_VIEW_AGENT_PROFILE', student, ['Student']);
      expect(res.status).toBe(403);
    });

    it('saves the details', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });
      const body = { fullName: 'Test Agent', registrationNumber: 'IN/PA-0000', mobile: '9876543210', email: 'agent@example.org', addressForService: 'Test address' };
      const res = await call('put', '/api/v1/agent-profile', 'OP_MANAGE_AGENT_PROFILE', admin, ['Administrator'], body);
      expect(res.status).toBe(200);
      expect(mockPool.query.mock.calls[0][1].slice(1)).toEqual(['Test Agent', 'IN/PA-0000', '9876543210', 'agent@example.org', 'Test address']);
    });

    it('rejects an invalid email or mobile before the database', async () => {
      const email = await call('put', '/api/v1/agent-profile', 'OP_MANAGE_AGENT_PROFILE', admin, ['Administrator'], { email: 'nope' });
      const mobile = await call('put', '/api/v1/agent-profile', 'OP_MANAGE_AGENT_PROFILE', admin, ['Administrator'], { mobile: 'abc' });
      expect(email.status).toBe(400);
      expect(mobile.status).toBe(400);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('stores a scanned PNG signature with the type taken from its bytes', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });
      const res = await rawPost('/api/v1/agent-profile/signature', 'OP_MANAGE_AGENT_PROFILE', PNG);
      expect(res.status).toBe(200);
      expect(scanBytes).toHaveBeenCalledTimes(1);
      const [sql, params] = mockPool.query.mock.calls[0];
      expect(String(sql)).toContain('set_agent_signature_v1');
      expect(Buffer.isBuffer(params[1])).toBe(true);
      expect(params[2]).toBe('image/png');
    });

    it('rejects a file that is not a PNG or JPEG without scanning or storing it', async () => {
      const res = await rawPost('/api/v1/agent-profile/signature', 'OP_MANAGE_AGENT_PROFILE', Buffer.from('%PDF-1.4 not an image'));
      expect(res.status).toBe(415);
      expect(scanBytes).not.toHaveBeenCalled();
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('rejects an image over 512 KB', async () => {
      const big = Buffer.concat([PNG, Buffer.alloc(524288)]);
      const res = await rawPost('/api/v1/agent-profile/signature', 'OP_MANAGE_AGENT_PROFILE', big);
      expect(res.status).toBe(413);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('never stores an infected image', async () => {
      scanBytes.mockResolvedValueOnce({ status: 'INFECTED', details: 'Eicar' });
      const res = await rawPost('/api/v1/agent-profile/signature', 'OP_MANAGE_AGENT_PROFILE', PNG);
      expect(res.status).toBe(422);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('asks the user to retry when the scanner is down, and stores nothing', async () => {
      scanBytes.mockRejectedValueOnce(new ScannerUnavailableError('down'));
      const res = await rawPost('/api/v1/agent-profile/signature', 'OP_MANAGE_AGENT_PROFILE', PNG);
      expect(res.status).toBe(503);
      expect(res.body.code).toBe('SCANNER_UNAVAILABLE');
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('refuses to store an image when no scanner is configured', async () => {
      const noScanner = createApp(testEnv(), { dbPool: mockPool as unknown as Pool, nonceStore: new InMemoryNonceStore(3600), quarantineStorage: new InMemoryQuarantineStorage() });
      const path = '/api/v1/agent-profile/signature';
      const headers = signedHeaders({ method: 'POST', path, scope: 'OP_MANAGE_AGENT_PROFILE', actorId: admin, roles: ['Administrator'] });
      headers['X-BFF-Body-Hash'] = computeSha256(PNG);
      headers['X-BFF-Signature'] = signCanonicalAssertion(buildCanonicalAssertionString({
        method: 'POST', canonicalPath: path, queryParams: '', operationScope: 'OP_MANAGE_AGENT_PROFILE' as never, actorId: admin, roles: ['Administrator'] as never,
        timestamp: headers['X-BFF-Timestamp'], nonce: headers['X-BFF-Nonce'], bodyHash: headers['X-BFF-Body-Hash']
      }), TEST_SECRET_HEX);
      headers['Content-Type'] = 'image/png';
      const res = await request(noScanner).post(path).set(headers).send(PNG);
      expect(res.status).toBe(503);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('removes the signature', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });
      const res = await call('delete', '/api/v1/agent-profile/signature', 'OP_MANAGE_AGENT_PROFILE', admin, ['Administrator']);
      expect(res.status).toBe(200);
      expect(String(mockPool.query.mock.calls[0][0])).toContain('NULL::bytea');
    });

    it('returns the signature as base64 for Legal', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ out_image: PNG, out_mime: 'image/png' }] });
      const res = await call('get', '/api/v1/agent-profile/signature', 'OP_VIEW_AGENT_PROFILE', legal, ['Legal']);
      expect(res.status).toBe(200);
      expect(res.body.signature).toEqual({ mimeType: 'image/png', dataBase64: PNG.toString('base64') });
    });

    it('returns null when there is no signature', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ out_image: null, out_mime: null }] });
      const res = await call('get', '/api/v1/agent-profile/signature', 'OP_VIEW_AGENT_PROFILE', legal, ['Legal']);
      expect(res.body.signature).toBeNull();
    });
  });

  describe('POST /patents/:id/filing-details', () => {
    const path = `/api/v1/patents/${patentId}/filing-details`;

    it('records the application number and filing date', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });
      const res = await call('post', path, 'OP_SET_FILING_DETAILS', legal, ['Legal'], { applicationNumber: '202600000001', filingDate: '2026-11-30' });
      expect(res.status).toBe(200);
      expect(mockPool.query.mock.calls[0][1].slice(1)).toEqual([patentId, '202600000001', '2026-11-30']);
    });

    it('clears them when sent empty', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });
      await call('post', path, 'OP_SET_FILING_DETAILS', legal, ['Legal'], { applicationNumber: '', filingDate: '' });
      expect(mockPool.query.mock.calls[0][1].slice(1)).toEqual([patentId, '', null]);
    });

    it('rejects a badly formatted date before the database', async () => {
      const res = await call('post', path, 'OP_SET_FILING_DETAILS', legal, ['Legal'], { filingDate: '30/11/2026' });
      expect(res.status).toBe(400);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('maps a refusal from the database to 403', async () => {
      mockPool.query.mockRejectedValueOnce(Object.assign(new Error('FORBIDDEN: Not permitted to record filing details for this case'), { code: '42501' }));
      const res = await call('post', path, 'OP_SET_FILING_DETAILS', legal, ['Legal'], { applicationNumber: 'X' });
      expect(res.status).toBe(403);
    });

    it('is closed to inventors at the scope check', async () => {
      const res = await call('post', path, 'OP_SET_FILING_DETAILS', student, ['Student'], { applicationNumber: 'X' });
      expect(res.status).toBe(403);
      expect(mockPool.query).not.toHaveBeenCalled();
    });
  });
});
