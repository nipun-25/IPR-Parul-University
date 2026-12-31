'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

export interface PortalSessionUser {
  id: string;
  email: string;
  fullName: string;
  activeRoles: string[];
  legalClassification?: 'INTERNAL' | 'EXTERNAL' | 'INTERN' | null;
}

export type PortalSessionState =
  | { status: 'loading' }
  | { status: 'ready'; user: PortalSessionUser; csrfToken: string }
  | { status: 'error'; message: string };

/**
 * Session for a portal page via the BFF (same-origin `/api/bff/auth/session`),
 * never a direct browser call to the backend. Redirects to /login without a
 * session and to /unauthorized when the user lacks `requiredRole`. Runs once per
 * page load.
 */
export function usePortalSession(requiredRole: string): PortalSessionState {
  const router = useRouter();
  const routerRef = useRef(router);
  routerRef.current = router;
  const roleRef = useRef(requiredRole);
  const [state, setState] = useState<PortalSessionState>({ status: 'loading' });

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
        if (!roles.includes(roleRef.current)) {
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
