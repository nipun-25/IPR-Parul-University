import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import LegalDashboardPage from '../src/app/legal/dashboard/page';
import LegalPatentCasesPage from '../src/app/legal/patents/page';
import LegalPatentCasePage from '../src/app/legal/patents/[id]/page';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PATENT_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const DISC_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const pushMock = vi.fn();
const mockRouter = { push: pushMock, replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() };
const mockParams = { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' };
vi.mock('next/navigation', () => ({ useRouter: () => mockRouter, useParams: () => mockParams }));

const flush = () => new Promise((r) => setTimeout(r, 30));
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const SESSION = { authenticated: true, csrfToken: 'csrf-legal', user: { id: 'legal-1', email: 'counsel@lawfirm.com', fullName: 'Outside Counsel', activeRoles: ['Legal'], legalClassification: 'EXTERNAL' } };
const CASES = [
  { id: PATENT_ID, disclosureId: DISC_ID, disclosureTitle: 'Smart Irrigation Controller', disclosureTrackingNumber: 'IPR-202612001-AAA', currentStage: 'DRAFTING', createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-02T10:00:00Z' },
  { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', disclosureId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', disclosureTitle: 'Old Abandoned Idea', disclosureTrackingNumber: 'IPR-202611009-ZZZ', currentStage: 'ABANDONED', createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-05T10:00:00Z' }
];

describe('Legal portal (real cases only)', () => {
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

  const install = (routes: (url: string, init?: RequestInit) => Response | undefined, session: unknown = SESSION) => {
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method || 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined, csrf: (init?.headers as Record<string, string> | undefined)?.['X-CSRF-Token'] });
      if (url === '/api/bff/auth/session') return json(session);
      return routes(url, init) ?? json({ success: true });
    }));
  };
  const render = async (el: React.ReactElement) => {
    await act(async () => { root = createRoot(container); root.render(el); await flush(); });
    await act(flush);
  };
  const byId = (id: string) => container.querySelector(`[data-testid="${id}"]`);

  it('dashboard counts my open cases by stage from the database list', async () => {
    install((url) => (url.startsWith('/api/bff/patents') ? json({ applications: CASES }) : undefined));
    await render(<LegalDashboardPage />);
    expect(byId('legal-open-count')?.textContent).toBe('1');
    expect(byId('legal-count-DRAFTING')?.textContent).toContain('1');
    expect(byId('legal-count-CELL_REVIEW')?.textContent).toContain('0');
    expect(byId(`legal-dashboard-case-${PATENT_ID}`)?.textContent).toContain('Smart Irrigation Controller');
    expect(container.textContent).toContain('External Legal');
    expect(calls.some((c) => c.url.includes('localhost:4000'))).toBe(false);
  });

  it('My Patent Cases hides closed cases unless asked, and links each case', async () => {
    install((url) => (url.startsWith('/api/bff/patents') ? json({ applications: CASES }) : undefined));
    await render(<LegalPatentCasesPage />);
    expect(byId(`legal-case-row-${PATENT_ID}`)).not.toBeNull();
    expect(container.textContent).not.toContain('Old Abandoned Idea');
    expect(byId(`legal-open-case-${PATENT_ID}`)?.getAttribute('href')).toBe(`/legal/patents/${PATENT_ID}`);
    await act(async () => { (byId('legal-case-show-closed') as HTMLInputElement).click(); await flush(); });
    expect(container.textContent).toContain('Old Abandoned Idea');
  });

  it('shows an error instead of mock cases when the list fails, and redirects non-Legal users', async () => {
    install((url) => (url.startsWith('/api/bff/patents') ? json({ detail: 'Database unavailable' }, 503) : undefined));
    await render(<LegalPatentCasesPage />);
    expect(byId('legal-cases-error')?.textContent).toContain('Database unavailable');
    expect(byId('legal-cases-table')).toBeNull();

    act(() => root?.unmount());
    root = null;
    install(() => undefined, { ...SESSION, user: { ...SESSION.user, activeRoles: ['Student'] } });
    await render(<LegalPatentCasesPage />);
    expect(pushMock).toHaveBeenCalledWith('/unauthorized');
  });

  it('case page shows the submission and moves the case to the next stage with a note', async () => {
    install((url, init) => {
      if (url === `/api/bff/patents/${PATENT_ID}` ) return json({ application: { id: PATENT_ID, disclosureId: DISC_ID, currentStage: 'DRAFTING', applicationNumber: null, filingDate: null, createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-02T10:00:00Z' } });
      if (url === `/api/bff/disclosures/${DISC_ID}`) return json({ disclosure: { id: DISC_ID, title: 'Smart Irrigation Controller', trackingNumber: 'IPR-202612001-AAA', submissionTimestamp: '2026-12-01T09:00:00Z', pidcsData: { modeOfFiling: 'Provisional Patent', novelty: 'Adaptive soil model', inventors: [{ id: '55555555-5555-4555-8555-555555555555', portalUserId: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', externalName: null, externalEmail: null, externalOrganization: null, isPrimary: true, firstName: 'Rahul', lastName: 'Patel', email: 'rahul@paruluniversity.ac.in' }] } } });
      if (url.endsWith('/attachments')) return json({ attachments: [{ id: 'f1', disclosureId: DISC_ID, fileName: 'spec.pdf', fileSizeBytes: 2048, mimeType: 'application/pdf', sha256Hash: 'a'.repeat(64), scanStatus: 'CLEAN', createdAt: '' }] });
      if (url.endsWith('/stage-transition') && init?.method === 'POST') return json({ success: true });
      return undefined;
    });
    await render(<LegalPatentCasePage />);

    expect(byId('legal-stage-track')?.querySelector('[aria-current="step"]')?.textContent).toBe('Drafting');
    expect(byId('legal-invention-card')?.textContent).toContain('Adaptive soil model');
    expect(byId('legal-inventor-0')?.textContent).toContain('Rahul Patel');
    expect(byId('legal-attachments-card')?.textContent).toContain('spec.pdf');

    await act(async () => { (byId('legal-change-stage') as HTMLButtonElement).click(); await flush(); });
    expect(Array.from((byId('stage-select') as HTMLSelectElement).options).map((o) => o.value)).toEqual(['FILING', 'REJECTED', 'ABANDONED']);
    await act(async () => {
      const note = byId('stage-note') as HTMLTextAreaElement;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(note, 'Draft approved by inventor');
      note.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { (byId('stage-submit') as HTMLButtonElement).click(); await flush(); });
    expect(calls.find((c) => c.method === 'POST')).toEqual({ url: `/api/bff/patents/${PATENT_ID}/stage-transition`, method: 'POST', csrf: 'csrf-legal', body: { toStage: 'FILING', transitionReason: 'Draft approved by inventor' } });
    expect(byId('legal-case-banner')?.textContent).toContain('Filing');
  });

  it('case page says so when the case is not assigned to me, and shows no data', async () => {
    install((url) => (url === `/api/bff/patents/${PATENT_ID}` ? json({ code: 'PATENT_ACCESS_DENIED' }, 403) : undefined));
    await render(<LegalPatentCasePage />);
    expect(byId('legal-case-denied')?.textContent).toContain('not assigned to you');
    expect(calls.some((c) => c.url.startsWith('/api/bff/disclosures/'))).toBe(false);
  });

  it('closed case: no stage button, and the submission is hidden when the database refuses it', async () => {
    install((url) => {
      if (url === `/api/bff/patents/${PATENT_ID}`) return json({ application: { id: PATENT_ID, disclosureId: DISC_ID, currentStage: 'ABANDONED', applicationNumber: null, filingDate: null, createdAt: '', updatedAt: '' } });
      if (url === `/api/bff/disclosures/${DISC_ID}`) return json({ code: 'FORBIDDEN' }, 403);
      return undefined;
    });
    await render(<LegalPatentCasePage />);
    expect(byId('legal-change-stage')).toBeNull();
    expect(byId('legal-case-closed')).not.toBeNull();
    expect(byId('legal-invention-unavailable')).not.toBeNull();
  });
});
