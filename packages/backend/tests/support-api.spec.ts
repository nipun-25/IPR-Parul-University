import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { Pool } from 'pg';
import { InMemoryNonceStore, InMemoryQuarantineStorage } from '@ipr/shared';
import { createApp } from '../src/app.js';
import { signedHeaders, testEnv } from './helpers/bff.js';
import { renderEmailTemplate } from '../src/services/email-templates.js';

const admin = '66666666-6666-4666-8666-666666666666';
const student = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
const MSG = '11111111-1111-4111-8111-111111111111';

describe('Support APIs (migration 027)', () => {
  let mockPool: { query: ReturnType<typeof vi.fn> };
  let app: ReturnType<typeof createApp>;
  beforeEach(() => {
    mockPool = { query: vi.fn() };
    app = createApp(testEnv(), { dbPool: mockPool as unknown as Pool, nonceStore: new InMemoryNonceStore(3600), quarantineStorage: new InMemoryQuarantineStorage() });
  });
  const get = (path: string, scope: string, actorId: string, roles: string[]) =>
    request(app).get(path).set(signedHeaders({ method: 'GET', path, scope, actorId, roles }));
  const post = (path: string, scope: string, actorId: string, roles: string[], body: unknown) =>
    request(app).post(path).set(signedHeaders({ method: 'POST', path, scope, actorId, roles, body })).send(body as object);

  it('gives every signed-in role the FAQ, announcements and own messages', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [{ result: { faq: [{ id: 'f1' }], announcements: [], myMessages: [] } }] });
    const res = await get('/api/v1/support', 'OP_VIEW_SUPPORT', student, ['Student']);
    expect(res.status).toBe(200);
    expect(res.body.support.faq).toHaveLength(1);
    expect(String(mockPool.query.mock.calls[0][0])).toContain('get_support_content_v1');
  });

  it('sends a message with the topic, text and optional tracking number', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [{ id: MSG }] });
    const res = await post('/api/v1/support/messages', 'OP_SEND_SUPPORT_MESSAGE', student, ['Student'], { topic: 'Tracking & Status Update', message: '  Where is my case now?  ', trackingNumber: 'IPR-1' });
    expect(res.status).toBe(201);
    expect(res.body.id).toBe(MSG);
    expect(mockPool.query.mock.calls[0][1].slice(1)).toEqual(['Tracking & Status Update', 'Where is my case now?', 'IPR-1']);
  });

  it('passes no tracking number as null, and refuses a bad topic, short text or extra fields before the database', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [{ id: MSG }] });
    await post('/api/v1/support/messages', 'OP_SEND_SUPPORT_MESSAGE', student, ['Student'], { topic: 'Account & Password Support', message: 'I forgot my password again' });
    expect(mockPool.query.mock.calls[0][1][3]).toBeNull();
    mockPool.query.mockClear();
    expect((await post('/api/v1/support/messages', 'OP_SEND_SUPPORT_MESSAGE', student, ['Student'], { topic: 'Other', message: 'long enough message' })).status).toBe(400);
    expect((await post('/api/v1/support/messages', 'OP_SEND_SUPPORT_MESSAGE', student, ['Student'], { topic: 'Account & Password Support', message: 'short' })).status).toBe(400);
    expect((await post('/api/v1/support/messages', 'OP_SEND_SUPPORT_MESSAGE', student, ['Student'], { topic: 'Account & Password Support', message: 'long enough message', email: 'x@y.z' })).status).toBe(400);
    expect(mockPool.query).not.toHaveBeenCalled();
  });

  it('shows the validation reason when the database refuses, e.g. too many messages', async () => {
    mockPool.query.mockRejectedValueOnce(new Error('VALIDATION_FAILED: You have sent several messages in the last hour. Please wait before sending another'));
    const res = await post('/api/v1/support/messages', 'OP_SEND_SUPPORT_MESSAGE', student, ['Student'], { topic: 'Account & Password Support', message: 'long enough message' });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('last hour');
  });

  it('keeps the management routes to the Administrator', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [{ result: { messages: [], announcements: [], faq: [] } }] });
    expect((await get('/api/v1/support/admin', 'OP_MANAGE_SUPPORT', admin, ['Administrator'])).status).toBe(200);
    mockPool.query.mockClear();
    expect((await get('/api/v1/support/admin', 'OP_MANAGE_SUPPORT', student, ['Student'])).status).toBe(403);
    expect((await post(`/api/v1/support/messages/${MSG}/reply`, 'OP_MANAGE_SUPPORT', student, ['Student'], { reply: 'hi' })).status).toBe(403);
    expect((await post('/api/v1/support/announcements', 'OP_MANAGE_SUPPORT', student, ['Student'], { title: 'T', body: 'B' })).status).toBe(403);
    expect((await post('/api/v1/support/faq', 'OP_MANAGE_SUPPORT', student, ['Student'], { category: 'C', question: 'Q', answer: 'A' })).status).toBe(403);
    expect(mockPool.query).not.toHaveBeenCalled();
  });

  it('replies to a message and rejects a bad id or empty reply', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [{}] });
    expect((await post(`/api/v1/support/messages/${MSG}/reply`, 'OP_MANAGE_SUPPORT', admin, ['Administrator'], { reply: 'It is in Drafting.' })).status).toBe(200);
    expect(mockPool.query.mock.calls[0][1].slice(1)).toEqual([MSG, 'It is in Drafting.']);
    mockPool.query.mockClear();
    expect((await post('/api/v1/support/messages/not-a-uuid/reply', 'OP_MANAGE_SUPPORT', admin, ['Administrator'], { reply: 'x' })).status).toBe(400);
    expect((await post(`/api/v1/support/messages/${MSG}/reply`, 'OP_MANAGE_SUPPORT', admin, ['Administrator'], { reply: '   ' })).status).toBe(400);
    expect(mockPool.query).not.toHaveBeenCalled();
  });

  it('saves announcements: create 201, update 200, only the four roles as audience, a real date for expiry', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [{ id: MSG }] });
    const created = await post('/api/v1/support/announcements', 'OP_MANAGE_SUPPORT', admin, ['Administrator'], { title: 'Maintenance', body: 'Tonight', audience: ['Student', 'Faculty'], expiresAt: '2030-01-01T00:00:00Z' });
    expect(created.status).toBe(201);
    expect(mockPool.query.mock.calls[0][1].slice(1)).toEqual([null, 'Maintenance', 'Tonight', ['Student', 'Faculty'], '2030-01-01T00:00:00Z', true]);
    mockPool.query.mockResolvedValueOnce({ rows: [{ id: MSG }] });
    expect((await post('/api/v1/support/announcements', 'OP_MANAGE_SUPPORT', admin, ['Administrator'], { id: MSG, title: 'Maintenance', body: 'Done', isActive: false })).status).toBe(200);
    mockPool.query.mockClear();
    expect((await post('/api/v1/support/announcements', 'OP_MANAGE_SUPPORT', admin, ['Administrator'], { title: 'T', body: 'B', audience: ['Reviewer'] })).status).toBe(400);
    expect((await post('/api/v1/support/announcements', 'OP_MANAGE_SUPPORT', admin, ['Administrator'], { title: 'T', body: 'B', expiresAt: 'next week' })).status).toBe(400);
    expect(mockPool.query).not.toHaveBeenCalled();
  });

  it('saves FAQ entries and refuses blank fields', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [{ id: MSG }] });
    const res = await post('/api/v1/support/faq', 'OP_MANAGE_SUPPORT', admin, ['Administrator'], { category: 'Fees', question: 'Is there a fee?', answer: 'Ask the IPR Cell.', sortOrder: 3 });
    expect(res.status).toBe(201);
    expect(mockPool.query.mock.calls[0][1].slice(1)).toEqual([null, 'Fees', 'Is there a fee?', 'Ask the IPR Cell.', 3, true]);
    mockPool.query.mockClear();
    expect((await post('/api/v1/support/faq', 'OP_MANAGE_SUPPORT', admin, ['Administrator'], { category: '', question: 'Q', answer: 'A' })).status).toBe(400);
    expect(mockPool.query).not.toHaveBeenCalled();
  });

  it('maps a missing record to 404', async () => {
    mockPool.query.mockRejectedValueOnce(new Error('NOT_FOUND: Message does not exist'));
    expect((await post(`/api/v1/support/messages/${MSG}/reply`, 'OP_MANAGE_SUPPORT', admin, ['Administrator'], { reply: 'x' })).status).toBe(404);
  });

  it('renders the confirmation e-mail without inventing a promise about timing', () => {
    const mail = renderEmailTemplate('SUPPORT_MESSAGE_RECEIVED', { name: 'Asha Shah', topic: 'Tracking & Status Update', trackingNumber: 'IPR-1' }, 'https://portal.test');
    expect(mail.subject).toBe('We received your message: Tracking & Status Update');
    expect(mail.text).toContain('Dear Asha Shah,');
    expect(mail.text).toContain('Tracking number: IPR-1');
    expect(mail.text).toContain('https://portal.test/login');
    expect(mail.text).not.toMatch(/within \d+|hours|days/i);
  });
});
