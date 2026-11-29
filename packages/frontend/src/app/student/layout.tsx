import React from 'react';
import { requirePortalRole } from '../../server/auth/portal-session';

export const dynamic = 'force-dynamic';

export default async function StudentLayout({ children }: { children: React.ReactNode }) {
  await requirePortalRole('Student');
  return <>{children}</>;
}
