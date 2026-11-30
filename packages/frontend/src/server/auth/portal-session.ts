import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { PortalRole } from '@ipr/shared';
import { CookieSessionProvider } from '../session/cookie-session-provider';
import type { BffSession } from '../session/session.interface';

export const ROLE_DASHBOARD_MAP: Record<PortalRole, string> = {
  Student: '/student/dashboard',
  Faculty: '/faculty/dashboard',
  Reviewer: '/reviewer/dashboard',
  Legal: '/legal/dashboard',
  Administrator: '/admin/dashboard'
};

export function getDashboardPathForRole(role: string): string | null {
  return (ROLE_DASHBOARD_MAP as Record<string, string>)[role] ?? null;
}

export async function getServerPortalSession(): Promise<BffSession | null> {
  const cookieStore = cookies();
  const sessionToken = cookieStore.get('ipr_session')?.value;
  if (!sessionToken) {
    return null;
  }

  const backendOrigin = process.env.BACKEND_INTERNAL_URL || 'http://localhost:4000';
  const provider = new CookieSessionProvider(backendOrigin);
  const req = {
    headers: new Headers(),
    cookies: cookieStore
  } as unknown as Request;
  return provider.getSession(req);
}

export async function requirePortalRole(requiredRole: PortalRole): Promise<BffSession> {
  const session = await getServerPortalSession();
  if (!session) {
    redirect('/login');
  }
  if (session.mustChangePassword) {
    redirect('/change-password');
  }
  if (!session.roles.includes(requiredRole)) {
    redirect('/unauthorized');
  }
  return session;
}
