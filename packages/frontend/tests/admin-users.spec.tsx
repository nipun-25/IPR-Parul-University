import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import AdminUsersPage from '../src/app/admin/users/page';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pushMock = vi.fn();
const replaceMock = vi.fn();
const mockRouter = {
  push: pushMock,
  replace: replaceMock,
  prefetch: vi.fn(),
  back: vi.fn(),
};

vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/admin/users',
}));

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 40));

function setInputValue(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

const SAMPLE_USERS = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'legal.internal@paruluniversity.ac.in',
    fullName: 'Internal Counsel',
    roles: ['Legal'],
    legalClassification: 'INTERNAL',
    status: 'ACTIVE',
    mustChangePassword: true,
    createdAt: '2026-11-30T08:00:00Z',
    updatedAt: '2026-11-30T08:00:00Z',
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    email: 'counsel@externalfirm.com',
    fullName: 'External Counsel',
    roles: ['Legal'],
    legalClassification: 'EXTERNAL',
    status: 'ACTIVE',
    mustChangePassword: false,
    createdAt: '2026-11-29T08:00:00Z',
    updatedAt: '2026-11-29T08:00:00Z',
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    email: 'student.one@paruluniversity.ac.in',
    fullName: 'Student One',
    roles: ['Student'],
    legalClassification: null,
    status: 'ACTIVE',
    mustChangePassword: false,
    createdAt: '2026-11-28T08:00:00Z',
    updatedAt: '2026-11-28T08:00:00Z',
  },
];

function mockAdminSessionAndUsers(
  usersImpl?: (url: string, init?: RequestInit) => Promise<Response>
) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.endsWith('/api/v1/auth/session')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          authenticated: true,
          csrfToken: 'test-csrf-token',
          user: {
            id: 'admin-1',
            email: 'admin@paruluniversity.ac.in',
            fullName: 'IPR Admin',
            activeRoles: ['Administrator'],
          },
        }),
      } as Response;
    }
    if (usersImpl) {
      return usersImpl(url, init);
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        users: SAMPLE_USERS,
        pagination: { limit: 10, offset: 0, totalCount: SAMPLE_USERS.length },
      }),
    } as Response;
  });
}

describe('AdminUsersPage (Task 2B-1)', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    pushMock.mockClear();
    replaceMock.mockClear();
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

  it('redirects unauthenticated users to /login', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ authenticated: false }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root = createRoot(container);
      root.render(<AdminUsersPage />);
      await flushPromises();
    });

    expect(pushMock).toHaveBeenCalledWith('/login');
  });

  it('redirects non-Administrator users to /unauthorized without fetching admin directory', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        authenticated: true,
        user: {
          id: 'student-1',
          email: 'student@paruluniversity.ac.in',
          fullName: 'Student User',
          activeRoles: ['Student'],
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root = createRoot(container);
      root.render(<AdminUsersPage />);
      await flushPromises();
    });

    expect(pushMock).toHaveBeenCalledWith('/unauthorized');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('renders real user directory with role, classification, and password-change badges', async () => {
    const fetchMock = mockAdminSessionAndUsers();
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root = createRoot(container);
      root.render(<AdminUsersPage />);
      await flushPromises();
    });

    expect(container.textContent).toContain('Internal Counsel');
    expect(container.textContent).toContain('External Counsel');
    expect(container.textContent).toContain('Student One');
    expect(container.textContent).toContain('INTERNAL');
    expect(container.textContent).toContain('EXTERNAL');
    expect(container.textContent).toContain('Password Reset Pending');
    expect(container.querySelector('[data-testid="users-total-count"]')?.textContent).toContain('3');
  });

  it('renders empty state when backend returns 0 users', async () => {
    const fetchMock = mockAdminSessionAndUsers(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        users: [],
        pagination: { limit: 25, offset: 0, totalCount: 0 },
      }),
    }) as Response);
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root = createRoot(container);
      root.render(<AdminUsersPage />);
      await flushPromises();
    });

    expect(container.querySelector('[data-testid="users-empty"]')).not.toBeNull();
  });

  it('renders error state when GET /api/bff/admin/users fails', async () => {
    const fetchMock = mockAdminSessionAndUsers(async () => ({
      ok: false,
      status: 500,
      json: async () => ({ detail: 'Gateway unavailable' }),
    }) as Response);
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root = createRoot(container);
      root.render(<AdminUsersPage />);
      await flushPromises();
    });

    const errBox = container.querySelector('[data-testid="users-load-error"]');
    expect(errBox).not.toBeNull();
    expect(errBox?.textContent).toContain('Gateway unavailable');
  });

  it('supports server-side search, role filter, Legal classification sub-filter, and pagination', async () => {
    const requestedUrls: string[] = [];
    const fetchMock = mockAdminSessionAndUsers(async (url) => {
      requestedUrls.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          users: SAMPLE_USERS,
          pagination: { limit: 10, offset: url.includes('offset=10') ? 10 : 0, totalCount: 40 },
        }),
      } as Response;
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root = createRoot(container);
      root.render(<AdminUsersPage />);
      await flushPromises();
    });

    // Search
    const searchInput = container.querySelector('[data-testid="user-search-input"]') as HTMLInputElement;
    const searchBtn = container.querySelector('[data-testid="user-search-submit"]') as HTMLButtonElement;
    await act(async () => {
      setInputValue(searchInput, 'counsel');
      searchBtn.click();
      await flushPromises();
    });
    expect(requestedUrls.some((u) => u.includes('search=counsel'))).toBe(true);

    // Role filter -> Legal reveals classification filter
    const legalRoleBtn = container.querySelector('[data-testid="role-filter-Legal"]') as HTMLButtonElement;
    await act(async () => {
      legalRoleBtn.click();
      await flushPromises();
    });
    expect(requestedUrls.some((u) => u.includes('role=Legal'))).toBe(true);

    const classSelect = container.querySelector('[data-testid="classification-filter"]') as HTMLSelectElement;
    expect(classSelect).not.toBeNull();
    await act(async () => {
      setInputValue(classSelect, 'EXTERNAL');
      await flushPromises();
    });
    expect(requestedUrls.some((u) => u.includes('role=Legal') && u.includes('legalClassification=EXTERNAL'))).toBe(true);

    // Next page
    const nextBtn = container.querySelector('[data-testid="users-next-page"]') as HTMLButtonElement;
    await act(async () => {
      nextBtn.click();
      await flushPromises();
    });
    expect(requestedUrls.some((u) => u.includes('offset=10'))).toBe(true);
  });

  it('opens User Details dialog with safe account fields only', async () => {
    const fetchMock = mockAdminSessionAndUsers();
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root = createRoot(container);
      root.render(<AdminUsersPage />);
      await flushPromises();
    });

    const viewBtn = container.querySelector(`[data-testid="view-user-${SAMPLE_USERS[1].id}"]`) as HTMLButtonElement;
    await act(async () => {
      viewBtn.click();
      await flushPromises();
    });

    const dialog = container.querySelector('[data-testid="user-details-dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('External Counsel');
    expect(dialog?.textContent).toContain('counsel@externalfirm.com');
    expect(dialog?.textContent).toContain('EXTERNAL');
    expect(dialog?.textContent).not.toContain('passwordHash');
    expect(dialog?.textContent).not.toContain('$argon2id$');
  });

  it('provisions Internal Legal officer, clears password inputs, and refreshes directory', async () => {
    let listCalls = 0;
    let postBody: Record<string, unknown> | null = null;

    const fetchMock = mockAdminSessionAndUsers(async (url, init) => {
      if (init?.method === 'POST' && url === '/api/bff/admin/users') {
        postBody = JSON.parse(String(init.body));
        return {
          ok: true,
          status: 201,
          json: async () => ({
            success: true,
            user: {
              id: '44444444-4444-4444-8444-444444444444',
              email: 'new.internal@paruluniversity.ac.in',
              fullName: 'New Internal Legal',
              roles: ['Legal'],
              legalClassification: 'INTERNAL',
              status: 'ACTIVE',
              mustChangePassword: true,
              createdAt: '2026-11-30T10:00:00Z',
              updatedAt: '2026-11-30T10:00:00Z',
            },
          }),
        } as Response;
      }
      listCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          users: SAMPLE_USERS,
          pagination: { limit: 25, offset: 0, totalCount: SAMPLE_USERS.length },
        }),
      } as Response;
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root = createRoot(container);
      root.render(<AdminUsersPage />);
      await flushPromises();
    });

    const addBtn = container.querySelector('[data-testid="add-legal-officer-btn"]') as HTMLButtonElement;
    await act(async () => {
      addBtn.click();
      await flushPromises();
    });

    const nameInput = container.querySelector('[data-testid="prov-fullname-input"]') as HTMLInputElement;
    const emailInput = container.querySelector('[data-testid="prov-email-input"]') as HTMLInputElement;
    const pwdInput = container.querySelector('[data-testid="prov-password-input"]') as HTMLInputElement;
    const confirmInput = container.querySelector('[data-testid="prov-confirm-input"]') as HTMLInputElement;
    const submitBtn = container.querySelector('[data-testid="provision-submit-btn"]') as HTMLButtonElement;

    await act(async () => {
      setInputValue(nameInput, 'New Internal Legal');
      setInputValue(emailInput, 'new.internal@paruluniversity.ac.in');
      setInputValue(pwdInput, 'TempPass!2026');
      setInputValue(confirmInput, 'TempPass!2026');
    });

    await act(async () => {
      submitBtn.click();
      await flushPromises();
    });

    expect(postBody).toEqual({
      roles: ['Legal'],
      legalClassification: 'INTERNAL',
      fullName: 'New Internal Legal',
      email: 'new.internal@paruluniversity.ac.in',
      temporaryPassword: 'TempPass!2026',
    });
    expect(container.querySelector('[data-testid="provision-success-banner"]')?.textContent).toContain(
      'new.internal@paruluniversity.ac.in'
    );
    expect(listCalls).toBe(2);
    // Modal closed & password not rendered anywhere
    expect(container.querySelector('[data-testid="provision-legal-dialog"]')).toBeNull();
    expect(container.textContent).not.toContain('TempPass!2026');
  });

  it('provisions External Legal officer and validates mismatch / server errors cleanly', async () => {
    let postBody: Record<string, unknown> | null = null;
    const fetchMock = mockAdminSessionAndUsers(async (url, init) => {
      if (init?.method === 'POST' && url === '/api/bff/admin/users') {
        postBody = JSON.parse(String(init.body));
        if (postBody?.email === 'duplicate@externalfirm.com') {
          return {
            ok: false,
            status: 409,
            json: async () => ({ detail: 'An account with this email already exists.' }),
          } as Response;
        }
        return {
          ok: true,
          status: 201,
          json: async () => ({
            success: true,
            user: {
              id: '55555555-5555-4555-8555-555555555555',
              email: 'outside@externalfirm.com',
              fullName: 'Outside Counsel',
              roles: ['Legal'],
              legalClassification: 'EXTERNAL',
              status: 'ACTIVE',
              mustChangePassword: true,
              createdAt: '2026-11-30T10:00:00Z',
              updatedAt: '2026-11-30T10:00:00Z',
            },
          }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          users: SAMPLE_USERS,
          pagination: { limit: 25, offset: 0, totalCount: SAMPLE_USERS.length },
        }),
      } as Response;
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root = createRoot(container);
      root.render(<AdminUsersPage />);
      await flushPromises();
    });

    await act(async () => {
      (container.querySelector('[data-testid="add-legal-officer-btn"]') as HTMLButtonElement).click();
      await flushPromises();
    });

    const classSelect = container.querySelector('[data-testid="prov-classification-select"]') as HTMLSelectElement;
    const nameInput = container.querySelector('[data-testid="prov-fullname-input"]') as HTMLInputElement;
    const emailInput = container.querySelector('[data-testid="prov-email-input"]') as HTMLInputElement;
    const pwdInput = container.querySelector('[data-testid="prov-password-input"]') as HTMLInputElement;
    const confirmInput = container.querySelector('[data-testid="prov-confirm-input"]') as HTMLInputElement;
    const submitBtn = container.querySelector('[data-testid="provision-submit-btn"]') as HTMLButtonElement;

    // 1. Mismatch password check
    await act(async () => {
      setInputValue(classSelect, 'EXTERNAL');
      setInputValue(nameInput, 'Outside Counsel');
      setInputValue(emailInput, 'duplicate@externalfirm.com');
      setInputValue(pwdInput, 'TempPass!2026');
      setInputValue(confirmInput, 'Mismatch!2026');
      submitBtn.click();
      await flushPromises();
    });
    expect(container.querySelector('[data-testid="provision-error"]')?.textContent).toContain('do not match');
    expect(postBody).toBeNull();

    // 2. Duplicate email server error
    await act(async () => {
      setInputValue(confirmInput, 'TempPass!2026');
      submitBtn.click();
      await flushPromises();
    });
    expect(container.querySelector('[data-testid="provision-error"]')?.textContent).toContain('already exists');

    // 3. Valid External Legal submission
    await act(async () => {
      setInputValue(emailInput, 'outside@externalfirm.com');
      submitBtn.click();
      await flushPromises();
    });
    expect(postBody).toEqual({
      roles: ['Legal'],
      legalClassification: 'EXTERNAL',
      fullName: 'Outside Counsel',
      email: 'outside@externalfirm.com',
      temporaryPassword: 'TempPass!2026',
    });
    expect(container.querySelector('[data-testid="provision-success-banner"]')?.textContent).toContain(
      'outside@externalfirm.com'
    );
  });

  it('edits Legal classification and status with confirmation dialog, sends PATCH with CSRF token, and refreshes directory', async () => {
    let listCalls = 0;
    let patchBody: Record<string, unknown> | null = null;
    let patchHeaders: Record<string, string> | undefined;

    const fetchMock = mockAdminSessionAndUsers(async (url, init) => {
      if (init?.method === 'PATCH' && url === `/api/bff/admin/users/${SAMPLE_USERS[0].id}`) {
        patchBody = JSON.parse(String(init.body));
        patchHeaders = init.headers as Record<string, string>;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            user: {
              ...SAMPLE_USERS[0],
              legalClassification: 'EXTERNAL',
              status: 'DEACTIVATED',
            },
          }),
        } as Response;
      }
      listCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          users: SAMPLE_USERS,
          pagination: { limit: 10, offset: 0, totalCount: SAMPLE_USERS.length },
        }),
      } as Response;
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root = createRoot(container);
      root.render(<AdminUsersPage />);
      await flushPromises();
    });

    await act(async () => {
      (container.querySelector(`[data-testid="edit-user-${SAMPLE_USERS[0].id}"]`) as HTMLButtonElement).click();
      await flushPromises();
    });

    expect(container.querySelector('[data-testid="edit-user-dialog"]')).not.toBeNull();

    const classSelect = container.querySelector('[data-testid="edit-classification-select"]') as HTMLSelectElement;
    const statusSelect = container.querySelector('[data-testid="edit-status-select"]') as HTMLSelectElement;

    await act(async () => {
      setInputValue(classSelect, 'EXTERNAL');
      setInputValue(statusSelect, 'DEACTIVATED');
      (container.querySelector('[data-testid="edit-submit-btn"]') as HTMLButtonElement).click();
      await flushPromises();
    });

    // Confirmation step must appear before PATCH is sent
    expect(container.querySelector('[data-testid="edit-confirm-box"]')).not.toBeNull();
    expect(patchBody).toBeNull();

    await act(async () => {
      (container.querySelector('[data-testid="edit-confirm-submit-btn"]') as HTMLButtonElement).click();
      await flushPromises();
    });

    expect(patchHeaders?.['X-CSRF-Token']).toBe('test-csrf-token');
    expect(patchBody).toEqual({
      roles: ['Legal'],
      legalClassification: 'EXTERNAL',
      status: 'DEACTIVATED',
    });
    expect(container.querySelector('[data-testid="user-update-success-banner"]')?.textContent).toContain(
      SAMPLE_USERS[0].email
    );
    expect(listCalls).toBe(2);
    expect(container.querySelector('[data-testid="edit-user-dialog"]')).toBeNull();
  });

  it('prevents self-deactivation / self-demotion on current Administrator and surfaces server 403 errors cleanly', async () => {
    const adminRow = {
      id: 'admin-1',
      email: 'admin@paruluniversity.ac.in',
      fullName: 'IPR Admin',
      roles: ['Administrator'],
      legalClassification: null,
      status: 'ACTIVE',
      mustChangePassword: false,
      createdAt: '2026-11-27T08:00:00Z',
      updatedAt: '2026-11-27T08:00:00Z',
    };
    let patchCalls = 0;

    const fetchMock = mockAdminSessionAndUsers(async (_url, init) => {
      if (init?.method === 'PATCH') {
        patchCalls += 1;
        return {
          ok: false,
          status: 403,
          json: async () => ({ detail: 'Cannot remove or deactivate the last active Administrator account' }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          users: [adminRow, ...SAMPLE_USERS],
          pagination: { limit: 10, offset: 0, totalCount: 4 },
        }),
      } as Response;
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root = createRoot(container);
      root.render(<AdminUsersPage />);
      await flushPromises();
    });

    // 1. Self-deactivation blocked client-side
    await act(async () => {
      (container.querySelector('[data-testid="edit-user-admin-1"]') as HTMLButtonElement).click();
      await flushPromises();
    });
    await act(async () => {
      setInputValue(container.querySelector('[data-testid="edit-status-select"]') as HTMLSelectElement, 'DEACTIVATED');
      (container.querySelector('[data-testid="edit-submit-btn"]') as HTMLButtonElement).click();
      await flushPromises();
    });
    expect(container.querySelector('[data-testid="edit-user-error"]')?.textContent).toContain('cannot suspend or deactivate your own');
    expect(patchCalls).toBe(0);

    // 2. Role change from Legal -> Faculty sends legalClassification: null and handles 403 error
    await act(async () => {
      (container.querySelector('button[aria-label="Close edit user dialog"]') as HTMLButtonElement).click();
      await flushPromises();
    });
    await act(async () => {
      (container.querySelector(`[data-testid="edit-user-${SAMPLE_USERS[0].id}"]`) as HTMLButtonElement).click();
      await flushPromises();
    });
    await act(async () => {
      setInputValue(container.querySelector('[data-testid="edit-role-select"]') as HTMLSelectElement, 'Faculty');
      (container.querySelector('[data-testid="edit-submit-btn"]') as HTMLButtonElement).click();
      await flushPromises();
    });
    expect(container.querySelector('[data-testid="edit-classification-select"]')).toBeNull();
    await act(async () => {
      (container.querySelector('[data-testid="edit-confirm-submit-btn"]') as HTMLButtonElement).click();
      await flushPromises();
    });
    expect(patchCalls).toBe(1);
    expect(container.querySelector('[data-testid="edit-user-error"]')?.textContent).toContain('last active Administrator');
  });
});
