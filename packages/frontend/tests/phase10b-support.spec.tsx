import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import StudentSupportPage from '../src/app/student/support/page';
import AdminSupportPage from '../src/app/admin/support/page';
import { AUDIT_ACTION_LABELS, summarizeAudit } from '../src/components/audit/summarize';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/student/support'
}));

const flush = () => new Promise((r) => setTimeout(r, 30));
const settle = async () => { await act(async () => { await flush(); await flush(); }); };
const student = { id: 's1', email: 'asha@paruluniversity.ac.in', fullName: 'Asha Shah', activeRoles: ['Student'] };
const admin = { id: 'a1', email: 'admin@paruluniversity.ac.in', fullName: 'Dr Admin', activeRoles: ['Administrator'] };

const content = {
  faq: [
    { id: 'f1', category: 'Getting started', question: 'What is the portal?', answer: 'It tracks your cases.' },
    { id: 'f2', category: 'Account', question: 'How do I change my password?', answer: 'Open My Profile.' }
  ],
  announcements: [{ id: 'n1', title: 'Maintenance tonight', body: 'Portal is offline at 10pm.', createdAt: '2030-01-01T10:00:00Z', expiresAt: null }],
  myMessages: [{ id: 'm1', topic: 'Tracking & Status Update', message: 'Where is my case?', trackingNumber: 'IPR-1', status: 'ANSWERED', reply: 'It is in Drafting.', repliedAt: '2030-01-02T10:00:00Z', createdAt: '2030-01-01T11:00:00Z' }]
};

describe('Phase 10b UI: support', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let calls: { url: string; method: string; body: string }[] = [];
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const render = async (el: React.ReactElement) => { await act(async () => { root = createRoot(container); root.render(el); }); await settle(); };
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
  const stub = (user: unknown, routes: Record<string, () => Response>) => {
    calls = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? 'GET', body: String(init?.body ?? '') });
      if (url.includes('/auth/session')) return json({ authenticated: true, user, csrfToken: 'c' });
      const key = Object.keys(routes).find((k) => url.includes(k));
      return key ? routes[key]() : json({});
    }));
  };
  const type = async (el: HTMLElement | null, value: string) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value); el!.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })); });
  };
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); });
  afterEach(() => { if (root) { act(() => root?.unmount()); root = null; } container.remove(); vi.unstubAllGlobals(); });

  describe('user support page', () => {
    it('shows announcements, the FAQ by category and my own messages with the reply', async () => {
      stub(student, { '/api/bff/support': () => json({ success: true, support: content }) });
      await render(<StudentSupportPage />);
      expect(q('announcement-n1')?.textContent).toContain('Maintenance tonight');
      expect(q('announcement-file-n1')).toBeNull();
      expect(container.textContent).toContain('Getting started');
      expect(container.textContent).toContain('Account');
      expect(q('faq-a-f1')).toBeNull();
      await act(async () => { q('faq-q-f1')?.click(); });
      expect(q('faq-a-f1')?.textContent).toBe('It tracks your cases.');
      expect(q('my-reply-m1')?.textContent).toContain('It is in Drafting.');
    });

    it('says plainly when there are no FAQ entries or messages, and invents none', async () => {
      stub(student, { '/api/bff/support': () => json({ success: true, support: { faq: [], announcements: [], myMessages: [] } }) });
      await render(<StudentSupportPage />);
      expect(q('support-faq-empty')).not.toBeNull();
      expect(q('support-mine-empty')).not.toBeNull();
      expect(q('support-announcements')).toBeNull();
    });

    it('offers only the six topics and takes name and e-mail from the account, not from the form', async () => {
      stub(student, { '/api/bff/support': () => json({ success: true, support: content }) });
      await render(<StudentSupportPage />);
      const options = Array.from((q('support-topic') as HTMLSelectElement).options).map((o) => o.value).filter(Boolean);
      expect(options).toHaveLength(6);
      expect(q('support-form')?.textContent).toContain('asha@paruluniversity.ac.in');
      expect(container.querySelector('input[type="email"]')).toBeNull();
    });

    it('sends the message with the CSRF token, confirms, clears the form and reloads', async () => {
      stub(student, { '/support/messages': () => json({ success: true, id: 'x' }, 201), '/api/bff/support': () => json({ success: true, support: content }) });
      await render(<StudentSupportPage />);
      expect((q('support-send') as HTMLButtonElement).disabled).toBe(true);
      await type(q('support-topic'), 'Account & Password Support');
      await type(q('support-message'), 'I cannot sign in after the reset');
      await type(q('support-tracking'), 'IPR-9');
      expect((q('support-send') as HTMLButtonElement).disabled).toBe(false);
      await act(async () => { q('support-form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
      await settle();
      const post = calls.find((c) => c.method === 'POST');
      expect(post?.url).toBe('/api/bff/support/messages');
      expect(JSON.parse(post!.body)).toEqual({ topic: 'Account & Password Support', message: 'I cannot sign in after the reset', trackingNumber: 'IPR-9' });
      expect(q('support-notice')?.textContent).toContain('sent to the IPR Cell');
      expect((q('support-message') as HTMLTextAreaElement).value).toBe('');
      expect(calls.filter((c) => c.method === 'GET' && c.url.endsWith('/api/bff/support')).length).toBeGreaterThanOrEqual(2);
    });

    it('shows the server reason when sending is refused', async () => {
      stub(student, { '/support/messages': () => json({ detail: 'You have sent several messages in the last hour.' }, 400), '/api/bff/support': () => json({ success: true, support: content }) });
      await render(<StudentSupportPage />);
      await type(q('support-topic'), 'Account & Password Support');
      await type(q('support-message'), 'Another message for you');
      await act(async () => { q('support-form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
      await settle();
      expect(q('support-notice')?.textContent).toContain('last hour');
    });

    it('shows the reason when the page cannot load', async () => {
      stub(student, { '/api/bff/support': () => json({ detail: 'Backend unavailable' }, 503) });
      await render(<StudentSupportPage />);
      expect(q('support-error')?.textContent).toContain('Backend unavailable');
    });
  });

  describe('administrator support page', () => {
    const adminData = {
      messages: [
        { ...content.myMessages[0], id: 'm1', status: 'OPEN', reply: null, repliedAt: null, senderName: 'Asha Shah', senderEmail: 'asha@paruluniversity.ac.in', senderRoles: ['Student'] }
      ],
      announcements: [{ id: 'n1', title: 'Maintenance tonight', body: 'Offline at 10pm.', audience: ['Student'], expiresAt: null, isActive: true, createdAt: '2030-01-01T10:00:00Z' }],
      faq: [{ id: 'f1', category: 'Getting started', question: 'What is the portal?', answer: 'It tracks your cases.', sortOrder: 10, isActive: true }]
    };
    const routes = () => ({
      '/support/messages/m1/reply': () => json({ success: true }),
      '/support/announcements': () => json({ success: true, id: 'n2' }, 201),
      '/support/faq': () => json({ success: true, id: 'f2' }, 201),
      '/api/bff/support/admin': () => json({ success: true, support: adminData })
    });

    it('lists messages with the sender and sends a reply', async () => {
      stub(admin, routes());
      await render(<AdminSupportPage />);
      expect(q('admin-message-m1')?.textContent).toContain('Asha Shah');
      expect(q('admin-message-m1')?.textContent).toContain('asha@paruluniversity.ac.in');
      expect(q('support-tab-messages')?.textContent).toContain('1 open');
      expect((q('reply-send-m1') as HTMLButtonElement).disabled).toBe(true);
      await type(q('reply-text-m1'), 'It is in Drafting.');
      await act(async () => { q('reply-send-m1')?.click(); });
      await settle();
      const post = calls.find((c) => c.method === 'POST');
      expect(post?.url).toBe('/api/bff/support/messages/m1/reply');
      expect(JSON.parse(post!.body)).toEqual({ reply: 'It is in Drafting.' });
      expect(q('support-admin-notice')?.textContent).toContain('Reply sent');
    });

    it('posts an announcement to chosen roles with an expiry, and can hide an existing one', async () => {
      stub(admin, routes());
      await render(<AdminSupportPage />);
      await act(async () => { q('support-tab-announcements')?.click(); });
      await act(async () => { q('announcement-add')?.click(); });
      await type(q('announcement-title'), 'Holiday');
      await type(q('announcement-body'), 'Closed on Monday');
      await act(async () => { q('announcement-aud-Faculty')?.click(); });
      await act(async () => { q('announcement-form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
      await settle();
      const post = calls.find((c) => c.method === 'POST' && c.url.endsWith('/support/announcements'));
      expect(JSON.parse(post!.body)).toMatchObject({ id: null, title: 'Holiday', body: 'Closed on Monday', audience: ['Faculty'], expiresAt: null, isActive: true });
      calls.length = 0;
      await act(async () => { q('announcement-toggle-n1')?.click(); });
      await settle();
      expect(JSON.parse(calls.find((c) => c.method === 'POST')!.body)).toMatchObject({ id: 'n1', isActive: false, audience: ['Student'] });
    });

    it('attaches a chosen PDF to a new announcement after saving it, and links the file of an existing one', async () => {
      const withFile = { ...adminData, announcements: [{ ...adminData.announcements[0], fileName: 'Holiday list.pdf' }] };
      stub(admin, { ...routes(), '/support/announcements/n2/file': () => json({ success: true }), '/api/bff/support/admin': () => json({ success: true, support: withFile }) });
      await render(<AdminSupportPage />);
      await act(async () => { q('support-tab-announcements')?.click(); });
      expect(q('announcement-file-n1')?.getAttribute('href')).toBe('/api/bff/support/announcements/n1/file');
      expect(q('announcement-file-n1')?.textContent).toContain('View Holiday list.pdf');
      await act(async () => { q('announcement-add')?.click(); });
      await type(q('announcement-title'), 'Policy');
      await type(q('announcement-body'), 'New policy attached');
      const input = q('announcement-file') as HTMLInputElement;
      const pdf = new File(['%PDF-1.4'], 'policy.pdf', { type: 'application/pdf' });
      await act(async () => { Object.defineProperty(input, 'files', { value: [pdf], configurable: true }); input.dispatchEvent(new Event('change', { bubbles: true })); });
      await act(async () => { q('announcement-form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
      await settle();
      const upload = calls.find((c) => c.method === 'POST' && c.url.startsWith('/api/bff/support/announcements/n2/file'));
      expect(upload?.url).toContain('name=policy.pdf');
      expect(q('support-admin-notice')?.textContent).toContain('Announcement saved');
    });

    it('adds an FAQ entry and hides an existing one', async () => {
      stub(admin, routes());
      await render(<AdminSupportPage />);
      await act(async () => { q('support-tab-faq')?.click(); });
      await act(async () => { q('faq-add')?.click(); });
      await type(q('faq-category'), 'Fees');
      await type(q('faq-question'), 'Is there a fee?');
      await type(q('faq-answer'), 'Ask the IPR Cell.');
      await act(async () => { q('faq-form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
      await settle();
      expect(JSON.parse(calls.find((c) => c.method === 'POST')!.body)).toMatchObject({ id: null, category: 'Fees', question: 'Is there a fee?', answer: 'Ask the IPR Cell.', isActive: true });
      calls.length = 0;
      await act(async () => { q('faq-toggle-f1')?.click(); });
      await settle();
      expect(JSON.parse(calls.find((c) => c.method === 'POST')!.body)).toMatchObject({ id: 'f1', isActive: false });
    });

    it('shows the reason when a save is refused', async () => {
      stub(admin, { ...routes(), '/support/messages/m1/reply': () => json({ detail: 'Message does not exist' }, 404) });
      await render(<AdminSupportPage />);
      await type(q('reply-text-m1'), 'Hello');
      await act(async () => { q('reply-send-m1')?.click(); });
      await settle();
      expect(q('support-admin-notice')?.textContent).toContain('Message does not exist');
    });
  });

  it('labels and summarises the new audit actions', () => {
    expect(AUDIT_ACTION_LABELS.SUPPORT_MESSAGE_SENT).toBe('Support message sent');
    expect(summarizeAudit({ action: 'SUPPORT_MESSAGE_SENT', details: { topic: 'Account & Password Support', tracking_number: 'IPR-1' } } as never)).toBe('Account & Password Support · IPR-1');
    expect(summarizeAudit({ action: 'FAQ_SAVED', details: { question: 'Q?', is_active: false } } as never)).toBe('Q? · Hidden');
  });
});
