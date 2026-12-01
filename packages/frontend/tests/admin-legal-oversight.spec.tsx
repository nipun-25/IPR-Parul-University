import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import AdminPatentsPage from '../src/app/admin/patents/page';
import AdminLegalPage from '../src/app/admin/legal/page';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pushMock = vi.fn();
const mockRouter = {
  push: pushMock,
  replace: vi.fn(),
  prefetch: vi.fn(),
  back: vi.fn()
};

vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/admin/patents'
}));

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 40));

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto =
    el instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('Task 2B-3B — Admin Legal & Patent Oversight UI', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    pushMock.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
    vi.restoreAllMocks();
  });

  it('redirects non-Administrator users to /unauthorized on /admin/patents and /admin/legal', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          authenticated: true,
          user: { id: 'u1', email: 'legal@paruluniversity.ac.in', fullName: 'Legal', activeRoles: ['Legal'] }
        })
      })
    );

    await act(async () => {
      root = createRoot(container);
      root.render(<AdminPatentsPage />);
      await flushPromises();
    });
    expect(pushMock).toHaveBeenCalledWith('/unauthorized');

    pushMock.mockClear();
    await act(async () => {
      root?.render(<AdminLegalPage />);
      await flushPromises();
    });
    expect(pushMock).toHaveBeenCalledWith('/unauthorized');
  });

  it('renders disclosures, assigns Internal or External Legal from a filtered list with confirmation, and performs takeover', async () => {
    const discId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const legalId = '22222222-2222-4222-8222-222222222222';
    const externalLegalId = '33333333-3333-4333-8333-333333333333';
    const calls: Array<{ url: string; method: string; body?: unknown; csrf?: string }> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method || 'GET';
      const headers = (init?.headers || {}) as Record<string, string>;
      if (method !== 'GET') {
        calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined, csrf: headers['X-CSRF-Token'] });
      }

      if (url.endsWith('/api/v1/auth/session')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            authenticated: true,
            csrfToken: 'admin-csrf-123',
            user: { id: 'admin-1', email: 'admin@paruluniversity.ac.in', fullName: 'IPR Admin', activeRoles: ['Administrator'] }
          })
        } as Response;
      }
      if (url === '/api/bff/disclosures') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            disclosures: [
              {
                id: discId,
                trackingNumber: 'IPR-202611001-XYZ',
                title: 'Smart Grid Controller',
                status: 'SUBMITTED',
                reviewStatus: 'RECOMMENDED',
                legalClearanceStatus: 'PENDING',
                createdAt: '2026-11-30T08:00:00Z'
              }
            ]
          })
        } as Response;
      }
      if (url.startsWith('/api/bff/patents')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, applications: [], pagination: { limit: 50, offset: 0, totalCount: 0 } })
        } as Response;
      }
      if (url.startsWith('/api/bff/admin/users')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            users: [
              {
                id: legalId,
                email: 'legal.internal@paruluniversity.ac.in',
                fullName: 'Internal Counsel',
                roles: ['Legal'],
                legalClassification: 'INTERNAL',
                status: 'ACTIVE',
                mustChangePassword: false,
                createdAt: '2026-11-29T00:00:00Z',
                updatedAt: '2026-11-29T00:00:00Z'
              },
              {
                id: externalLegalId,
                email: 'counsel@lawfirm.com',
                fullName: 'Outside Counsel',
                roles: ['Legal'],
                legalClassification: 'EXTERNAL',
                status: 'ACTIVE',
                mustChangePassword: false,
                createdAt: '2026-11-29T00:00:00Z',
                updatedAt: '2026-11-29T00:00:00Z'
              }
            ]
          })
        } as Response;
      }
      if (url.endsWith('/legal-assignment-history')) {
        return { ok: true, status: 200, json: async () => ({ success: true, history: [] }) } as Response;
      }
      return { ok: true, status: 200, json: async () => ({ success: true }) } as Response;
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root = createRoot(container);
      root.render(<AdminPatentsPage />);
      await flushPromises();
    });

    expect(container.textContent).toContain('Smart Grid Controller');

    // No separate Legal clearance step any more (Cell Review replaces it); View opens the detail page.
    expect(container.querySelector(`[data-testid="clearance-legal-${discId}"]`)).toBeNull();
    expect(container.querySelector(`[data-testid="view-disclosure-${discId}"]`)).not.toBeNull();
    expect(container.querySelector(`[data-testid="disclosure-stage-${discId}"]`)?.textContent).toContain('Awaiting Legal assignment');

    // 1. Assign Legal: choose Internal first -> only Internal officers are listed
    await act(async () => {
      (container.querySelector(`[data-testid="assign-legal-${discId}"]`) as HTMLButtonElement).click();
      await flushPromises();
    });
    const officerOptions = () => Array.from((container.querySelector('[data-testid="assign-officer-select"]') as HTMLSelectElement).options).map((o) => o.textContent);
    expect(officerOptions()).toEqual(['Internal Counsel — legal.internal@paruluniversity.ac.in']);
    await act(async () => {
      (container.querySelector('[data-testid="assign-type-EXTERNAL"]') as HTMLButtonElement).click();
      await flushPromises();
    });
    expect(officerOptions()).toEqual(['Outside Counsel — counsel@lawfirm.com']);
    await act(async () => {
      (container.querySelector('[data-testid="assign-type-INTERNAL"]') as HTMLButtonElement).click();
      await flushPromises();
    });
    await act(async () => {
      (container.querySelector('[data-testid="assign-review-btn"]') as HTMLButtonElement).click();
      await flushPromises();
    });
    expect(container.querySelector('[data-testid="assign-confirm-box"]')).not.toBeNull();
    await act(async () => {
      (container.querySelector('[data-testid="assign-confirm-btn"]') as HTMLButtonElement).click();
      await flushPromises();
    });

    expect(calls[0]).toEqual({
      url: `/api/bff/disclosures/${discId}/legal-assignment`,
      method: 'POST',
      csrf: 'admin-csrf-123',
      body: { assignedUserId: legalId, assignmentType: 'INTERNAL_LEGAL', notes: undefined }
    });

    // 2. Administrator Takeover
    await act(async () => {
      (container.querySelector(`[data-testid="takeover-legal-${discId}"]`) as HTMLButtonElement).click();
      await flushPromises();
    });
    await act(async () => {
      (container.querySelector('[data-testid="assign-review-btn"]') as HTMLButtonElement).click();
      await flushPromises();
    });
    await act(async () => {
      (container.querySelector('[data-testid="assign-confirm-btn"]') as HTMLButtonElement).click();
      await flushPromises();
    });
    expect(calls[1].url).toBe(`/api/bff/disclosures/${discId}/legal-takeover`);
    expect(calls[1].csrf).toBe('admin-csrf-123');

  });
});
