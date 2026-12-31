'use client';

import React, { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { isPatentStage } from '@ipr/shared/stages';
import { PlusCircle, RefreshCw } from 'lucide-react';
import { PortalShell } from '../../../components/layout/PortalShell';
import { usePortalSession } from '../../../components/session/usePortalSession';
import { legalTypeLabel } from '../../../components/legal/useLegalCases';
import { CaseOverviewPanel } from '../../../components/cases/CaseOverviewPanel';
import { useCaseOverview } from '../../../components/cases/useCaseOverview';
import { AddPastPatentModal } from '../../../components/forms/AddPastPatentModal';

/** Legal officer: the patent cases the Administrator has assigned to me, by stage, with filters. */
export default function LegalPatentCasesPage() {
  const session = usePortalSession('Legal');
  const stageParam = useSearchParams().get('stage') ?? '';
  const overview = useCaseOverview(session.status === 'ready', 300, isPatentStage(stageParam) ? stageParam : '');
  const [showAddPastPatent, setShowAddPastPatent] = useState(false);
  const [banner, setBanner] = useState('');
  const user = session.status === 'ready' ? { fullName: session.user.fullName, email: session.user.email } : null;
  const csrf = session.status === 'ready' ? session.csrfToken : '';

  return (
    <PortalShell
      role="Legal"
      currentPath="/legal/patents"
      title="My Patent Cases"
      subtitle={`Cases assigned to you · ${legalTypeLabel(session)}`}
      isBackendConnected={session.status === 'ready'}
      user={user}
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAddPastPatent(true)}
            data-testid="add-past-patent-btn"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-brand hover:bg-brand-hover text-white text-xs font-semibold rounded-xl transition"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            <span>Add Past Patent</span>
          </button>
          <button type="button" onClick={overview.reload} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold rounded-xl"><RefreshCw className="w-3.5 h-3.5" /> Refresh</button>
        </div>
      }
    >
      {banner && (
        <div role="status" className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-xs text-emerald-800">{banner}</div>
      )}
      {session.status === 'error' && (
        <div role="alert" data-testid="legal-cases-error" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs text-rose-700">{session.message}</div>
      )}
      <CaseOverviewPanel
        role="Legal"
        accent="bg-brand"
        state={overview.state}
        filters={overview.filters}
        setFilters={overview.setFilters}
        reset={overview.reset}
        page={overview.page}
        setPage={overview.setPage}
        openHref={(c) => (c.patentApplicationId ? `/legal/patents/${encodeURIComponent(c.patentApplicationId)}` : null)}
      />
      {showAddPastPatent && (
        <AddPastPatentModal
          csrfToken={csrf}
          legalOfficers={
            session.status === 'ready'
              ? [{
                  id: session.user.id,
                  fullName: session.user.fullName,
                  legalClassification: session.user.legalClassification ?? 'INTERNAL'
                }]
              : []
          }
          onClose={() => setShowAddPastPatent(false)}
          onImported={(appNum) => {
            setShowAddPastPatent(false);
            setBanner(`Imported past patent "${appNum}".`);
            overview.reload();
          }}
        />
      )}
    </PortalShell>
  );
}
