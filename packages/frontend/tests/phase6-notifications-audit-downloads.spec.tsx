import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import StudentNotificationsPage from '../src/app/student/notifications/page';
import AdminAuditPage from '../src/app/admin/audit/page';
import { AttachmentsCard } from '../src/components/disclosures/SubmissionDetails';
import { NotificationBell } from '../src/components/notifications/NotificationBell';
import { resetNotificationCsrfCache } from '../src/components/notifications/useNotifications';
import { AUDIT_ACTION_LABELS, summarizeAudit } from '../src/components/audit/summarize';
import { safePortalLink } from '../src/components/notifications/time';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockRouter = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams()
}));

const flush = () => new Promise((r) => setTimeout(r, 30));
const settle = async () => { await act(async () => { await flush(); await flush(); }); };

const student = { id: 'u1', email: 'student@paruluniversity.ac.in', fullName: 'Nipun Student', activeRoles: ['Student'], isActive: true };
const admin = { id: 'u2', email: 'admin@paruluniversity.ac.in', fullName: 'Dr Admin', activeRoles: ['Administrator'], isActive: true };

const note = (id: string, over: Record<string, unknown> = {}) => ({
  id, type: 'STAGE_CHANGED', title: `Title ${id}`, body: `Body ${id}`, link: '/student/disclosures', readAt: null,
  createdAt: new Date().toISOString(), ...over
});

class FakeEventSource {
  static last: FakeEventSource | null = null;
  listeners: Record<string, Array<() => void>> = {};
  onerror: (() => void) | null = null;
  closed = false;
  constructor(public url: string) { FakeEventSource.last = this; }
  addEventListener(n: string, fn: () => void) { (this.listeners[n] ??= []).push(fn); }
  emit(n: string) { (this.listeners[n] ?? []).forEach((f) => f()); }
  close() { this.closed = true; }
}

describe('Phase 6 UI: notifications, audit log, downloads', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  const render = async (el: React.ReactElement) => {
    await act(async () => { root = createRoot(container); root.render(el); });
    await settle();
  };
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    resetNotificationCsrfCache();
    FakeEventSource.last = null;
    mockRouter.push.mockClear();
  });
  afterEach(() => {
    if (root) { act(() => root?.unmount()); root = null; }
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function stubNotificationApi(items: ReturnType<typeof note>[], user = student) {
    const calls: Array<{ url: string; method: string }> = [];
    const state = { items };
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ url, method });
      if (url.startsWith('/api/bff/auth/session')) return { ok: true, status: 200, json: async () => ({ authenticated: true, user, csrfToken: 'csrf-1' }) };
      if (url.startsWith('/api/bff/notifications?')) {
        return { ok: true, status: 200, json: async () => ({ items: state.items, totalCount: state.items.length, unreadCount: state.items.filter((i) => i.readAt === null).length }) };
      }
      if (url === '/api/bff/notifications/read-all') { state.items = state.items.map((i) => ({ ...i, readAt: new Date().toISOString() })); return { ok: true, status: 200, json: async () => ({}) }; }
      if (url.endsWith('/read')) { const id = url.split('/')[4]; state.items = state.items.map((i) => (i.id === id ? { ...i, readAt: new Date().toISOString() } : i)); return { ok: true, status: 200, json: async () => ({}) }; }
      if (method === 'DELETE') { const id = url.split('/')[4]; state.items = state.items.filter((i) => i.id !== id); return { ok: true, status: 200, json: async () => ({}) }; }
      return { ok: false, status: 404, json: async () => ({}) };
    }));
    return { calls, state };
  }

  describe('notifications inbox', () => {
    it('lists real notifications, marks one read with the CSRF token, and deletes one', async () => {
      const { calls } = stubNotificationApi([note('a'), note('b', { readAt: new Date().toISOString() })]);
      await render(<StudentNotificationsPage />);

      expect(q('inbox-item-a')?.textContent).toContain('Title a');
      expect(q('inbox-item-b')?.textContent).toContain('Body b');
      expect(container.textContent).not.toContain('Pending Migration');

      await act(async () => { q('inbox-read-a')?.click(); await flush(); });
      const readCall = calls.find((c) => c.url === '/api/bff/notifications/a/read');
      expect(readCall?.method).toBe('POST');
      expect(q('inbox-read-a')).toBeNull();

      await act(async () => { q('inbox-delete-b')?.click(); await flush(); });
      expect(calls.some((c) => c.method === 'DELETE' && c.url === '/api/bff/notifications/b')).toBe(true);
      expect(q('inbox-item-b')).toBeNull();
    });

    it('shows the empty state and the stream status', async () => {
      stubNotificationApi([]);
      await render(<StudentNotificationsPage />);
      expect(q('inbox-empty')?.textContent).toContain('no notifications yet');
      expect(container.textContent).toContain('Refreshes every minute');
      await act(async () => { FakeEventSource.last?.emit('ready'); await flush(); });
      expect(container.textContent).toContain('Live updates on');
    });

    it('shows an error message when the list cannot be loaded', async () => {
      vi.stubGlobal('EventSource', FakeEventSource);
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url.startsWith('/api/bff/auth/session')) return { ok: true, status: 200, json: async () => ({ authenticated: true, user: student, csrfToken: 'c' }) };
        return { ok: false, status: 500, json: async () => ({ detail: 'Database unavailable' }) };
      }));
      await render(<StudentNotificationsPage />);
      expect(q('inbox-error')?.textContent).toContain('Database unavailable');
    });

    it('refreshes when a live notification event arrives', async () => {
      const { state } = stubNotificationApi([note('a')]);
      await render(<StudentNotificationsPage />);
      state.items = [note('new'), ...state.items];
      await act(async () => { FakeEventSource.last?.emit('notification'); await flush(); });
      expect(q('inbox-item-new')).not.toBeNull();
    });

    it('falls back to timed refresh when EventSource is not available', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const { calls } = stubNotificationApi([note('a')]);
        vi.stubGlobal('EventSource', undefined);
        await render(<StudentNotificationsPage />);
        const before = calls.filter((c) => c.url.startsWith('/api/bff/notifications?')).length;
        await act(async () => { vi.advanceTimersByTime(61_000); await Promise.resolve(); });
        await settle();
        expect(calls.filter((c) => c.url.startsWith('/api/bff/notifications?')).length).toBeGreaterThan(before);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('notification bell', () => {
    it('shows the unread badge, opens the panel, and navigates to the notification link', async () => {
      const { calls } = stubNotificationApi([note('a', { link: '/student/disclosures' }), note('b')]);
      await render(<NotificationBell role="Student" enabled />);
      expect(q('notification-badge')?.textContent).toBe('2');

      await act(async () => { q('notification-bell-button')?.click(); });
      expect(q('notification-panel')).not.toBeNull();

      await act(async () => { q('notification-item-a')?.click(); await flush(); });
      expect(calls.some((c) => c.url === '/api/bff/notifications/a/read')).toBe(true);
      expect(mockRouter.push).toHaveBeenCalledWith('/student/disclosures');
    });

    it('renders nothing before sign-in and sends no requests', async () => {
      const { calls } = stubNotificationApi([note('a')]);
      await render(<NotificationBell role="Student" enabled={false} />);
      expect(q('notification-bell')).toBeNull();
      expect(calls).toHaveLength(0);
    });

    it('never navigates to an external link', () => {
      expect(safePortalLink('https://evil.example/x')).toBeNull();
      expect(safePortalLink('//evil.example/x')).toBeNull();
      expect(safePortalLink('/legal/patents/1')).toBe('/legal/patents/1');
      expect(safePortalLink(null)).toBeNull();
    });
  });

  describe('admin audit log', () => {
    const rows = [
      { id: 'r1', occurredAt: '2026-11-20T10:00:00Z', actorId: 'u2', actorEmail: 'admin@paruluniversity.ac.in', actorRoles: ['Administrator'], action: 'PATENT_STAGE_CHANGED', entityType: 'PATENT', entityId: 'p1', ipAddress: '10.0.0.1', details: { tracking_number: 'PU-1', from_stage: null, to_stage: 'ADMIN_ASSIGNMENT' } },
      { id: 'r2', occurredAt: '2026-11-21T10:00:00Z', actorId: null, actorEmail: null, actorRoles: null, action: 'AUTH_LOGIN_FAILED', entityType: null, entityId: null, ipAddress: null, details: { email: 'x@y.z' } }
    ];

    function stubAudit(total = rows.length) {
      const urls: string[] = [];
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url.startsWith('/api/bff/auth/session')) return { ok: true, status: 200, json: async () => ({ authenticated: true, user: admin, csrfToken: 'c' }) };
        if (url.startsWith('/api/bff/audit-log')) { urls.push(url); return { ok: true, status: 200, json: async () => ({ items: rows, totalCount: total }) }; }
        return { ok: false, status: 404, json: async () => ({}) };
      }));
      vi.stubGlobal('EventSource', FakeEventSource);
      return urls;
    }

    it('renders entries with readable summaries and applies filters', async () => {
      const urls = stubAudit();
      await render(<AdminAuditPage />);
      expect(q('audit-row-r1')?.textContent).toContain('Patent stage changed');
      expect(q('audit-row-r1')?.textContent).toContain('PU-1');
      expect(q('audit-row-r2')?.textContent).toContain('Not signed in');
      expect(container.textContent).toContain('Page 1 of 1 · 2 entries');

      const select = q('audit-filter-action') as HTMLSelectElement;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
        setter.call(select, 'AUTH_LOGIN_FAILED');
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await act(async () => { (q('audit-apply') as HTMLButtonElement).click(); await flush(); });
      await settle();
      expect(urls[urls.length - 1]).toContain('action=AUTH_LOGIN_FAILED');
    });

    it('pages through results', async () => {
      const urls = stubAudit(60);
      await render(<AdminAuditPage />);
      expect(container.textContent).toContain('Page 1 of 3');
      await act(async () => { q('audit-next')?.click(); await flush(); });
      await settle();
      expect(urls[urls.length - 1]).toContain('offset=25');
    });

    it('has a label for every audit action the server can record', async () => {
      const { AUDIT_ACTIONS } = await import('@ipr/shared');
      expect(Object.keys(AUDIT_ACTION_LABELS).sort()).toEqual([...AUDIT_ACTIONS].sort());
    });

    it('summarises stage changes and user edits', () => {
      expect(summarizeAudit({ action: 'PATENT_STAGE_CHANGED', details: { tracking_number: 'PU-2', from_stage: 'ADMIN_ASSIGNMENT', to_stage: 'CELL_REVIEW' } })).toContain('PU-2');
      expect(summarizeAudit({ action: 'USER_UPDATED', details: { email: 'a@b.c', old: { status: 'ACTIVE' }, new: { status: 'DISABLED' } } })).toContain('status: ACTIVE → DISABLED');
      expect(summarizeAudit({ action: 'SOMETHING_NEW', details: {} })).toBe('');
    });
  });

  describe('attachment downloads', () => {
    const att = (id: string, scanStatus: string) => ({ id, fileName: `${id}.pdf`, fileSizeBytes: 2048, mimeType: 'application/pdf', sha256Hash: 'a'.repeat(64), scanStatus, createdAt: '2026-11-20T10:00:00Z' });

    it('offers a download link only for clean files', async () => {
      await render(<AttachmentsCard attachments={[att('ok', 'CLEAN'), att('wait', 'PENDING_SCAN'), att('bad', 'INFECTED')] as never} />);
      const link = q('attachment-download-ok') as HTMLAnchorElement;
      expect(link.getAttribute('href')).toBe('/api/bff/attachments/ok/download');
      expect(q('attachment-download-wait')).toBeNull();
      expect(q('attachment-download-bad')).toBeNull();
      expect(container.textContent).not.toContain('not available yet');
    });
  });
});
