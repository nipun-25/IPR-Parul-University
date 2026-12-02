'use client';

import React from 'react';
import { useSearchParams } from 'next/navigation';
import { isPatentStage } from '@ipr/shared/stages';
import { RefreshCw } from 'lucide-react';
import { PortalShell } from '../../../components/layout/PortalShell';
import { usePortalSession } from '../../../components/session/usePortalSession';
import { legalTypeLabel } from '../../../components/legal/useLegalCases';
import { CaseOverviewPanel } from '../../../components/cases/CaseOverviewPanel';
import { useCaseOverview } from '../../../components/cases/useCaseOverview';

/** Legal officer: the patent cases the Administrator has assigned to me, by stage, with filters. */
export default function LegalPatentCasesPage() {
  const session = usePortalSession('Legal');
  const stageParam = useSearchParams().get('stage') ?? '';
  const overview = useCaseOverview(session.status === 'ready', 300, isPatentStage(stageParam) ? stageParam : '');
  const user = session.status === 'ready' ? { fullName: session.user.fullName, email: session.user.email } : null;

  return (
    <PortalShell
      role="Legal"
      currentPath="/legal/patents"
      title="My Patent Cases"
      subtitle={`Cases assigned to you · ${legalTypeLabel(session)}`}
      isBackendConnected={session.status === 'ready'}
      user={user}
      actions={<button type="button" onClick={overview.reload} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold rounded-xl"><RefreshCw className="w-3.5 h-3.5" /> Refresh</button>}
    >
      {session.status === 'error' && (
        <div role="alert" data-testid="legal-cases-error" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs text-rose-700">{session.message}</div>
      )}
      <CaseOverviewPanel
        role="Legal"
        accent="bg-indigo-600"
        state={overview.state}
        filters={overview.filters}
        setFilters={overview.setFilters}
        reset={overview.reset}
        page={overview.page}
        setPage={overview.setPage}
        openHref={(c) => (c.patentApplicationId ? `/legal/patents/${encodeURIComponent(c.patentApplicationId)}` : null)}
      />
    </PortalShell>
  );
}
