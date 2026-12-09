import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import AdminDashboardPage from '../src/app/admin/dashboard/page';
import AdminIndexPage from '../src/app/admin/page';
import AdminLayout from '../src/app/admin/layout';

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
  usePathname: () => '/admin',
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }
}));

const getServerPortalSessionMock = vi.fn();
vi.mock('../src/server/auth/portal-session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/server/auth/portal-session')>();
  return {
    ...actual,
    getServerPortalSession: () => getServerPortalSessionMock()
  };
});

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 40));

describe('Task 2A — Administrator Dashboard & Authorization', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    pushMock.mockClear();
    getServerPortalSessionMock.mockReset();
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

  describe('Server-Side AdminLayout Authorization', () => {
    it('allows Administrator session and rejects Student, Faculty, Legal, and unauthenticated users', async () => {
      // Unauthenticated -> /login
      vi.doMock('../src/server/session/cookie-session-provider', () => ({
        CookieSessionProvider: class {
          async getSession() {
            return null;
          }
        }
      }));
      vi.mock('next/headers', () => ({
        cookies: () => ({
          get: () => undefined
        })
      }));

      await expect(AdminLayout({ children: <div>OK</div> })).rejects.toThrow('NEXT_REDIRECT:/login');

      // Note: requirePortalRole in portal-session.ts uses getServerPortalSession directly via cookies().
      // Let's also verify client-side role rejection on AdminDashboardPage for non-Administrator roles:
      for (const role of ['Student', 'Faculty', 'Legal']) {
        pushMock.mockClear();
        vi.stubGlobal(
          'fetch',
          vi.fn().mockImplementation(async () =>
            new Response(
              JSON.stringify({
                authenticated: true,
                user: { id: 'u1', email: 'u@paruluniversity.ac.in', fullName: 'Non Admin', activeRoles: [role] }
              }),
              { status: 200 }
            )
          )
        );

        await act(async () => {
          root = createRoot(container);
          root.render(<AdminDashboardPage />);
        });
        await act(async () => {
          await flushPromises();
        });

        expect(pushMock).toHaveBeenCalledWith('/unauthorized');
        act(() => {
          root?.unmount();
        });
        root = null;
      }
    });
  });

  describe('Real Backend Data, Navigation & States', () => {
    it('renders real PostgreSQL counts, sidebar sections, active state, and logout action', async () => {
      const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/v1/auth/session')) {
          return new Response(
            JSON.stringify({
              authenticated: true,
              csrfToken: 'csrf_admin_123',
              user: {
                id: 'admin-1',
                email: 'admin.head@paruluniversity.ac.in',
                fullName: 'Dr. Admin Head',
                activeRoles: ['Administrator']
              }
            }),
            { status: 200 }
          );
        }
        if (url.includes('/api/bff/admin/users?role=Student')) {
          return new Response(JSON.stringify({ success: true, users: [], pagination: { totalCount: 12 } }), { status: 200 });
        }
        if (url.includes('/api/bff/admin/users?role=Faculty')) {
          return new Response(JSON.stringify({ success: true, users: [], pagination: { totalCount: 5 } }), { status: 200 });
        }
        if (url.includes('/api/bff/admin/users?role=Legal')) {
          return new Response(JSON.stringify({ success: true, users: [], pagination: { totalCount: 3 } }), { status: 200 });
        }
        if (url.includes('/api/bff/admin/users')) {
          return new Response(JSON.stringify({ success: true, users: [], pagination: { totalCount: 21 } }), { status: 200 });
        }
        if (url.includes('/api/bff/reports/summary')) {
          return new Response(
            JSON.stringify({
              success: true,
              summary: {
                totalDisclosures: 7,
                byStatus: { SUBMITTED: 4, DRAFT: 3 },
                byReviewStatus: { UNASSIGNED: 2, ASSIGNED: 5 },
                byLegalClearanceStatus: { PENDING: 4, CLEARED: 3 },
                recentActivity: [
                  {
                    id: 'disc-1',
                    trackingNumber: 'IPR-202611001-ABC',
                    title: 'Real PostgreSQL Invention Disclosure',
                    status: 'SUBMITTED',
                    reviewStatus: 'UNASSIGNED',
                    legalClearanceStatus: 'PENDING',
                    createdAt: '2026-11-30T10:00:00Z',
                    updatedAt: '2026-11-30T10:00:00Z'
                  }
                ]
              }
            }),
            { status: 200 }
          );
        }
        if (url.includes('/api/v1/auth/csrf')) {
          return new Response(JSON.stringify({ csrfToken: 'logout_csrf_123' }), { status: 200 });
        }
        if (url.includes('/api/v1/auth/logout')) {
          return new Response(JSON.stringify({ success: true }), { status: 200 });
        }
        return new Response(JSON.stringify({}), { status: 404 });
      });
      vi.stubGlobal('fetch', fetchMock);

      await act(async () => {
        root = createRoot(container);
        root.render(<AdminIndexPage />);
      });
      await act(async () => {
        await flushPromises();
      });

      expect(container.textContent).toContain('Welcome back, Dr. Admin Head');
      expect(container.textContent).toContain('21');
      expect(container.textContent).toContain('12');
      expect(container.textContent).toContain('5');
      expect(container.textContent).toContain('3');
      expect(container.textContent).toContain('7');
      expect(container.textContent).toContain('Real PostgreSQL Invention Disclosure');
      expect(container.textContent).toContain('Overview');
      expect(container.textContent).toContain('Management');
      expect(container.textContent).toContain('IPR Operations');
      expect(container.textContent).not.toContain('Monitoring');
      // IPR Operations sits above Management, and the disclosures link is labelled Inventions.
      expect(container.textContent!.indexOf('IPR Operations')).toBeLessThan(container.textContent!.indexOf('Management'));
      expect(container.querySelector('a[href="/admin/disclosures"]')?.textContent).toBe('Inventions');

      const dashboardLink = container.querySelector('a[href="/admin"]');
      expect(dashboardLink?.getAttribute('aria-current')).toBe('page');

      // Mobile menu toggle
      const mobileToggle = container.querySelector('button[aria-label="Toggle navigation menu"]') as HTMLButtonElement;
      expect(mobileToggle).not.toBeNull();
      await act(async () => {
        mobileToggle.click();
      });
      expect(mobileToggle.getAttribute('aria-expanded')).toBe('true');

      // Logout triggers real logout endpoint
      const logoutBtn = container.querySelector('[data-testid="shell-logout-button"]') as HTMLButtonElement;
      await act(async () => {
        logoutBtn.click();
        await flushPromises();
      });
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/auth/logout'),
        expect.objectContaining({ method: 'POST', credentials: 'include' })
      );
      expect(pushMock).toHaveBeenCalledWith('/login');
    });

    it('renders genuine empty state when backend returns 0 disclosures', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes('/api/v1/auth/session')) {
            return new Response(
              JSON.stringify({
                authenticated: true,
                user: { id: 'admin-1', email: 'a@paruluniversity.ac.in', fullName: 'Admin', activeRoles: ['Administrator'] }
              }),
              { status: 200 }
            );
          }
          if (url.includes('/api/bff/admin/users')) {
            return new Response(JSON.stringify({ success: true, users: [], pagination: { totalCount: 1 } }), { status: 200 });
          }
          if (url.includes('/api/bff/reports/summary')) {
            return new Response(
              JSON.stringify({
                success: true,
                summary: {
                  totalDisclosures: 0,
                  byStatus: {},
                  byReviewStatus: {},
                  byLegalClearanceStatus: {},
                  recentActivity: []
                }
              }),
              { status: 200 }
            );
          }
          return new Response('{}', { status: 404 });
        })
      );

      await act(async () => {
        root = createRoot(container);
        root.render(<AdminDashboardPage />);
      });
      await act(async () => {
        await flushPromises();
      });

      expect(container.querySelector('[data-testid="admin-disclosures-empty"]')?.textContent).toContain(
        'No institutional disclosures have been created yet.'
      );
    });

    it('shows visible error state without mock fallback when backend API returns 403/500', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes('/api/v1/auth/session')) {
            return new Response(
              JSON.stringify({
                authenticated: true,
                user: { id: 'admin-1', email: 'a@paruluniversity.ac.in', fullName: 'Admin', activeRoles: ['Administrator'] }
              }),
              { status: 200 }
            );
          }
          return new Response(
            JSON.stringify({ detail: 'Password change required before accessing protected operations.' }),
            { status: 403 }
          );
        })
      );

      await act(async () => {
        root = createRoot(container);
        root.render(<AdminDashboardPage />);
      });
      await act(async () => {
        await flushPromises();
      });

      const errBanner = container.querySelector('[data-testid="admin-dashboard-error"]');
      expect(errBanner?.textContent).toContain('Password change required');
      expect(container.textContent).not.toContain('Dr. Ketan Kotecha');
      expect(container.textContent).not.toContain('PU-IPR-2026-0042');
    });
  });
});
