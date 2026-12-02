import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pushMock = vi.fn();
const redirectMock = vi.fn((target: string) => {
  throw new Error(`NEXT_REDIRECT:${target}`);
});
const cookieGetMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: pushMock,
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn()
  }),
  redirect: (target: string) => redirectMock(target)
}));

vi.mock('next/headers', () => ({
  cookies: () => ({
    get: cookieGetMock
  })
}));

import HomePage from '../src/app/page';
import LoginPage from '../src/app/login/page';
import { PortalShell } from '../src/components/layout/PortalShell';
import { requirePortalRole } from '../src/server/auth/portal-session';
import { GET as bffGet } from '../src/app/api/bff/[...path]/route';

describe('Step 1 — Real Auth, Root Redirect, Role Protection, Logout & Fail-Closed BFF', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    pushMock.mockClear();
    redirectMock.mockClear();
    cookieGetMock.mockReset();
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
    vi.unstubAllEnvs();
  });

  it('shows the public landing page to unauthenticated root / requests instead of redirecting', async () => {
    cookieGetMock.mockReturnValue(undefined);
    const page = await HomePage();
    expect((page as { type: { name: string } }).type.name).toBe('LandingPage');
  });

  it('redirects authenticated root / requests to the user active role dashboard', async () => {
    const token = 'a'.repeat(64);
    cookieGetMock.mockReturnValue({ value: token });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        authenticated: true,
        sessionId: 'sess-1',
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        user: {
          id: '11111111-1111-4111-8111-111111111111',
          activeRoles: ['Faculty']
        }
      })
    }));

    await expect(HomePage()).rejects.toThrow('NEXT_REDIRECT:/faculty/dashboard');
  });

  it('requirePortalRole blocks unauthenticated (/login) and wrong-role (/unauthorized) access', async () => {
    cookieGetMock.mockReturnValue(undefined);
    await expect(requirePortalRole('Administrator')).rejects.toThrow('NEXT_REDIRECT:/login');

    cookieGetMock.mockReturnValue({ value: 'b'.repeat(64) });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        authenticated: true,
        sessionId: 'sess-2',
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        user: {
          id: '22222222-2222-4222-8222-222222222222',
          activeRoles: ['Student']
        }
      })
    }));

    await expect(requirePortalRole('Administrator')).rejects.toThrow('NEXT_REDIRECT:/unauthorized');
    const okSession = await requirePortalRole('Student');
    expect(okSession.roles).toEqual(['Student']);
  });

  it('LoginPage redirects Faculty to /faculty/dashboard, handles multi-role selection, zero roles, and invalid credentials', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/v1/auth/csrf')) {
        return { ok: true, status: 200, json: async () => ({ csrfToken: 'csrf-tok' }) };
      }
      if (url.includes('/api/v1/auth/login')) {
        const body = JSON.parse(String(init?.body || '{}'));
        if (body.password === 'wrong') {
          return { ok: false, status: 401, json: async () => ({ detail: 'Invalid institutional email or password.' }) };
        }
        if (body.email.startsWith('multi')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              success: true,
              user: { fullName: 'Multi User', email: body.email, activeRoles: ['Faculty', 'Reviewer'] }
            })
          };
        }
        if (body.email.startsWith('norole')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              success: true,
              user: { fullName: 'No Role User', email: body.email, activeRoles: [] }
            })
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            user: { fullName: 'Faculty User', email: body.email, activeRoles: ['Faculty'] }
          })
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root = createRoot(container);
      root.render(<LoginPage />);
    });

    // Show/hide password toggle
    const pwdInput = container.querySelector('[data-testid="password-input"]') as HTMLInputElement;
    const toggleBtn = container.querySelector('[data-testid="toggle-password-visibility"]') as HTMLButtonElement;
    expect(pwdInput.type).toBe('password');
    await act(async () => { toggleBtn.click(); });
    expect(pwdInput.type).toBe('text');

    const fillAndSubmit = async (emailVal: string, pwdVal: string) => {
      const emailEl = container.querySelector('[data-testid="email-input"]') as HTMLInputElement;
      const pwdEl = container.querySelector('[data-testid="password-input"]') as HTMLInputElement;
      const formEl = container.querySelector('[data-testid="login-form"]') as HTMLFormElement;
      await act(async () => {
        emailEl.value = emailVal;
        (emailEl as unknown as { _valueTracker?: { setValue: (v: string) => void } })._valueTracker?.setValue('');
        emailEl.dispatchEvent(new Event('change', { bubbles: true }));
        pwdEl.value = pwdVal;
        (pwdEl as unknown as { _valueTracker?: { setValue: (v: string) => void } })._valueTracker?.setValue('');
        pwdEl.dispatchEvent(new Event('change', { bubbles: true }));
        formEl.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
    };

    // Invalid credentials
    await fillAndSubmit('faculty@paruluniversity.ac.in', 'wrong');
    expect(container.querySelector('[data-testid="status-error"]')?.textContent).toContain('Invalid');

    // Zero active roles
    await fillAndSubmit('norole@paruluniversity.ac.in', 'ValidPass123!');
    expect(container.querySelector('[data-testid="status-error"]')?.textContent).toContain('no active portal roles');

    // Single Faculty role -> /faculty/dashboard
    await fillAndSubmit('faculty@paruluniversity.ac.in', 'ValidPass123!');
    expect(pushMock).toHaveBeenCalledWith('/faculty/dashboard');

    // Remount for multi-role test
    await act(async () => {
      root?.unmount();
      root = createRoot(container);
      root.render(<LoginPage />);
    });
    await fillAndSubmit('multi@paruluniversity.ac.in', 'ValidPass123!');
    expect(container.querySelector('[data-testid="role-selection"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="select-role-Faculty"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="select-role-Reviewer"]')).not.toBeNull();
  });

  it('PortalShell logout calls backend /api/v1/auth/logout with CSRF token before redirecting', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/api/v1/auth/csrf')) {
        return { ok: true, json: async () => ({ csrfToken: 'logout-csrf' }) };
      }
      if (url.includes('/api/v1/auth/logout')) {
        return { ok: true, json: async () => ({ success: true }) };
      }
      return { ok: false };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root = createRoot(container);
      root.render(
        <PortalShell role="Student" currentPath="/student/dashboard" title="Test" isBackendConnected>
          <div>Content</div>
        </PortalShell>
      );
    });

    const logoutBtn = container.querySelector('[data-testid="shell-logout-button"]') as HTMLButtonElement;
    await act(async () => {
      logoutBtn.click();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/auth/logout'),
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        headers: expect.objectContaining({ 'X-CSRF-Token': 'logout-csrf' })
      })
    );
    expect(pushMock).toHaveBeenCalledWith('/login');
  });

  it('BFF route fails closed (503 CONFIGURATION_ERROR) when secrets are missing', async () => {
    vi.stubEnv('BFF_SHARED_SECRET', '');
    vi.stubEnv('CSRF_SECRET', '');
    const req = new Request('http://localhost:3000/api/bff/disclosures', { method: 'GET' }) as never;
    const res = await bffGet(req, { params: { path: ['disclosures'] } });
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe('CONFIGURATION_ERROR');
  });

  it('auth runtime files do not import mock-portal-data or mock-session-provider', () => {
    const srcRoot = path.resolve(__dirname, '../src');
    const runtimeAuthFiles = [
      'app/page.tsx',
      'app/login/page.tsx',
      'app/api/bff/[...path]/route.ts',
      'components/layout/PortalShell.tsx',
      'server/auth/portal-session.ts',
      'server/session/cookie-session-provider.ts'
    ];
    for (const rel of runtimeAuthFiles) {
      const content = fs.readFileSync(path.join(srcRoot, rel), 'utf8');
      expect(content).not.toContain('mock-portal-data');
      expect(content).not.toContain('mock-session-provider');
    }
  });
});
