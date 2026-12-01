'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, ArrowRight, RefreshCw, Search } from 'lucide-react';
import { PATENT_STAGES, PATENT_STAGE_LABELS, TERMINAL_PATENT_STAGES, isPatentStage } from '@ipr/shared/stages';
import { PortalShell } from '../../../components/layout/PortalShell';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { legalTypeLabel, useLegalCases } from '../../../components/legal/useLegalCases';

const fmt = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

/** Legal officer: the patent cases the Administrator has assigned to me. */
export default function LegalPatentCasesPage() {
  const { session, cases, reload } = useLegalCases();
  const [query, setQuery] = useState('');
  const [stage, setStage] = useState('');
  const [showClosed, setShowClosed] = useState(false);

  const rows = useMemo(() => {
    if (cases.kind !== 'ready') return [];
    const q = query.trim().toLowerCase();
    return cases.cases.filter((c) => {
      const closed = isPatentStage(c.currentStage) && TERMINAL_PATENT_STAGES.includes(c.currentStage);
      if (!showClosed && closed && !stage) return false;
      if (stage && c.currentStage !== stage) return false;
      if (q && !c.disclosureTitle.toLowerCase().includes(q) && !(c.disclosureTrackingNumber || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [cases, query, stage, showClosed]);

  const user = session.status === 'ready' ? { fullName: session.user.fullName, email: session.user.email } : null;

  return (
    <PortalShell
      role="Legal"
      currentPath="/legal/patents"
      title="My Patent Cases"
      subtitle={`Cases assigned to you · ${legalTypeLabel(session)}`}
      isBackendConnected={session.status === 'ready'}
      user={user}
      actions={<button type="button" onClick={reload} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold rounded-xl"><RefreshCw className="w-3.5 h-3.5" /> Refresh</button>}
    >
      <section className="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm flex flex-wrap items-center gap-3 text-xs">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by title or tracking number…" aria-label="Search cases" data-testid="legal-case-search" className="w-full pl-8 pr-3 py-2 border border-gray-300 rounded-xl" />
        </div>
        <select aria-label="Filter by stage" value={stage} onChange={(e) => setStage(e.target.value)} data-testid="legal-case-stage-filter" className="px-3 py-2 border border-gray-300 rounded-xl bg-white">
          <option value="">All open stages</option>
          {PATENT_STAGES.map((s) => <option key={s} value={s}>{PATENT_STAGE_LABELS[s]}</option>)}
        </select>
        <label className="inline-flex items-center gap-1.5 text-gray-600"><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} data-testid="legal-case-show-closed" /> Include closed cases</label>
      </section>

      {(session.status === 'error' || cases.kind === 'error') && (
        <div role="alert" data-testid="legal-cases-error" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-center gap-2 text-xs text-rose-700">
          <AlertCircle className="w-4 h-4 shrink-0" />{session.status === 'error' ? session.message : cases.kind === 'error' ? cases.message : ''}
        </div>
      )}

      <section className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden text-xs">
        {session.status === 'loading' || cases.kind === 'loading' ? (
          <div className="py-12 text-center text-gray-500" data-testid="legal-cases-loading">Loading your cases…</div>
        ) : cases.kind === 'ready' && rows.length === 0 ? (
          <div className="py-12 text-center text-gray-500" data-testid="legal-cases-empty">
            {cases.cases.length === 0 ? 'No cases are assigned to you yet. The Administrator assigns cases from Submitted Disclosures.' : 'No cases match these filters.'}
          </div>
        ) : cases.kind === 'ready' ? (
          <table className="w-full text-left" data-testid="legal-cases-table">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200 text-gray-500 uppercase tracking-wider text-[11px]">
                <th className="px-4 py-3 font-semibold">Tracking No.</th>
                <th className="px-4 py-3 font-semibold">Title</th>
                <th className="px-4 py-3 font-semibold">Stage</th>
                <th className="px-4 py-3 font-semibold">Last changed</th>
                <th className="px-4 py-3 font-semibold text-right">Open</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((c) => (
                <tr key={c.id} className="hover:bg-gray-50/60" data-testid={`legal-case-row-${c.id}`}>
                  <td className="px-4 py-3 font-mono text-[11px] font-semibold text-indigo-700">{c.disclosureTrackingNumber ?? '—'}</td>
                  <td className="px-4 py-3 font-semibold text-gray-900">{c.disclosureTitle}</td>
                  <td className="px-4 py-3"><StatusBadge status={c.currentStage} size="sm" /></td>
                  <td className="px-4 py-3 text-gray-600">{fmt(c.updatedAt)}</td>
                  <td className="px-4 py-3 text-right">
                    <Link href={`/legal/patents/${encodeURIComponent(c.id)}`} data-testid={`legal-open-case-${c.id}`} className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg border border-indigo-200">Open <ArrowRight className="w-3.5 h-3.5" /></Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </section>
    </PortalShell>
  );
}
