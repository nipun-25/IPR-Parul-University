'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, ArrowRight, Scale } from 'lucide-react';
import { PATENT_STAGE_LABELS, PATENT_WORKFLOW_STAGES, TERMINAL_PATENT_STAGES, isPatentStage } from '@ipr/shared/stages';
import { PortalShell } from '../../../components/layout/PortalShell';
import { InsightsRow } from '../../../components/insights/InsightsRow';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { legalTypeLabel, useLegalCases } from '../../../components/legal/useLegalCases';

/** Legal officer dashboard: counts and recent activity for my own cases only. */
export default function LegalDashboardPage() {
  const { session, cases } = useLegalCases();
  const [year, setYear] = useState('');

  const summary = useMemo(() => {
    const all = cases.kind === 'ready' ? cases.cases : [];
    const list = year ? all.filter((c) => new Date(c.createdAt).getFullYear() === Number(year)) : all;
    const open = list.filter((c) => !(isPatentStage(c.currentStage) && TERMINAL_PATENT_STAGES.includes(c.currentStage)));
    const byStage = Object.fromEntries(PATENT_WORKFLOW_STAGES.map((s) => [s, list.filter((c) => c.currentStage === s).length])) as Record<string, number>;
    const years = Array.from(new Set(all.map((c) => new Date(c.createdAt).getFullYear()))).sort((a, b) => b - a);
    return { years, open, byStage, closed: list.filter((c) => c.currentStage === 'REJECTED' || c.currentStage === 'ABANDONED').length };
  }, [cases, year]);

  const user = session.status === 'ready' ? { fullName: session.user.fullName, email: session.user.email } : null;
  const name = session.status === 'ready' ? session.user.fullName : '';

  return (
    <PortalShell
      role="Legal"
      currentPath="/legal/dashboard"
      title={name ? `Welcome, ${name}` : 'Legal Dashboard'}
      subtitle={`${legalTypeLabel(session)} · your assigned patent cases`}
      isBackendConnected={session.status === 'ready'}
      user={user}
      actions={<Link href="/legal/patents" className="inline-flex items-center gap-1.5 px-4 py-2 bg-brand hover:bg-brand-hover text-white text-xs font-semibold rounded-xl"><Scale className="w-4 h-4" /> My Patent Cases</Link>}
    >
      {(session.status === 'error' || cases.kind === 'error') && (
        <div role="alert" data-testid="legal-dashboard-error" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-center gap-2 text-xs text-rose-700">
          <AlertCircle className="w-4 h-4 shrink-0" />{session.status === 'error' ? session.message : cases.kind === 'error' ? cases.message : ''}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex gap-2" data-testid="legal-quick-links">
          <Link href="/legal/patents" className="px-3 py-2 bg-white border border-canvas-line rounded-xl font-semibold text-gray-700">My cases</Link>
          <Link href="/legal/reports" className="px-3 py-2 bg-white border border-canvas-line rounded-xl font-semibold text-gray-700">Reports</Link>
          <Link href="/legal/leaderboard" className="px-3 py-2 bg-white border border-canvas-line rounded-xl font-semibold text-gray-700">Leaderboard</Link>
        </div>
        <label className="text-gray-600 flex items-center gap-2">Cases opened in
          <select value={year} onChange={(e) => setYear(e.target.value)} data-testid="legal-year" className="px-3 py-2 border border-gray-300 rounded-xl bg-white">
            <option value="">All years</option>
            {summary.years.map((y) => <option key={y} value={String(y)}>{y}</option>)}
          </select>
        </label>
      </div>

      <section className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-9 gap-3 text-xs" data-testid="legal-stage-counts">
        <div className="col-span-2 sm:col-span-4 xl:col-span-2 bg-white border border-gray-100 rounded-2xl p-4 shadow-sm">
          <p className="text-gray-500">Open cases</p>
          <p className="text-2xl font-bold text-gray-900" data-testid="legal-open-count">{cases.kind === 'ready' ? summary.open.length : '—'}</p>
        </div>
        {PATENT_WORKFLOW_STAGES.map((s) => (
          <Link key={s} href={`/legal/patents?stage=${s}`} className="bg-white border border-gray-100 hover:border-indigo-300 rounded-2xl p-3 shadow-sm block" data-testid={`legal-count-${s}`}>
            <p className="text-gray-500 truncate">{PATENT_STAGE_LABELS[s].split(' (')[0]}</p>
            <p className="text-lg font-bold text-gray-900">{cases.kind === 'ready' ? summary.byStage[s] : '—'}</p>
          </Link>
        ))}
      </section>

      <section className="bg-white border border-gray-100 rounded-2xl shadow-sm text-xs">
        <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between">
          <h2 className="text-sm font-bold text-gray-900">Recently updated open cases</h2>
          <Link href="/legal/patents" className="inline-block py-1 font-semibold text-brand">View all</Link>
        </div>
        {cases.kind !== 'ready' ? (
          <p className="px-4 py-8 text-center text-gray-500">{cases.kind === 'loading' ? 'Loading…' : ''}</p>
        ) : summary.open.length === 0 ? (
          <p className="px-4 py-8 text-center text-gray-500" data-testid="legal-dashboard-empty">You have no open cases. The Administrator assigns cases to you.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {summary.open.slice(0, 5).map((c) => (
              <li key={c.id} className="px-4 py-3 flex items-center justify-between gap-3" data-testid={`legal-dashboard-case-${c.id}`}>
                <span className="min-w-0">
                  <span className="block font-mono text-[11px] font-semibold text-brand">{c.disclosureTrackingNumber ?? '—'}</span>
                  <span className="block font-semibold text-gray-900 truncate">{c.disclosureTitle}</span>
                </span>
                <span className="flex items-center gap-3 shrink-0">
                  <StatusBadge status={c.currentStage} size="sm" />
                  <Link href={`/legal/patents/${encodeURIComponent(c.id)}`} className="inline-flex items-center gap-1 font-semibold text-brand">Open <ArrowRight className="w-3.5 h-3.5" /></Link>
                </span>
              </li>
            ))}
          </ul>
        )}
        {cases.kind === 'ready' && (summary.byStage.GRANTED > 0 || summary.closed > 0) && (
          <p className="px-4 py-3 border-t border-gray-100 text-gray-500">{summary.byStage.GRANTED} granted · {summary.closed} closed as Rejected or Abandoned</p>
        )}
      </section>
      <InsightsRow role="Legal" />
    </PortalShell>
  );
}
