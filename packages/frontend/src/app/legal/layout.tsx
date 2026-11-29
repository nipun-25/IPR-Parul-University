import React from 'react';
import { requirePortalRole } from '../../server/auth/portal-session';

export const dynamic = 'force-dynamic';

export default async function LegalLayout({ children }: { children: React.ReactNode }) {
  await requirePortalRole('Legal');
  return <>{children}</>;
}
