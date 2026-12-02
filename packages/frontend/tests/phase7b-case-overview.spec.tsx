import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import AdminDisclosuresPage from '../src/app/admin/disclosures/page';
import LegalPatentCasesPage from '../src/app/legal/patents/page';
import { buildOverviewQuery, EMPTY_FILTERS } from '../src/components/cases/useCaseOverview';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pushMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams()
}));

const flush = () => new Promise((r) => setTimeout(r, 30));
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

const ADMIN = { authenticated: true, csrfToken: 'csrf-admin', user: { id: 'admin-1', email: 'admin@paruluniversity.ac.in', fullName: 'IPR Admin', activeRoles: ['Administrator'] } };
const LEGAL = { authenticated: true, csrfToken: 'csrf-legal', user: { id: 'legal-1', email: 'counsel@lawfirm.com', fullName: 'Outside Counsel', activeRoles: ['Legal'], legalClassification: 'EXTERNAL' } };
const OFFICERS = [
  { id: '22222222-2222-4222-8222-222222222222', email: 'in@x.ac.in', fullName: 'Internal Counsel', roles: ['Legal'], legalClassification: 'INTERNAL', status: 'ACTIVE' },
  { id: '33333333-3333-4333-8333-333333333333', email: 'out@firm.com', fullName: 'Outside Counsel', roles: ['Legal'], legalClassification: 'EXTERNAL', status: 'ACTIVE' }
];

const item = (n: number, over: Record<string, unknown> = {}) => ({
  disclosureId: `d000000${n}-0000-4000-8000-000000000000`, trackingNumber: `IPR-T-000${n}`, title: `Case ${n}`, disclosureStatus: 'SUBMITTED',
  submittedAt: '2030-01-10T10:00:00Z', inventorName: `Inventor ${n}`, patentApplicationId: null, currentStage: null, handlerId: null,
  handlerName: null, handlerClassification: null, updatedAt: '2030-01-11T10:00:00Z', ...over
});
const overview = (items: unknown[], stageCounts: Record<string, number>, total = items.length) => ({ overview: { total, stageCounts, items } });

describe('Phase 7b: case overview, stage tabs, filters and bulk assignment', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let calls: Array<{ url: string; method: string; body?: any }>;

  beforeEach(() => {
    calls = [];
    pushMock.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
  });
  afterEach(() => {
    if (root) { act(() => root?.unmount()); root = null; }
    container.remove();
    vi.unstubAllGlobals();
  });

  const install = (routes: (url: string, init?: RequestInit) => Response | undefined, session: unknown = ADMIN) => {
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method || 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
      if (url === '/api/bff/auth/session') return json(session);
      if (url.startsWith('/api/bff/notifications')) return json({ notifications: [], unreadCount: 0 });
      return routes(url, init) ?? json({ success: true });
    }));
  };
  const render = async (el: React.ReactElement) => {
    await act(async () => { root = createRoot(container); root.render(el); await flush(); });
    await act(flush);
  };
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const click = async (id: string) => { await act(async () => { q(id)!.click(); await flush(); }); };
  const setValue = async (id: string, value: string) => {
    const el = q(id) as HTMLInputElement | HTMLSelectElement;
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
      el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 400));
    });
  };
  const overviewCalls = () => calls.filter((c) => c.url.startsWith('/api/bff/case-overview'));

  describe('buildOverviewQuery', () => {
    it('sends only the filters that are set, with paging', () => {
      expect(buildOverviewQuery(EMPTY_FILTERS, 0)).toBe('limit=25&offset=0');
      expect(buildOverviewQuery({ stage: 'FER', q: '  solar ', handlerId: 'h1', from: '2030-01-01', to: '2030-02-01' }, 2))
        .toBe('stage=FER&q=solar&handlerId=h1&from=2030-01-01&to=2030-02-01&limit=25&offset=50');
    });
  });

  describe('Administrator list', () => {
    const adminRoutes = (url: string) => {
      if (url.startsWith('/api/bff/case-overview')) {
        return json(overview(
          [item(1), item(2, { patentApplicationId: 'p2', currentStage: 'DRAFTING', handlerName: 'Internal Counsel', handlerClassification: 'INTERNAL' }), item(3, { disclosureStatus: 'DRAFT', patentApplicationId: 'p3', currentStage: 'CELL_REVIEW', handlerName: 'Outside Counsel', handlerClassification: 'EXTERNAL' })],
          { AWAITING_ASSIGNMENT: 1, DRAFTING: 1, CELL_REVIEW: 1 }
        ));
      }
      if (url.startsWith('/api/bff/admin/users')) return json({ users: OFFICERS });
      return undefined;
    };

    it('shows every case with its stage, handler and a revision marker, and a tab with a count for each stage', async () => {
      install(adminRoutes);
      await render(<AdminDisclosuresPage />);
      expect(q('case-row-d0000001-0000-4000-8000-000000000000')?.textContent).toContain('Awaiting Legal');
      expect(q('case-row-d0000002-0000-4000-8000-000000000000')?.textContent).toContain('Internal Counsel · Internal');
      expect(q('case-revision-d0000003-0000-4000-8000-000000000000')?.textContent).toBe('With inventor');
      expect(q('case-open-d0000002-0000-4000-8000-000000000000')?.getAttribute('href')).toBe('/admin/disclosures/d0000002-0000-4000-8000-000000000000');
      expect(q('stage-count-ALL')?.textContent).toBe('3');
      expect(q('stage-count-AWAITING_ASSIGNMENT')?.textContent).toBe('1');
      expect(q('stage-count-DRAFTING')?.textContent).toBe('1');
      expect(q('stage-count-HEARING')?.textContent).toBe('0');
      expect(calls.some((c) => c.url.includes('localhost:4000'))).toBe(false);
    });

    it('asks the server for a stage when its tab is clicked, and for other filters with page 1', async () => {
      install(adminRoutes);
      await render(<AdminDisclosuresPage />);
      await click('stage-tab-DRAFTING');
      expect(overviewCalls().at(-1)!.url).toContain('stage=DRAFTING');
      await setValue('case-handler-filter', OFFICERS[1].id);
      expect(overviewCalls().at(-1)!.url).toContain(`handlerId=${OFFICERS[1].id}`);
      expect(overviewCalls().at(-1)!.url).toContain('stage=DRAFTING');
      await setValue('case-from', '2030-02-01');
      expect(overviewCalls().at(-1)!.url).toContain('from=2030-02-01');
      await click('case-reset');
      expect(overviewCalls().at(-1)!.url).toBe('/api/bff/case-overview?limit=25&offset=0');
    });

    it('waits for typing to pause before searching', async () => {
      install(adminRoutes);
      await render(<AdminDisclosuresPage />);
      const before = overviewCalls().length;
      await setValue('case-search', 'solar');
      const after = overviewCalls();
      expect(after.length).toBe(before + 1);
      expect(after.at(-1)!.url).toContain('q=solar');
    });

    it('pages through results and returns to page 1 when a filter changes', async () => {
      install((url) => {
        if (url.startsWith('/api/bff/case-overview')) return json(overview([item(1)], { AWAITING_ASSIGNMENT: 60 }, 60));
        if (url.startsWith('/api/bff/admin/users')) return json({ users: OFFICERS });
        return undefined;
      });
      await render(<AdminDisclosuresPage />);
      expect(q('case-range')?.textContent).toBe('Showing 1–1 of 60');
      expect((q('case-prev') as HTMLButtonElement).disabled).toBe(true);
      await click('case-next');
      expect(overviewCalls().at(-1)!.url).toContain('offset=25');
      await click('case-next');
      expect(overviewCalls().at(-1)!.url).toContain('offset=50');
      expect((q('case-next') as HTMLButtonElement).disabled).toBe(true);
      await click('stage-tab-AWAITING_ASSIGNMENT');
      expect(overviewCalls().at(-1)!.url).toContain('offset=0');
    });

    it('explains an empty result and an empty institution differently', async () => {
      install((url) => (url.startsWith('/api/bff/case-overview') ? json(overview([], {})) : url.startsWith('/api/bff/admin/users') ? json({ users: [] }) : undefined));
      await render(<AdminDisclosuresPage />);
      expect(q('case-empty')?.textContent).toContain('No disclosures have been submitted yet');
      await setValue('case-search', 'zzz');
      expect(q('case-empty')?.textContent).toContain('No cases match these filters');
    });

    it('shows the server error, not mock rows', async () => {
      install((url) => (url.startsWith('/api/bff/case-overview') ? json({ detail: 'Database unavailable' }, 503) : url.startsWith('/api/bff/admin/users') ? json({ users: [] }) : undefined));
      await render(<AdminDisclosuresPage />);
      expect(q('case-error')?.textContent).toContain('Database unavailable');
      expect(q('case-table')).toBeNull();
    });

    it('lets only awaiting cases be selected, and select-all covers only those', async () => {
      install(adminRoutes);
      await render(<AdminDisclosuresPage />);
      expect(q('case-select-d0000001-0000-4000-8000-000000000000')).not.toBeNull();
      expect(q('case-select-d0000002-0000-4000-8000-000000000000')).toBeNull();
      expect(q('case-select-d0000003-0000-4000-8000-000000000000')).toBeNull();
      expect(q('bulk-bar')).toBeNull();
      await click('case-select-page');
      expect(q('bulk-count')?.textContent).toBe('1 selected');
      await click('bulk-clear');
      expect(q('bulk-bar')).toBeNull();
    });

    it('assigns one officer to the selected cases, confirms first, and reports each failure with its reason', async () => {
      install((url, init) => {
        if (url === '/api/bff/disclosures/bulk-legal-assignment' && init?.method === 'POST') {
          return json({ success: true, assigned: [{ disclosureId: 'd0000001-0000-4000-8000-000000000000', title: 'Case 1' }], failed: [{ disclosureId: 'd0000004-0000-4000-8000-000000000000', title: 'Case 4', reason: 'Legal can only be assigned to SUBMITTED disclosures (current: DRAFT)' }] });
        }
        return adminRoutes(url);
      });
      await render(<AdminDisclosuresPage />);
      await click('case-select-page');
      await click('bulk-open');
      expect(q('bulk-selected')?.textContent).toContain('Case 1');
      await click('bulk-type-EXTERNAL');
      expect((q('bulk-officer') as HTMLSelectElement).value).toBe(OFFICERS[1].id);
      await click('bulk-review-btn');
      expect(q('bulk-confirm-box')?.textContent).toContain('Outside Counsel will take 1 disclosure');
      expect(calls.some((c) => c.url.endsWith('bulk-legal-assignment'))).toBe(false);
      await click('bulk-confirm-btn');
      const post = calls.find((c) => c.url.endsWith('bulk-legal-assignment'))!;
      expect(post.body).toEqual({ disclosureIds: ['d0000001-0000-4000-8000-000000000000'], assignedUserId: OFFICERS[1].id, assignmentType: 'EXTERNAL_LEGAL' });
      expect(q('bulk-result-summary')?.textContent).toBe('Assigned Outside Counsel to 1 disclosure; 1 could not be assigned.');
      expect(q('bulk-failed')?.textContent).toContain('current: DRAFT');
      const reloadsBefore = overviewCalls().length;
      await click('bulk-done');
      expect(q('bulk-assign-dialog')).toBeNull();
      expect(q('admin-list-banner')?.textContent).toContain('Assigned Outside Counsel to 1 disclosure');
      expect(q('bulk-bar')).toBeNull();
      expect(overviewCalls().length).toBe(reloadsBefore + 1);
    });

    it('keeps the dialog open with the message when the server refuses the whole request', async () => {
      install((url, init) => (url.endsWith('bulk-legal-assignment') && init?.method === 'POST' ? json({ detail: 'Not allowed.' }, 403) : adminRoutes(url)));
      await render(<AdminDisclosuresPage />);
      await click('case-select-page');
      await click('bulk-open');
      await click('bulk-review-btn');
      await click('bulk-confirm-btn');
      expect(q('bulk-error')?.textContent).toBe('Not allowed.');
      expect(q('bulk-result')).toBeNull();
    });

    it('says so when there is no active officer of the chosen type', async () => {
      install((url) => (url.startsWith('/api/bff/admin/users') ? json({ users: [OFFICERS[0]] }) : adminRoutes(url)));
      await render(<AdminDisclosuresPage />);
      await click('case-select-page');
      await click('bulk-open');
      await click('bulk-type-EXTERNAL');
      expect(q('bulk-no-officers')).not.toBeNull();
      expect((q('bulk-review-btn') as HTMLButtonElement).disabled).toBe(true);
    });
  });

  describe('Legal list', () => {
    it('shows only the officer’s cases with stage tabs, no handler filter and no selection', async () => {
      install((url) => (url.startsWith('/api/bff/case-overview')
        ? json(overview([item(2, { patentApplicationId: 'p2', currentStage: 'FER' })], { FER: 1 }))
        : undefined), LEGAL);
      await render(<LegalPatentCasesPage />);
      expect(q('case-open-d0000002-0000-4000-8000-000000000000')?.getAttribute('href')).toBe('/legal/patents/p2');
      expect(q('stage-tab-AWAITING_ASSIGNMENT')).toBeNull();
      expect(q('stage-count-FER')?.textContent).toBe('1');
      expect(q('case-handler-filter')).toBeNull();
      expect(q('case-select-page')).toBeNull();
      await click('stage-tab-FER');
      expect(overviewCalls().at(-1)!.url).toContain('stage=FER');
    });

    it('shows a first-use message when no case is assigned', async () => {
      install((url) => (url.startsWith('/api/bff/case-overview') ? json(overview([], {})) : undefined), LEGAL);
      await render(<LegalPatentCasesPage />);
      expect(q('case-empty')?.textContent).toContain('No cases are assigned to you yet');
    });
  });
});
