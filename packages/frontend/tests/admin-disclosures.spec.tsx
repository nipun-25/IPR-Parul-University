import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import AdminDisclosuresPage from '../src/app/admin/disclosures/page';
import AdminDisclosureDetailPage from '../src/app/admin/disclosures/[id]/page';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DISC_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PATENT_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const INTERNAL_ID = '22222222-2222-4222-8222-222222222222';
const EXTERNAL_ID = '33333333-3333-4333-8333-333333333333';

const pushMock = vi.fn();
const mockRouter = { push: pushMock, replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() };
const mockParams = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  useParams: () => mockParams
}));

const flush = () => new Promise((r) => setTimeout(r, 30));
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

const ADMIN_SESSION = { authenticated: true, csrfToken: 'csrf-admin', user: { id: 'admin-1', email: 'admin@paruluniversity.ac.in', fullName: 'IPR Admin', activeRoles: ['Administrator'] } };
const LEGAL_USERS = [
  { id: INTERNAL_ID, email: 'legal.internal@paruluniversity.ac.in', fullName: 'Internal Counsel', roles: ['Legal'], legalClassification: 'INTERNAL', status: 'ACTIVE', mustChangePassword: false, createdAt: '', updatedAt: '' },
  { id: EXTERNAL_ID, email: 'counsel@lawfirm.com', fullName: 'Outside Counsel', roles: ['Legal'], legalClassification: 'EXTERNAL', status: 'ACTIVE', mustChangePassword: false, createdAt: '', updatedAt: '' }
];
const PIDCS = {
  title: 'Smart Irrigation Controller',
  modeOfFiling: 'Provisional Patent', sourceOfInvention: 'UG', inventionRelatedTo: 'Product', industrialApplication: 'Agriculture',
  publicDisclosure: 'no', objective: 'Save water', novelty: 'Adaptive soil model', keywords: 'irrigation', trlLevel: 'TRL 4',
  background: 'Farms waste water', results: '30% less water', priorArt: [{ type: 'Patent', details: 'US123' }], royaltyUsed: 'no',
  inventors: [
    { id: '55555555-5555-4555-8555-555555555555', portalUserId: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', externalName: null, externalEmail: null, externalOrganization: null, isPrimary: true, inventorType: 'internal', firstName: 'Rahul', lastName: 'Patel', email: 'rahul@paruluniversity.ac.in', mobile: '9876543210', enrollmentNumber: '2203031050001', institute: 'PIET' },
    { id: '66666666-6666-4666-8666-666666666666', portalUserId: null, externalName: 'John Doe', externalEmail: 'john@example.org', externalOrganization: 'Example Labs', isPrimary: false, inventorType: 'external', firstName: 'John', lastName: 'Doe', email: 'john@example.org', mobile: '+44 7700 900000', institute: 'Example Labs', designation: 'Scientist', activeMou: 'yes' }
  ]
};

describe('Administrator disclosures (real data only)', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let calls: Array<{ url: string; method: string; body?: unknown; csrf?: string }>;

  beforeEach(() => {
    calls = [];
    pushMock.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
  });
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    container.remove();
    vi.unstubAllGlobals();
  });

  const install = (routes: (url: string, init?: RequestInit) => Response | undefined) => {
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method || 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined, csrf: (init?.headers as Record<string, string> | undefined)?.['X-CSRF-Token'] });
      if (url === '/api/bff/auth/session') return json(ADMIN_SESSION);
      return routes(url, init) ?? json({ success: true });
    }));
  };
  const render = async (el: React.ReactElement) => {
    await act(async () => { root = createRoot(container); root.render(el); await flush(); });
    await act(flush);
  };
  const click = async (testId: string) => { await act(async () => { (container.querySelector(`[data-testid="${testId}"]`) as HTMLElement).click(); await flush(); }); };

  it('lists submitted disclosures with their stage and a View link, hides drafts, and never shows mock data', async () => {
    install((url) => {
      if (url === '/api/bff/disclosures') return json({ disclosures: [
        { id: DISC_ID, trackingNumber: 'IPR-202612001-AAA', title: 'Smart Irrigation Controller', status: 'SUBMITTED', updatedAt: '2026-12-01T10:00:00Z' },
        { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', trackingNumber: 'IPR-202612002-BBB', title: 'Waiting Case', status: 'SUBMITTED', updatedAt: '2026-12-01T11:00:00Z' },
        { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', trackingNumber: null, title: 'Unsubmitted Draft', status: 'DRAFT', updatedAt: '2026-12-01T09:00:00Z' }
      ] });
      if (url.startsWith('/api/bff/patents')) return json({ applications: [{ id: PATENT_ID, disclosureId: DISC_ID, currentStage: 'DRAFTING', createdAt: '2026-12-01T12:00:00Z' }] });
      return undefined;
    });
    await render(<AdminDisclosuresPage />);

    expect(container.querySelector(`[data-testid="admin-disclosure-row-${DISC_ID}"]`)?.textContent).toContain('DRAFTING');
    expect(container.textContent).toContain('Waiting Case');
    expect(container.textContent).toContain('Awaiting Legal assignment');
    expect(container.textContent).not.toContain('Unsubmitted Draft');
    expect(container.querySelector(`[data-testid="admin-view-disclosure-${DISC_ID}"]`)?.getAttribute('href')).toBe(`/admin/disclosures/${DISC_ID}`);
    // Session checked through the BFF, not directly against the backend.
    expect(calls.some((c) => c.url.includes('localhost:4000'))).toBe(false);
  });

  it('shows an error, not mock records, when the list cannot be loaded', async () => {
    install((url) => (url === '/api/bff/disclosures' ? json({ detail: 'Database unavailable' }, 503) : url.startsWith('/api/bff/patents') ? json({ applications: [] }) : undefined));
    await render(<AdminDisclosuresPage />);
    expect(container.querySelector('[data-testid="admin-disclosures-error"]')?.textContent).toContain('Database unavailable');
    expect(container.querySelector('[data-testid="admin-disclosures-table"]')).toBeNull();
  });

  it('detail page shows what the inventor submitted and assigns External Legal from the filtered list', async () => {
    install((url, init) => {
      if (url === `/api/bff/disclosures/${DISC_ID}`) return json({ disclosure: { id: DISC_ID, trackingNumber: 'IPR-202612001-AAA', title: 'Smart Irrigation Controller', status: 'SUBMITTED', pidcsData: PIDCS, submissionTimestamp: '2026-12-01T10:00:00Z', createdAt: '', updatedAt: '' } });
      if (url.endsWith('/attachments')) return json({ attachments: [
        { id: 'f1', disclosureId: DISC_ID, fileName: 'spec.pdf', fileSizeBytes: 2048, mimeType: 'application/pdf', sha256Hash: 'a'.repeat(64), scanStatus: 'CLEAN', createdAt: '' },
        { id: 'f2', disclosureId: DISC_ID, fileName: 'old.pdf', fileSizeBytes: 10, mimeType: 'application/pdf', sha256Hash: 'b'.repeat(64), scanStatus: 'ABANDONED', createdAt: '' }
      ] });
      if (url.endsWith('/legal-assignment-history')) return json({ history: [] });
      if (url.startsWith('/api/bff/patents')) return json({ applications: [] });
      if (url.startsWith('/api/bff/admin/users')) return json({ users: LEGAL_USERS });
      if (url.endsWith('/legal-assignment') && init?.method === 'POST') return json({ success: true }, 201);
      return undefined;
    });
    await render(<AdminDisclosureDetailPage />);

    const text = container.textContent ?? '';
    expect(text).toContain('Provisional Patent');
    expect(text).toContain('Adaptive soil model');
    expect(text).toContain('Patent: US123');
    expect(container.querySelector('[data-testid="admin-inventor-0"]')?.textContent).toContain('Rahul Patel');
    expect(container.querySelector('[data-testid="admin-inventor-0"]')?.textContent).toContain('2203031050001');
    expect(container.querySelector('[data-testid="admin-inventor-1"]')?.textContent).toContain('External inventor');
    expect(container.querySelector('[data-testid="admin-attachments-card"]')?.textContent).toContain('spec.pdf');
    expect(container.querySelector('[data-testid="admin-attachments-card"]')?.textContent).not.toContain('old.pdf');
    expect(container.querySelector('[data-testid="detail-no-case"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="detail-change-stage"]')).toBeNull();

    await click('detail-assign-legal');
    await click('assign-type-EXTERNAL');
    await click('assign-review-btn');
    expect(container.querySelector('[data-testid="assign-confirm-box"]')?.textContent).toContain('Cell Review');
    await click('assign-confirm-btn');

    const post = calls.find((c) => c.method === 'POST');
    expect(post).toEqual({ url: `/api/bff/disclosures/${DISC_ID}/legal-assignment`, method: 'POST', csrf: 'csrf-admin', body: { assignedUserId: EXTERNAL_ID, assignmentType: 'EXTERNAL_LEGAL' } });
    expect(container.querySelector('[data-testid="admin-detail-banner"]')?.textContent).toContain('Outside Counsel');
  });

  it('detail page moves an open case to the next stage only, or closes it, with a note', async () => {
    install((url, init) => {
      if (url === `/api/bff/disclosures/${DISC_ID}`) return json({ disclosure: { id: DISC_ID, trackingNumber: 'IPR-202612001-AAA', title: 'Smart Irrigation Controller', status: 'SUBMITTED', pidcsData: PIDCS, submissionTimestamp: null, createdAt: '', updatedAt: '' } });
      if (url.endsWith('/attachments')) return json({ attachments: [] });
      if (url.endsWith('/legal-assignment-history')) return json({ history: [{ id: 'h1', disclosureId: DISC_ID, assignedUserId: INTERNAL_ID, assignedUserEmail: '', assignedUserName: 'Internal Counsel', assignmentType: 'INTERNAL_LEGAL', status: 'ACTIVE', assignedById: 'admin-1', assignedByEmail: '', assignedAt: '2026-12-01T12:00:00Z', endedById: null, endedAt: null, notes: null }] });
      if (url.startsWith('/api/bff/patents') && init?.method === 'POST') return json({ success: true });
      if (url.startsWith('/api/bff/patents')) return json({ applications: [{ id: PATENT_ID, disclosureId: DISC_ID, currentStage: 'FER', createdAt: '2026-12-01T12:00:00Z', updatedAt: '2026-12-02T12:00:00Z' }] });
      if (url.startsWith('/api/bff/admin/users')) return json({ users: LEGAL_USERS });
      return undefined;
    });
    await render(<AdminDisclosureDetailPage />);

    expect(container.querySelector('[data-testid="detail-handler"]')?.textContent).toContain('Internal Counsel · Internal Legal');
    expect(container.querySelector('[data-testid="admin-stage-track"] [aria-current="step"]')?.textContent).toBe('FER');

    await click('detail-change-stage');
    const options = Array.from((container.querySelector('[data-testid="stage-select"]') as HTMLSelectElement).options).map((o) => o.value);
    expect(options).toEqual(['HEARING', 'REJECTED', 'ABANDONED']);

    await click('stage-submit');
    expect(container.querySelector('[data-testid="stage-dialog-error"]')?.textContent).toContain('note');

    await act(async () => {
      const note = container.querySelector('[data-testid="stage-note"]') as HTMLTextAreaElement;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(note, 'Response to FER filed');
      note.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('stage-submit');
    const post = calls.find((c) => c.method === 'POST');
    expect(post).toEqual({ url: `/api/bff/patents/${PATENT_ID}/stage-transition`, method: 'POST', csrf: 'csrf-admin', body: { toStage: 'HEARING', transitionReason: 'Response to FER filed' } });
  });
});
