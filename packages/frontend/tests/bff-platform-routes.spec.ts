// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { generateCsrfToken } from '@ipr/shared';
import { BffForwarder } from '../src/server/bff-client/bff-forwarder';
import { MockTestSessionProvider } from '../src/server/session/mock-session-provider';

const secretHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const csrfSecret = 'test_csrf_secret_for_frontend_unit_tests_123456';
const session = {
  actorId: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
  roles: ['Student' as const],
  sessionId: 'sess_platform_routes',
  expiresAt: new Date(Date.now() + 3600 * 1000)
};
const NID = '99999999-9999-4999-8999-999999999999';

describe('BFF platform routes (migration 019)', () => {
  let provider: MockTestSessionProvider;
  let forwarder: BffForwarder;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    provider = new MockTestSessionProvider(session);
    forwarder = new BffForwarder({ backendOrigin: 'http://localhost:4000', sharedSecretHex: secretHex, csrfSecret, sessionProvider: provider });
    fetchMock = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ success: true }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.restoreAllMocks());

  const csrf = () => generateCsrfToken(session.sessionId, csrfSecret);
  const scopeOf = () => fetchMock.mock.calls[0][1].headers['X-BFF-Operation-Scope'];
  const urlOf = () => fetchMock.mock.calls[0][0] as string;

  it('forwards notification reads with the view scope and keeps the query string', async () => {
    const res = await forwarder.forwardRequest(new Request('http://localhost:3000/api/bff/notifications?limit=5&unreadOnly=true'), '/notifications');
    expect(res.status).toBe(200);
    expect(urlOf()).toBe('http://localhost:4000/api/v1/notifications?limit=5&unreadOnly=true');
    expect(scopeOf()).toBe('OP_VIEW_NOTIFICATIONS');
  });

  it('forwards mark-read, mark-all-read and delete with the manage scope and requires CSRF for each', async () => {
    const cases: Array<[string, string, string]> = [
      ['POST', `/notifications/${NID}/read`, `http://localhost:4000/api/v1/notifications/${NID}/read`],
      ['POST', '/notifications/read-all', 'http://localhost:4000/api/v1/notifications/read-all'],
      ['DELETE', `/notifications/${NID}`, `http://localhost:4000/api/v1/notifications/${NID}`]
    ];
    for (const [method, path, expected] of cases) {
      fetchMock.mockClear();
      const without = await forwarder.forwardRequest(new Request(`http://localhost:3000/api/bff${path}`, { method, body: method === 'DELETE' ? undefined : '{}' }), path);
      expect(without.status).toBe(403);
      expect(fetchMock).not.toHaveBeenCalled();

      const ok = await forwarder.forwardRequest(new Request(`http://localhost:3000/api/bff${path}`, { method, headers: { 'X-CSRF-Token': csrf(), 'Content-Type': 'application/json' }, body: method === 'DELETE' ? undefined : '{}' }), path);
      expect(ok.status).toBe(200);
      expect(urlOf()).toBe(expected);
      expect(scopeOf()).toBe('OP_MANAGE_NOTIFICATIONS');
    }
  });

  it('passes a file download through untouched, including its safety headers', async () => {
    const bytes = new Uint8Array([37, 80, 68, 70, 0, 255, 1, 2]);
    fetchMock.mockResolvedValueOnce(new Response(bytes, { status: 200, headers: {
      'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="spec.pdf"', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store'
    } }));
    const res = await forwarder.forwardRequest(new Request(`http://localhost:3000/api/bff/attachments/${NID}/download`), `/attachments/${NID}/download`);
    expect(scopeOf()).toBe('OP_DOWNLOAD_ATTACHMENT');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="spec.pdf"');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
  });

  it('forwards the audit log read with its own scope', async () => {
    provider.setMockSession({ ...session, roles: ['Administrator' as const] });
    await forwarder.forwardRequest(new Request('http://localhost:3000/api/bff/audit-log?action=PATENT_STAGE_CHANGED'), '/audit-log');
    expect(scopeOf()).toBe('OP_VIEW_AUDIT_LOG');
    expect(urlOf()).toBe('http://localhost:4000/api/v1/audit-log?action=PATENT_STAGE_CHANGED');
  });

  it('rejects unlisted methods on the new routes', async () => {
    for (const [method, path] of [['POST', '/notifications'], ['PUT', `/notifications/${NID}`], ['POST', `/attachments/${NID}/download`], ['POST', '/audit-log'], ['DELETE', '/audit-log']] as const) {
      fetchMock.mockClear();
      const res = await forwarder.forwardRequest(new Request(`http://localhost:3000/api/bff${path}`, { method, headers: { 'X-CSRF-Token': csrf() }, body: method === 'DELETE' ? undefined : '{}' }), path);
      expect(res.status).toBe(404);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });

  it('streams server-sent events without buffering and without sending a body', async () => {
    const encoder = new TextEncoder();
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const upstream = new ReadableStream<Uint8Array>({ start(c) { controller = c; c.enqueue(encoder.encode('event: ready\ndata: {}\n\n')); } });
    fetchMock.mockResolvedValueOnce(new Response(upstream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));

    const abort = new AbortController();
    const res = await forwarder.forwardRequest(new Request('http://localhost:3000/api/bff/notifications/stream', { signal: abort.signal }), '/notifications/stream');

    expect(scopeOf()).toBe('OP_VIEW_NOTIFICATIONS');
    expect(urlOf()).toBe('http://localhost:4000/api/v1/notifications/stream');
    expect(fetchMock.mock.calls[0][1].body).toBeUndefined();
    // The backend connection is tied to the browser connection: leaving the page closes the stream upstream.
    const upstreamSignal = fetchMock.mock.calls[0][1].signal as AbortSignal;
    expect(upstreamSignal.aborted).toBe(false);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(res.headers.get('cache-control')).toContain('no-cache');

    // The response is returned while the stream is still open: the first event is readable now.
    const reader = res.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('event: ready');
    controller.enqueue(encoder.encode('event: notification\ndata: {"id":"x"}\n\n'));
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('event: notification');
    abort.abort();
    expect(upstreamSignal.aborted).toBe(true);
    controller.close();
  });

  it('returns the backend error instead of a stream when the stream is refused', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ code: 'BFF_SCOPE_AUTHORIZATION_DENIED' }), { status: 403, headers: { 'Content-Type': 'application/json' } }));
    const res = await forwarder.forwardRequest(new Request('http://localhost:3000/api/bff/notifications/stream'), '/notifications/stream');
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('BFF_SCOPE_AUTHORIZATION_DENIED');
  });

  it('requires a session for the stream', async () => {
    provider.setMockSession(null);
    const res = await forwarder.forwardRequest(new Request('http://localhost:3000/api/bff/notifications/stream'), '/notifications/stream');
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
