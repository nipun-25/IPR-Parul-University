import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import StudentDisclosuresPage from '../src/app/student/disclosures/page';
import FacultyDisclosuresPage from '../src/app/faculty/disclosures/page';
import { MOCK_DISCLOSURES } from '../src/data/mock-portal-data';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => '/'
}));

const flush = () => new Promise((resolve) => setTimeout(resolve, 20));

const SESSION = {
  authenticated: true,
  user: { id: 'u-1', fullName: 'Real Person', email: 'real@example.edu', activeRoles: ['STUDENT'] },
  csrfToken: 'csrf'
};

const ROWS = [
  {
    id: 'draft-1',
    trackingNumber: null,
    title: 'Real Draft Invention',
    status: 'DRAFT',
    primaryInventorId: 'u-1',
    assignedReviewerId: null,
    reviewStatus: 'NOT_ASSIGNED',
    legalClearanceStatus: 'PENDING',
    createdAt: '2026-11-02T10:00:00.000Z',
    updatedAt: '2026-11-03T10:00:00.000Z'
  },
  {
    id: 'sub-1',
    trackingNumber: 'IPR-2026-0042',
    title: 'Real Submitted Invention',
    status: 'SUBMITTED',
    primaryInventorId: 'u-1',
    assignedReviewerId: null,
    reviewStatus: 'NOT_ASSIGNED',
    legalClearanceStatus: 'CLEARED',
    createdAt: '2026-10-01T10:00:00.000Z',
    updatedAt: '2026-10-05T10:00:00.000Z'
  }
];

function jsonResponse(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body } as Response;
}

function stubFetch(handler: (url: string) => Response | Promise<Response>) {
  const fn = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => handler(String(input)));
  vi.stubGlobal('fetch', fn);
  return fn;
}

const PAGES = [
  { role: 'student', Page: StudentDisclosuresPage },
  { role: 'faculty', Page: FacultyDisclosuresPage }
] as const;

describe.each(PAGES)('$role My disclosures list', ({ role, Page }) => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  async function render() {
    await act(async () => {
      root = createRoot(container);
      root.render(<Page />);
    });
    await act(async () => {
      await flush();
    });
  }

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders real rows from the BFF using same-origin calls only', async () => {
    const fetchMock = stubFetch((url) => {
      if (url === '/api/bff/auth/session') return jsonResponse(SESSION);
      if (url === '/api/bff/disclosures') return jsonResponse({ success: true, disclosures: ROWS });
      return jsonResponse({}, false, 404);
    });

    await render();

    const text = container.textContent || '';
    expect(text).toContain('Real Draft Invention');
    expect(text).toContain('Real Submitted Invention');
    expect(text).toContain('IPR-2026-0042');
    expect(text).toContain('Draft');
    expect(text).toContain('CLEARED');
    expect(text).toContain('05 Oct 2026');

    const calls = fetchMock.mock.calls;
    const urls = calls.map((c) => String(c[0]));
    expect(urls).toContain('/api/bff/auth/session');
    expect(urls).toContain('/api/bff/disclosures');
    for (const u of urls) expect(u.startsWith('/api/bff/')).toBe(true);
    for (const c of calls) expect(c[1]?.credentials).toBe('include');

    for (const mock of MOCK_DISCLOSURES) expect(text).not.toContain(mock.title);
  });

  it('links drafts to the role edit form and submitted rows to the live workspace', async () => {
    stubFetch((url) => {
      if (url === '/api/bff/auth/session') return jsonResponse(SESSION);
      return jsonResponse({ success: true, disclosures: ROWS });
    });

    await render();

    const hrefs = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(hrefs).toContain(`/${role}/disclosures/draft-1/edit`);
    expect(hrefs).toContain('/disclosures/sub-1');
    expect(hrefs).not.toContain(`/${role}/disclosures/sub-1`);
    expect(hrefs).not.toContain('/disclosures/draft-1');
  });

  it('shows an error state and no mock rows when the list request fails', async () => {
    stubFetch((url) => {
      if (url === '/api/bff/auth/session') return jsonResponse(SESSION);
      return jsonResponse({ detail: 'Backend unavailable' }, false, 502);
    });

    await render();

    const text = container.textContent || '';
    expect(text).toContain('Backend unavailable');
    expect(text).not.toContain('Tracking No.');
    for (const mock of MOCK_DISCLOSURES) {
      expect(text).not.toContain(mock.title);
      expect(text).not.toContain(mock.trackingNumber);
    }
  });

  it('shows an error state and no mock rows on a network failure', async () => {
    stubFetch(() => {
      throw new Error('offline');
    });

    await render();

    const text = container.textContent || '';
    expect(text).toContain('Network error while loading your disclosures');
    for (const mock of MOCK_DISCLOSURES) expect(text).not.toContain(mock.title);
  });

  it('shows a sign-in prompt and skips the list call when unauthenticated', async () => {
    const fetchMock = stubFetch(() => jsonResponse({ authenticated: false }, false, 401));

    await render();

    expect(container.textContent).toContain('not signed in');
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).not.toContain('/api/bff/disclosures');
  });

  it('shows an empty state when the user has no disclosures', async () => {
    stubFetch((url) => {
      if (url === '/api/bff/auth/session') return jsonResponse(SESSION);
      return jsonResponse({ success: true, disclosures: [] });
    });

    await render();

    expect(container.textContent).toContain('You have not created any disclosures yet.');
  });
});
