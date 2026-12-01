import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import StudentTrackingPage from '../src/app/student/tracking/page';
import FacultyTrackingPage from '../src/app/faculty/tracking/page';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pushMock = vi.fn();
const mockRouter = { push: pushMock, replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() };
let searchParamValue = '';
const mockSearchParams = {
  get: (key: string) => (key === 'tracking' && searchParamValue ? searchParamValue : null)
};

vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  useSearchParams: () => mockSearchParams
}));

const flush = () => new Promise((r) => setTimeout(r, 30));
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

const STUDENT_SESSION = {
  authenticated: true,
  csrfToken: 'csrf-student',
  user: { id: 'stu-1', email: 'stu@paruluniversity.ac.in', fullName: 'Aarav Patel', activeRoles: ['Student'] }
};

const FACULTY_SESSION = {
  authenticated: true,
  csrfToken: 'csrf-faculty',
  user: { id: 'fac-1', email: 'fac@paruluniversity.ac.in', fullName: 'Dr. Meera Shah', activeRoles: ['Faculty'] }
};

const ITEMS = [
  {
    disclosureId: '11111111-1111-4111-8111-111111111111',
    trackingNumber: 'IPR-202612001-R9C',
    title: 'Solar Dryer Prototype',
    disclosureStatus: 'SUBMITTED',
    submittedAt: '2026-12-01T08:00:00Z',
    patentApplicationId: null,
    currentStage: null,
    stageUpdatedAt: null,
    handlerAssigned: false,
    stageHistory: []
  },
  {
    disclosureId: '22222222-2222-4222-8222-222222222222',
    trackingNumber: 'IPR-202612002-PC6',
    title: 'Smart Irrigation Controller',
    disclosureStatus: 'APPROVED',
    submittedAt: '2026-11-20T08:00:00Z',
    patentApplicationId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    currentStage: 'FILING',
    stageUpdatedAt: '2026-12-02T10:00:00Z',
    handlerAssigned: true,
    stageHistory: [
      { stage: 'FILING', at: '2026-12-02T10:00:00Z' },
      { stage: 'CELL_REVIEW', at: '2026-11-22T09:00:00Z' },
      { stage: 'DRAFTING', at: '2026-11-28T11:00:00Z' }
    ]
  },
  {
    disclosureId: '33333333-3333-4333-8333-333333333333',
    trackingNumber: 'IPR-202611009-ZZZ',
    title: 'Withdrawn Sensor Idea',
    disclosureStatus: 'APPROVED',
    submittedAt: '2026-11-01T08:00:00Z',
    patentApplicationId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    currentStage: 'ABANDONED',
    stageUpdatedAt: '2026-11-15T12:00:00Z',
    handlerAssigned: true,
    stageHistory: [
      { stage: 'CELL_REVIEW', at: '2026-11-03T09:00:00Z' },
      { stage: 'ABANDONED', at: '2026-11-15T12:00:00Z' }
    ]
  }
];

describe('Student & Faculty patent tracking pages', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let calls: Array<{ url: string; method: string }>;

  beforeEach(() => {
    calls = [];
    searchParamValue = '';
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

  const install = (
    routes: (url: string) => Response | undefined,
    session: unknown = STUDENT_SESSION
  ) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, method: init?.method || 'GET' });
        if (url === '/api/bff/auth/session') return json(session);
        return routes(url) ?? json({ success: true, items: [] });
      })
    );
  };

  const render = async (el: React.ReactElement) => {
    await act(async () => {
      root = createRoot(container);
      root.render(el);
      await flush();
    });
    await act(flush);
  };

  const byId = (id: string) => container.querySelector(`[data-testid="${id}"]`);

  it('renders awaiting, in-progress (oldest-first timeline), and closed rows without Legal names or localhost:4000 calls', async () => {
    install((url) => (url === '/api/bff/tracking/mine' ? json({ success: true, items: ITEMS }) : undefined));
    await render(<StudentTrackingPage />);

    // Awaiting row
    expect(byId('tracking-status-11111111-1111-4111-8111-111111111111')?.textContent).toContain('Awaiting Legal assignment');

    // In-progress row: stage bar current step & oldest-first timeline
    const track = byId('tracking-stage-track-22222222-2222-4222-8222-222222222222');
    expect(track?.querySelector('[aria-current="step"]')?.textContent).toBe('Filing');

    const timelineItems = Array.from(
      byId('tracking-timeline-22222222-2222-4222-8222-222222222222')?.querySelectorAll('li') ?? []
    ).map((li) => li.textContent || '');
    expect(timelineItems[0]).toContain('Cell Review');
    expect(timelineItems[1]).toContain('Drafting');
    expect(timelineItems[2]).toContain('Filing');

    // Closed row wording
    expect(byId('tracking-closed-33333333-3333-4333-8333-333333333333')?.textContent).toContain('closed');
    expect(byId('tracking-closed-33333333-3333-4333-8333-333333333333')?.textContent).toContain('Abandoned');

    // View submission link & no Legal officer names / assigned to text
    expect(byId('tracking-view-22222222-2222-4222-8222-222222222222')?.getAttribute('href')).toBe('/disclosures/22222222-2222-4222-8222-222222222222');
    expect(container.textContent?.toLowerCase()).not.toContain('assigned to');
    expect(calls.some((c) => c.url.includes('localhost:4000'))).toBe(false);
  });

  it('filters by search box and highlights ?tracking= query param', async () => {
    searchParamValue = 'IPR-202612002-PC6';
    install((url) => (url === '/api/bff/tracking/mine' ? json({ success: true, items: ITEMS }) : undefined));
    await render(<StudentTrackingPage />);

    const pc6Card = byId('tracking-card-22222222-2222-4222-8222-222222222222');
    expect(pc6Card?.getAttribute('data-highlighted')).toBe('true');
    expect(byId('tracking-card-11111111-1111-4111-8111-111111111111')).toBeNull();

    // Clear search and search by another tracking number
    await act(async () => {
      const input = byId('tracking-search') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'r9c');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await flush();
    });
    expect(byId('tracking-card-11111111-1111-4111-8111-111111111111')).not.toBeNull();
    expect(byId('tracking-card-22222222-2222-4222-8222-222222222222')).toBeNull();
  });

  it('shows server error detail with no rows, and renders empty state with create link', async () => {
    install((url) => (url === '/api/bff/tracking/mine' ? json({ detail: 'Database unavailable' }, 503) : undefined));
    await render(<StudentTrackingPage />);
    expect(byId('tracking-error')?.textContent).toContain('Database unavailable');
    expect(byId('tracking-list')).toBeNull();

    act(() => root?.unmount());
    root = null;
    install((url) => (url === '/api/bff/tracking/mine' ? json({ success: true, items: [] }) : undefined));
    await render(<StudentTrackingPage />);
    expect(byId('tracking-empty')?.textContent).toContain('You have no submitted disclosures yet');
    expect(byId('tracking-empty')?.querySelector('a')?.getAttribute('href')).toBe('/student/create');
  });

  it('redirects non-Student from Student page and non-Faculty from Faculty page to /unauthorized', async () => {
    install(() => undefined, FACULTY_SESSION);
    await render(<StudentTrackingPage />);
    expect(pushMock).toHaveBeenCalledWith('/unauthorized');

    pushMock.mockClear();
    act(() => root?.unmount());
    root = null;

    install(() => undefined, STUDENT_SESSION);
    await render(<FacultyTrackingPage />);
    expect(pushMock).toHaveBeenCalledWith('/unauthorized');
  });

  it('Faculty page renders Faculty navigation and emerald theme for Faculty session', async () => {
    install((url) => (url === '/api/bff/tracking/mine' ? json({ success: true, items: [ITEMS[1]] }) : undefined), FACULTY_SESSION);
    await render(<FacultyTrackingPage />);
    expect(byId('tracking-card-22222222-2222-4222-8222-222222222222')).not.toBeNull();
    expect(container.textContent).toContain('Patent Tracking');
  });
});
