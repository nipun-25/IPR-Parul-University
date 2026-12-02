import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import StudentProfilePage from '../src/app/student/profile/page';
import LegalProfilePage from '../src/app/legal/profile/page';
import AdminProfilePage from '../src/app/admin/profile/page';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/student/profile'
}));

const flush = () => new Promise((r) => setTimeout(r, 30));
const settle = async () => { await act(async () => { await flush(); await flush(); }); };

describe('Phase 10a UI: real profile pages', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const render = async (el: React.ReactElement) => { await act(async () => { root = createRoot(container); root.render(el); }); await settle(); };
  const session = (user: Record<string, unknown> | null, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(user ? { authenticated: true, user, csrfToken: 'c' } : { authenticated: false }), { status })));
  beforeEach(() => { push.mockClear(); container = document.createElement('div'); document.body.appendChild(container); });
  afterEach(() => { if (root) { act(() => root?.unmount()); root = null; } container.remove(); vi.unstubAllGlobals(); });

  it('shows the signed-in student their own name, e-mail and role, not sample data', async () => {
    session({ id: 'u1', email: 'asha.shah@paruluniversity.ac.in', fullName: 'Asha Shah', activeRoles: ['Student'] });
    await render(<StudentProfilePage />);
    expect(q('profile-name')?.textContent).toBe('Asha Shah');
    expect(q('profile-email')?.textContent).toBe('asha.shah@paruluniversity.ac.in');
    expect(q('profile-role')?.textContent).toBe('Student');
    expect(q('profile-legal-type')).toBeNull();
    expect(container.textContent).not.toContain('Save Preferences');
  });

  it('shows a Legal officer their legal type and links to the real password change page', async () => {
    session({ id: 'u2', email: 'counsel@lawfirm.com', fullName: 'Outside Counsel', activeRoles: ['Legal'], legalClassification: 'EXTERNAL' });
    await render(<LegalProfilePage />);
    expect(q('profile-legal-type')?.textContent).toBe('External Legal counsel');
    expect(q('profile-change-password')?.getAttribute('href')).toBe('/change-password');
  });

  it('works for the Administrator too', async () => {
    session({ id: 'u3', email: 'admin@paruluniversity.ac.in', fullName: 'Dr Admin', activeRoles: ['Administrator'] });
    await render(<AdminProfilePage />);
    expect(q('profile-name')?.textContent).toBe('Dr Admin');
  });

  it('sends a signed-out visitor to the login page and a wrong role away', async () => {
    session(null, 401);
    await render(<StudentProfilePage />);
    expect(push).toHaveBeenCalledWith('/login');
    push.mockClear();
    act(() => root?.unmount());
    session({ id: 'u1', email: 'a@b.c', fullName: 'A B', activeRoles: ['Faculty'] });
    await render(<StudentProfilePage />);
    expect(push).toHaveBeenCalledWith('/unauthorized');
  });

  it('shows the reason when the session cannot be confirmed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ authenticated: true, user: { id: 'u1' }, detail: 'Backend unavailable' }), { status: 503 })));
    await render(<StudentProfilePage />);
    expect(q('profile-error')?.textContent).toContain('Backend unavailable');
  });
});
