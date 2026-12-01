'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

export interface AdminSessionUser {
  id: string;
  email: string;
  fullName: string;
  activeRoles: string[];
}

export type AdminSessionState =
  | { status: 'loading' }
  | { status: 'ready'; user: AdminSessionUser; csrfToken: string }
  | { status: 'error'; message: string };

/**
 * Administrator session via the BFF (same-origin `/api/bff/auth/session`), not a
 * direct browser call to the backend. Redirects to /login without a session and to
 * /unauthorized for non-Administrators.
 */
export function useAdminSession(): AdminSessionState {
  const router = useRouter();
  const routerRef = useRef(router);
  routerRef.current = router;
  const [state, setState] = useState<AdminSessionState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/bff/auth/session', { credentials: 'include', cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.status === 401 || !data.authenticated || !data.user) {
          routerRef.current.push('/login');
          return;
        }
        if (!res.ok) {
          setState({ status: 'error', message: data.detail || data.message || 'Unable to confirm your session.' });
          return;
        }
        const roles: string[] = Array.isArray(data.user.activeRoles) ? data.user.activeRoles : [];
        if (!roles.includes('Administrator')) {
          routerRef.current.push('/unauthorized');
          return;
        }
        setState({ status: 'ready', user: data.user, csrfToken: data.csrfToken || '' });
      } catch {
        if (!cancelled) setState({ status: 'error', message: 'Network error while confirming your session.' });
      }
    })();
    return () => { cancelled = true; };
  }, []);

  return state;
}
