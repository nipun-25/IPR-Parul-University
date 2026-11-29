import { redirect } from 'next/navigation';
import { getDashboardPathForRole, getServerPortalSession } from '../server/auth/portal-session';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const session = await getServerPortalSession();
  if (!session) {
    redirect('/login');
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
