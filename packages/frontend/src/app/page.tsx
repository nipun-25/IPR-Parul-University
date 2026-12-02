import React from 'react';
import { redirect } from 'next/navigation';
import { LandingPage } from '../components/landing/LandingPage';
import { getDashboardPathForRole, getServerPortalSession } from '../server/auth/portal-session';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const session = await getServerPortalSession();
  if (!session) {
    return <LandingPage />;
  }

  if (session.roles.length === 0) {
    redirect('/unauthorized');
  }

  if (session.roles.length > 1) {
    redirect('/login');
  }

  const target = getDashboardPathForRole(session.roles[0]);
  redirect(target ?? '/unauthorized');
}
