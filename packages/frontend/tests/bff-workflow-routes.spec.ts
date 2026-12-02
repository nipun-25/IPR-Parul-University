// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { generateCsrfToken, OPERATION_SCOPE_REGISTRY } from '@ipr/shared';
import { BffForwarder } from '../src/server/bff-client/bff-forwarder';
import { MockTestSessionProvider } from '../src/server/session/mock-session-provider';

const secretHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const csrfSecret = 'test_csrf_secret_for_frontend_unit_tests_123456';
const session = {
  actorId: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
  roles: ['Legal' as const],
  sessionId: 'sess_workflow_routes',
  expiresAt: new Date(Date.now() + 3600 * 1000)
};
const ID = '99999999-9999-4999-8999-999999999999';

describe('BFF workflow routes (migration 020)', () => {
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
  const call = (method: string, path: string, withCsrf = true, body: string | undefined = method === 'GET' ? undefined : '{}') =>
    forwarder.forwardRequest(new Request(`http://localhost:3000/api/bff${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(withCsrf ? { 'X-CSRF-Token': csrf() } : {}) },
      body
    }), path);

  const routes: Array<[string, string, string, string]> = [
    ['POST', `/patents/${ID}/cell-review`, `/api/v1/patents/${ID}/cell-review`, 'OP_DECIDE_CELL_REVIEW'],
    ['POST', `/patents/${ID}/hearing`, `/api/v1/patents/${ID}/hearing`, 'OP_SET_PATENT_HEARING'],
    ['GET', `/patents/${ID}/workflow`, `/api/v1/patents/${ID}/workflow`, 'OP_VIEW_PATENT_WORKFLOW'],
    ['GET', '/revisions/mine', '/api/v1/revisions/mine', 'OP_VIEW_PATENT_WORKFLOW'],
    ['GET', `/disclosures/${ID}/chat`, `/api/v1/disclosures/${ID}/chat`, 'OP_VIEW_PATENT_WORKFLOW'],
    ['POST', `/disclosures/${ID}/chat`, `/api/v1/disclosures/${ID}/chat`, 'OP_PATENT_CHAT'],
    ['POST', `/disclosures/${ID}/chat/attachments`, `/api/v1/disclosures/${ID}/chat/attachments`, 'OP_PATENT_CHAT'],
    ['GET', '/case-overview', '/api/v1/case-overview', 'OP_VIEW_DISCLOSURE'],
    ['POST', '/disclosures/bulk-legal-assignment', '/api/v1/disclosures/bulk-legal-assignment', 'OP_ASSIGN_LEGAL_OFFICER'],
    // Phase 8a (migration 022)
    ['GET', '/institutes', '/api/v1/institutes', 'OP_VIEW_INSTITUTES'],
    ['POST', '/institutes', '/api/v1/institutes', 'OP_MANAGE_INSTITUTES'],
    ['GET', '/agent-profile', '/api/v1/agent-profile', 'OP_VIEW_AGENT_PROFILE'],
    ['PUT', '/agent-profile', '/api/v1/agent-profile', 'OP_MANAGE_AGENT_PROFILE'],
    ['GET', '/agent-profile/signature', '/api/v1/agent-profile/signature', 'OP_VIEW_AGENT_PROFILE'],
    ['POST', '/agent-profile/signature', '/api/v1/agent-profile/signature', 'OP_MANAGE_AGENT_PROFILE'],
    ['DELETE', '/agent-profile/signature', '/api/v1/agent-profile/signature', 'OP_MANAGE_AGENT_PROFILE'],
    ['POST', `/patents/${ID}/filing-details`, `/api/v1/patents/${ID}/filing-details`, 'OP_SET_FILING_DETAILS'],
    // Phase 8b (migration 023)
    ['GET', `/patents/${ID}/forms`, `/api/v1/patents/${ID}/forms`, 'OP_GENERATE_FORMS'],
    ['GET', `/patents/${ID}/forms/18/download`, `/api/v1/patents/${ID}/forms/18/download`, 'OP_GENERATE_FORMS'],
    // Phase 8c and 9a (migrations 024, 025)
    ['GET', `/disclosures/${ID}/dossier/pdf`, `/api/v1/disclosures/${ID}/dossier/pdf`, 'OP_DOWNLOAD_DOSSIER'],
    ['GET', `/disclosures/${ID}/dossier/docx`, `/api/v1/disclosures/${ID}/dossier/docx`, 'OP_DOWNLOAD_DOSSIER'],
    ['GET', '/leaderboard', '/api/v1/leaderboard', 'OP_VIEW_LEADERBOARD'],
    ['GET', '/analytics', '/api/v1/analytics', 'OP_VIEW_ANALYTICS'],
    ['GET', '/calendar', '/api/v1/calendar', 'OP_VIEW_CALENDAR'],
    // Phase 10b (migration 027)
    ['GET', '/support', '/api/v1/support', 'OP_VIEW_SUPPORT'],
    ['GET', '/support/admin', '/api/v1/support/admin', 'OP_MANAGE_SUPPORT'],
    ['POST', '/support/messages', '/api/v1/support/messages', 'OP_SEND_SUPPORT_MESSAGE'],
    ['POST', `/support/messages/${ID}/reply`, `/api/v1/support/messages/${ID}/reply`, 'OP_MANAGE_SUPPORT'],
    ['POST', '/support/announcements', '/api/v1/support/announcements', 'OP_MANAGE_SUPPORT'],
    ['POST', '/support/faq', '/api/v1/support/faq', 'OP_MANAGE_SUPPORT'],
    // Phase 10b-2 (migration 028)
    ['GET', '/library', '/api/v1/library', 'OP_VIEW_LIBRARY'],
    ['POST', '/library', '/api/v1/library', 'OP_MANAGE_LIBRARY'],
    ['GET', `/library/${ID}`, `/api/v1/library/${ID}`, 'OP_VIEW_LIBRARY'],
    ['DELETE', `/library/${ID}`, `/api/v1/library/${ID}`, 'OP_MANAGE_LIBRARY'],
    ['GET', `/library/${ID}/file`, `/api/v1/library/${ID}/file`, 'OP_VIEW_LIBRARY'],
    ['POST', `/library/${ID}/file`, `/api/v1/library/${ID}/file`, 'OP_MANAGE_LIBRARY'],
    // Delete a draft / withdraw a pending disclosure (migration 030)
    ['DELETE', `/drafts/${ID}`, `/api/v1/drafts/${ID}`, 'OP_DELETE_DRAFT'],
    ['POST', `/disclosures/${ID}/withdraw`, `/api/v1/disclosures/${ID}/withdraw`, 'OP_WITHDRAW_DISCLOSURE']
  ];

  it.each(routes)('forwards %s %s with its own scope', async (method, path, backendPath, scope) => {
    const res = await call(method, path);
    expect(res.status).toBe(200);
    expect(urlOf()).toBe(`http://localhost:4000${backendPath}`);
    expect(scopeOf()).toBe(scope);
  });

  it.each(routes.filter((r) => r[0] !== 'GET'))('requires CSRF for %s %s', async (method, path) => {
    const res = await call(method, path, false);
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('registers decisions for Legal and Administrator only, and reads/chat for every role', () => {
    expect([...OPERATION_SCOPE_REGISTRY.OP_DECIDE_CELL_REVIEW.permittedRoles].sort()).toEqual(['Administrator', 'Legal']);
    expect([...OPERATION_SCOPE_REGISTRY.OP_SET_PATENT_HEARING.permittedRoles].sort()).toEqual(['Administrator', 'Legal']);
    for (const scope of ['OP_VIEW_PATENT_WORKFLOW', 'OP_PATENT_CHAT', 'OP_UPLOAD_CHAT_ATTACHMENT'] as const) {
      expect([...OPERATION_SCOPE_REGISTRY[scope].permittedRoles].sort()).toEqual(['Administrator', 'Faculty', 'Legal', 'Student']);
    }
  });

  it('registers the agent profile for Legal and Administrator only, management for Administrator only, institutes for every role', () => {
    expect([...OPERATION_SCOPE_REGISTRY.OP_VIEW_AGENT_PROFILE.permittedRoles].sort()).toEqual(['Administrator', 'Legal']);
    expect([...OPERATION_SCOPE_REGISTRY.OP_MANAGE_AGENT_PROFILE.permittedRoles]).toEqual(['Administrator']);
    expect([...OPERATION_SCOPE_REGISTRY.OP_MANAGE_INSTITUTES.permittedRoles]).toEqual(['Administrator']);
    expect([...OPERATION_SCOPE_REGISTRY.OP_VIEW_INSTITUTES.permittedRoles].sort()).toEqual(['Administrator', 'Faculty', 'Legal', 'Student']);
    expect([...OPERATION_SCOPE_REGISTRY.OP_SET_FILING_DETAILS.permittedRoles].sort()).toEqual(['Administrator', 'Legal']);
    expect([...OPERATION_SCOPE_REGISTRY.OP_GENERATE_FORMS.permittedRoles].sort()).toEqual(['Administrator', 'Legal']);
  });

  it('lets an inventor read the workflow and use the chat scopes', async () => {
    provider.setMockSession({ ...session, roles: ['Student' as const] });
    for (const [method, path] of [['GET', `/patents/${ID}/workflow`], ['GET', '/revisions/mine'], ['GET', `/disclosures/${ID}/chat`], ['POST', `/disclosures/${ID}/chat`]]) {
      fetchMock.mockClear();
      expect((await call(method, path)).status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it('forwards a chat file upload as raw bytes with the chat-upload scope', async () => {
    const bytes = new Uint8Array([37, 80, 68, 70, 0, 255, 1, 2]);
    const res = await forwarder.forwardRequest(new Request(`http://localhost:3000/api/bff/chat-attachments/${ID}/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/pdf', 'X-CSRF-Token': csrf() },
      body: bytes
    }), `/chat-attachments/${ID}/upload`);
    expect(res.status).toBe(200);
    expect(urlOf()).toBe(`http://localhost:4000/api/v1/chat-attachments/${ID}/upload`);
    expect(scopeOf()).toBe('OP_UPLOAD_CHAT_ATTACHMENT');
    expect(fetchMock.mock.calls[0][1].headers['Content-Type']).toBe('application/pdf');
  });

  it('rejects unlisted methods on the workflow routes', async () => {
    for (const [method, path] of [['GET', `/patents/${ID}/cell-review`], ['PUT', `/patents/${ID}/hearing`], ['DELETE', `/disclosures/${ID}/chat`], ['POST', '/revisions/mine']] as const) {
      fetchMock.mockClear();
      const res = await call(method, path);
      expect(res.status).toBe(404);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });
});
