import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import ChangePasswordPage from '../src/app/change-password/page';
import { GET as getSessionRoute } from '../src/app/api/bff/auth/session/route';
import { POST as postChangePasswordRoute } from '../src/app/api/bff/auth/change-password/route';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pushMock = vi.fn();
const replaceMock = vi.fn();
const mockRouter = {
  push: pushMock,
  replace: replaceMock,
  prefetch: vi.fn(),
  back: vi.fn()
};

vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }
}));

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 40));

function setInputValue(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('Mandatory First-Login Password Change Flow', () => {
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

  describe('BFF Session Route (/api/bff/auth/session)', () => {
    function makeMockReq(headersInit: Record<string, string>) {
      const map = new Map(Object.entries(headersInit).map(([k, v]) => [k.toLowerCase(), v]));
      return {
        headers: {
          get: (k: string) => map.get(k.toLowerCase()) ?? null
        }
      } as unknown as NextRequest;
    }

    function makeMockBackendRes(status: number, bodyObj: unknown, setCookies: string[] = []) {
      const jsonStr = JSON.stringify(bodyObj);
      return {
        ok: status >= 200 && status < 300,
        status,
        headers: {
          get: (k: string) => (k.toLowerCase() === 'set-cookie' ? setCookies[0] ?? null : k.toLowerCase() === 'content-type' ? 'application/json' : null),
          getSetCookie: () => setCookies
        },
        json: async () => bodyObj,
        arrayBuffer: async () => new TextEncoder().encode(jsonStr).buffer
      } as unknown as Response;
    }

    it('returns 401 with Cache-Control: no-store when cookie header is missing', async () => {
      const req = makeMockReq({});
      const res = await getSessionRoute(req);
      expect(res.status).toBe(401);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      const body = await res.json();
      expect(body.authenticated).toBe(false);
    });

    it('forwards Cookie, returns mustChangePassword, and handles authenticated:false cleanly', async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(
          makeMockBackendRes(200, {
            authenticated: true,
            csrfToken: 'csrf-tok-1',
            expiresAt: '2026-12-01T10:00:00Z',
            user: {
              id: 'u-1',
              email: 'admin@paruluniversity.ac.in',
              fullName: 'Admin',
              activeRoles: ['Administrator'],
              mustChangePassword: true
            }
          })
        )
        .mockResolvedValueOnce(
          makeMockBackendRes(200, { authenticated: false }, ['ipr_session=; Max-Age=0'])
        );
      vi.stubGlobal('fetch', fetchMock);

      const req1 = makeMockReq({ Cookie: 'ipr_session=abc' });
      const res1 = await getSessionRoute(req1);
      expect(res1.status).toBe(200);
      expect(res1.headers.get('Cache-Control')).toBe('no-store');
      const body1 = await res1.json();
      expect(body1.user.mustChangePassword).toBe(true);

      const appendSpy = vi.spyOn(Headers.prototype, 'append');
      const req2 = makeMockReq({ Cookie: 'ipr_session=expired' });
      const res2 = await getSessionRoute(req2);
      expect(res2.status).toBe(200);
      expect(appendSpy).toHaveBeenCalledWith('Set-Cookie', 'ipr_session=; Max-Age=0');
      const body2 = await res2.json();
      expect(body2.authenticated).toBe(false);
    });
  });

  describe('BFF Change-Password Route (/api/bff/auth/change-password)', () => {
    it('forwards Cookie, Origin, X-CSRF-Token and rotated Set-Cookie while stripping x-bff-* headers', async () => {
      const resPayload = JSON.stringify({ success: true, csrfToken: 'new-csrf' });
      const backendHeadersList: Array<[string, string]> = [
        ['Content-Type', 'application/json'],
        ['X-BFF-Internal', 'should-be-stripped']
      ];
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: {
          forEach: (cb: (val: string, key: string) => void) => {
            for (const [k, v] of backendHeadersList) cb(v, k);
          },
          getSetCookie: () => ['ipr_session=rotated-token; HttpOnly; Path=/'],
          get: (k: string) => (k.toLowerCase() === 'set-cookie' ? 'ipr_session=rotated-token; HttpOnly; Path=/' : null)
        },
        arrayBuffer: async () => new TextEncoder().encode(resPayload).buffer
      } as unknown as Response);
      vi.stubGlobal('fetch', fetchMock);

      const reqHeaders = new Map<string, string>([
        ['content-type', 'application/json'],
        ['cookie', 'ipr_session=old-token'],
        ['x-csrf-token', 'csrf-123'],
        ['origin', 'http://localhost:3000']
      ]);
      const req = {
        headers: { get: (k: string) => reqHeaders.get(k.toLowerCase()) ?? null },
        arrayBuffer: async () =>
          new TextEncoder().encode(JSON.stringify({ currentPassword: 'OldPass1!', newPassword: 'NewPass2!' })).buffer
      } as unknown as NextRequest;

      const appendSpy = vi.spyOn(Headers.prototype, 'append');
      const res = await postChangePasswordRoute(req);
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(appendSpy).toHaveBeenCalledWith('Set-Cookie', 'ipr_session=rotated-token; HttpOnly; Path=/');
      expect(res.headers.get('X-BFF-Internal')).toBeNull();
      expect(fetchMock).toHaveBeenCalledWith(
        'http://localhost:4000/api/v1/auth/change-password',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Cookie: 'ipr_session=old-token',
            'X-CSRF-Token': 'csrf-123',
            Origin: 'http://localhost:3000'
          })
        })
      );
    });
  });

  describe('ChangePasswordPage (/change-password)', () => {
    it('redirects unauthenticated users to /login and lets other signed-in users stay', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValueOnce({
          ok: false,
          status: 401,
          json: async () => ({ authenticated: false })
        })
      );

      await act(async () => {
        root = createRoot(container);
        root.render(<ChangePasswordPage />);
        await flushPromises();
      });
      expect(replaceMock).toHaveBeenCalledWith('/login');

      replaceMock.mockClear();
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            authenticated: true,
            csrfToken: 'csrf-1',
            user: {
              id: 'u1',
              email: 'admin@paruluniversity.ac.in',
              fullName: 'Admin',
              activeRoles: ['Administrator'],
              mustChangePassword: false
            }
          })
        })
      );

      await act(async () => {
        root?.unmount();
        root = createRoot(container);
        root.render(<ChangePasswordPage />);
        await flushPromises();
      });
      expect(replaceMock).not.toHaveBeenCalled();
      expect(container.querySelector('form')).not.toBeNull();
      expect(container.textContent).not.toContain('temporary');
      expect(container.querySelector('[data-testid="change-password-back"]')?.getAttribute('href')).toBe('/admin/profile');
    });

    it('changes the password of a signed-in user on request and shows the confirmation', async () => {
      const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        const user = { id: 'u2', email: 'student@paruluniversity.ac.in', fullName: 'Student', activeRoles: ['Student'], mustChangePassword: false };
        const body = url === '/api/bff/auth/session' ? { authenticated: true, csrfToken: 'csrf-3', user } : { success: true, csrfToken: 'csrf-4', user };
        return { ok: true, status: 200, json: async () => body } as Response;
      });
      vi.stubGlobal('fetch', fetchMock);

      await act(async () => {
        root = createRoot(container);
        root.render(<ChangePasswordPage />);
        await flushPromises();
      });
      await act(async () => {
        setInputValue(container.querySelector('#currentPassword') as HTMLInputElement, 'CurrentPass1!');
        setInputValue(container.querySelector('#newPassword') as HTMLInputElement, 'StrongNewPass1!');
        setInputValue(container.querySelector('#confirmPassword') as HTMLInputElement, 'StrongNewPass1!');
        (container.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await flushPromises();
      });

      expect(fetchMock).toHaveBeenCalledWith('/api/bff/auth/change-password', expect.objectContaining({ method: 'POST' }));
      expect(container.querySelector('[role="status"]')?.textContent).toContain('changed successfully');
      expect(replaceMock).not.toHaveBeenCalled();
      expect(container.querySelector('[data-testid="change-password-back"]')?.getAttribute('href')).toBe('/student/profile');
    });

    it('surfaces backend RFC 7807 detail on wrong current password and redirects to dashboard on success', async () => {
      let changeCalls = 0;
      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/bff/auth/session') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              authenticated: true,
              csrfToken: 'csrf-temp-1',
              user: {
                id: 'u1',
                email: 'admin@paruluniversity.ac.in',
                fullName: 'Admin User',
                activeRoles: ['Administrator'],
                mustChangePassword: true
              }
            })
          } as Response;
        }
        if (url === '/api/bff/auth/change-password' && init?.method === 'POST') {
          changeCalls += 1;
          const body = JSON.parse(String(init.body));
          if (body.currentPassword === 'WrongTemp1!') {
            return {
              ok: false,
              status: 401,
              json: async () => ({
                code: 'INVALID_CURRENT_PASSWORD',
                detail: 'Current password is incorrect.'
              })
            } as Response;
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({
              success: true,
              csrfToken: 'csrf-rotated-2',
              user: {
                id: 'u1',
                email: 'admin@paruluniversity.ac.in',
                fullName: 'Admin User',
                activeRoles: ['Administrator'],
                mustChangePassword: false
              }
            })
          } as Response;
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });
      vi.stubGlobal('fetch', fetchMock);

      await act(async () => {
        root = createRoot(container);
        root.render(<ChangePasswordPage />);
        await flushPromises();
      });

      const curInput = container.querySelector('#currentPassword') as HTMLInputElement;
      const newInput = container.querySelector('#newPassword') as HTMLInputElement;
      const confInput = container.querySelector('#confirmPassword') as HTMLInputElement;
      const form = container.querySelector('form') as HTMLFormElement;

      // 1. Wrong current password -> surfaces RFC 7807 detail
      await act(async () => {
        setInputValue(curInput, 'WrongTemp1!');
        setInputValue(newInput, 'StrongNewPass1!');
        setInputValue(confInput, 'StrongNewPass1!');
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await flushPromises();
      });
      expect(changeCalls).toBe(1);
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('Current password is incorrect.');
      expect(replaceMock).not.toHaveBeenCalled();

      // 2. Valid password change -> clears fields and redirects to /admin/dashboard
      await act(async () => {
        setInputValue(curInput, 'CorrectTemp1!');
        setInputValue(newInput, 'StrongNewPass1!');
        setInputValue(confInput, 'StrongNewPass1!');
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await flushPromises();
      });
      expect(changeCalls).toBe(2);
      expect(curInput.value).toBe('');
      expect(newInput.value).toBe('');
      expect(confInput.value).toBe('');
      expect(replaceMock).toHaveBeenCalledWith('/admin/dashboard');
    });
  });
});
