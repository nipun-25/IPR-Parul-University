import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import StudentDisclosuresPage from '../src/app/student/disclosures/page';
import FacultyDisclosuresPage from '../src/app/faculty/disclosures/page';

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
    expect(text).toContain('Current Stage');
    expect(text).toContain('05 Oct 2026');

    const calls = fetchMock.mock.calls;
    const urls = calls.map((c) => String(c[0]));
    expect(urls).toContain('/api/bff/auth/session');
    expect(urls).toContain('/api/bff/disclosures');
    for (const u of urls) expect(u.startsWith('/api/bff/')).toBe(true);
    for (const c of calls) expect(c[1]?.credentials).toBe('include');

    for (const sample of SAMPLE_TITLES) expect(text).not.toContain(sample);
  });

  it('links drafts to the role edit form and submitted rows to the role tracking page', async () => {
    stubFetch((url) => {
      if (url === '/api/bff/auth/session') return jsonResponse(SESSION);
      return jsonResponse({ success: true, disclosures: ROWS });
    });

    await render();

    const hrefs = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(hrefs).toContain(`/${role}/disclosures/draft-1/edit`);
    expect(hrefs).toContain(`/${role}/tracking`);
    expect(hrefs).not.toContain('/disclosures/sub-1');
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
    for (const sample of SAMPLE_TITLES) expect(text).not.toContain(sample);
  });

  it('shows an error state and no mock rows on a network failure', async () => {
    stubFetch(() => {
      throw new Error('offline');
    });

    await render();

    const text = container.textContent || '';
    expect(text).toContain('Network error while loading your disclosures');
    for (const sample of SAMPLE_TITLES) expect(text).not.toContain(sample);
  });

  it('shows a sign-in prompt and skips the list call when unauthenticated', async () => {
    const fetchMock = stubFetch(() => jsonResponse({ authenticated: false }, false, 401));

    await render();

    expect(container.textContent).toContain('not signed in');
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).not.toContain('/api/bff/disclosures');
  });

  /** Titles that once came from built-in sample data; none may ever appear. */
const SAMPLE_TITLES = ['Autonomous Drone', 'Smart Irrigation', 'Dr. Ramesh Patel'];

describe('delete a draft and withdraw a pending disclosure', () => {
    const REVISION_ROW = { ...ROWS[0], id: 'rev-1', title: 'Returned For Revision', trackingNumber: 'IPR-2026-0007' };
    const WITHDRAW_ROW = { ...ROWS[1], id: 'sub-2', title: 'Accepted Invention', trackingNumber: 'IPR-2026-0043' };

    function install(stage: string | null | undefined, extra: (url: string, init?: RequestInit) => Response | undefined = () => undefined) {
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const handled = extra(url, init);
        if (handled) return handled;
        if (url === '/api/bff/auth/session') return jsonResponse(SESSION);
        if (url === '/api/bff/tracking/mine') {
          return jsonResponse({ items: stage === undefined ? [] : [{ disclosureId: 'sub-1', currentStage: stage }, { disclosureId: 'sub-2', currentStage: 'DRAFTING' }] });
        }
        if (url === '/api/bff/disclosures') return jsonResponse({ success: true, disclosures: [ROWS[0], ROWS[1], REVISION_ROW, WITHDRAW_ROW] });
        return jsonResponse({}, false, 404);
      }));
    }
    const calls = () => (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls as Array<[string, RequestInit | undefined]>;
    const click = async (testId: string) => {
      await act(async () => { (container.querySelector(`[data-testid="${testId}"]`) as HTMLButtonElement).click(); });
      await act(async () => { await flush(); });
    };

    it('offers Delete only for a draft that was never submitted, and Withdraw only before the IPR Cell has accepted', async () => {
      install('CELL_REVIEW');
      await render();
      expect(container.querySelector('[data-testid="delete-draft-draft-1"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="delete-draft-rev-1"]')).toBeNull(); // already has a tracking number
      expect(container.querySelector('[data-testid="withdraw-draft-1"]')).toBeNull();
      expect(container.querySelector('[data-testid="withdraw-sub-1"]')).not.toBeNull(); // at Cell Review
      expect(container.querySelector('[data-testid="withdraw-rev-1"]')).not.toBeNull(); // returned for revision
      expect(container.querySelector('[data-testid="withdraw-sub-2"]')).toBeNull(); // accepted: at Drafting
    });

    it('also offers Withdraw while the case still waits for assignment (no stage yet)', async () => {
      install(null);
      await render();
      expect(container.querySelector('[data-testid="withdraw-sub-1"]')).not.toBeNull();
    });

    it('hides Withdraw for submitted cases when the stage could not be loaded', async () => {
      install(undefined);
      await render();
      expect(container.querySelector('[data-testid="withdraw-sub-1"]')).toBeNull();
      expect(container.querySelector('[data-testid="delete-draft-draft-1"]')).not.toBeNull();
    });

    it('deletes a draft after confirmation and removes the row', async () => {
      install('CELL_REVIEW', (url, init) => (url === '/api/bff/drafts/draft-1' && init?.method === 'DELETE' ? jsonResponse({ success: true, deleted: true }) : undefined));
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
      await render();
      await click('delete-draft-draft-1');
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining('cannot be undone'));
      const del = calls().find(([u]) => u === '/api/bff/drafts/draft-1');
      expect(del?.[1]).toMatchObject({ method: 'DELETE', credentials: 'include', headers: { 'X-CSRF-Token': 'csrf' } });
      expect(container.textContent).not.toContain('Real Draft Invention');
      expect(container.textContent).toContain('The draft and its uploaded files were deleted.');
    });

    it('does nothing when the delete is not confirmed', async () => {
      install('CELL_REVIEW');
      vi.spyOn(window, 'confirm').mockReturnValue(false);
      await render();
      await click('delete-draft-draft-1');
      expect(calls().some(([u]) => u === '/api/bff/drafts/draft-1')).toBe(false);
      expect(container.textContent).toContain('Real Draft Invention');
    });

    it('withdraws with the reason typed, then marks the row withdrawn and offers nothing more', async () => {
      install('CELL_REVIEW', (url, init) => (url === '/api/bff/disclosures/sub-1/withdraw' && init?.method === 'POST' ? jsonResponse({ success: true, withdrawn: true }) : undefined));
      vi.spyOn(window, 'prompt').mockReturnValue('  Filed elsewhere  ');
      await render();
      await click('withdraw-sub-1');
      const post = calls().find(([u]) => u === '/api/bff/disclosures/sub-1/withdraw');
      expect(post?.[1]).toMatchObject({ method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': 'csrf' } });
      expect(JSON.parse(String(post?.[1]?.body))).toEqual({ reason: 'Filed elsewhere' });
      expect(container.textContent).toContain('WITHDRAWN');
      expect(container.textContent).toContain('The disclosure was withdrawn.');
      expect(container.querySelector('[data-testid="withdraw-sub-1"]')).toBeNull();
    });

    it('withdraws without a reason when none is typed, and not at all when the prompt is cancelled', async () => {
      install('CELL_REVIEW', (url, init) => (url.endsWith('/withdraw') && init?.method === 'POST' ? jsonResponse({ success: true }) : undefined));
      const prompt = vi.spyOn(window, 'prompt').mockReturnValueOnce(null).mockReturnValueOnce('');
      await render();
      await click('withdraw-sub-1');
      expect(calls().some(([u]) => u.endsWith('/withdraw'))).toBe(false);
      await click('withdraw-sub-1');
      const post = calls().find(([u]) => u.endsWith('/withdraw'));
      expect(JSON.parse(String(post?.[1]?.body))).toEqual({});
      expect(prompt).toHaveBeenCalledTimes(2);
    });

    it('shows the server explanation and keeps the row when the withdrawal is refused', async () => {
      install('CELL_REVIEW', (url) => (url.endsWith('/withdraw') ? jsonResponse({ detail: 'The IPR Cell has already taken this case beyond Cell Review (DRAFTING).' }, false, 422) : undefined));
      vi.spyOn(window, 'prompt').mockReturnValue('');
      await render();
      await click('withdraw-sub-1');
      expect(container.textContent).toContain('already taken this case beyond Cell Review');
      expect(container.textContent).toContain('Real Submitted Invention');
      expect(container.querySelector('[data-testid="withdraw-sub-1"]')).not.toBeNull();
    });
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
