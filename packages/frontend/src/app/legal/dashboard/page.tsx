'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, ArrowRight, Scale, Briefcase, FileCheck, FileEdit, Send, BookOpen, FileSearch, Gavel, Award, CalendarClock } from 'lucide-react';
import { PATENT_STAGE_LABELS, PATENT_WORKFLOW_STAGES, TERMINAL_PATENT_STAGES, isPatentStage } from '@ipr/shared/stages';
import { PortalShell } from '../../../components/layout/PortalShell';
import { StatCard } from '../../../components/ui/StatCard';
import { InfoTip } from '../../../components/ui/InfoTip';
import { CalendarWidget } from '../../../components/insights/CalendarWidget';
import { CriticalDeadlinesCard } from '../../../components/dashboard/CriticalDeadlinesCard';
import { LeaderboardWidget } from '../../../components/insights/LeaderboardWidget';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { legalTypeLabel, useLegalCases } from '../../../components/legal/useLegalCases';

interface LegalHearingItem {
  patentId: string;
  disclosureId: string;
  title: string;
  applicationNumber: string | null;
  trackingNumber: string | null;
  hearingAt: string;
  assignedLegalOfficerId: string | null;
}

/** Legal officer dashboard: counts and recent activity for my own cases only. */
export default function LegalDashboardPage() {
  const { session, cases } = useLegalCases();
  const [year, setYear] = useState('');
  const [hearings, setHearings] = useState<LegalHearingItem[]>([]);

  useEffect(() => {
    if (cases.kind !== 'ready') return;
    const myPatentIds = new Set(cases.cases.map((c) => c.id));
    fetch('/api/bff/legal/hearings', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : { hearings: [] }))
      .then((body) => {
        const list: LegalHearingItem[] = Array.isArray(body.hearings) ? body.hearings : [];
        setHearings(list.filter((h) => myPatentIds.has(h.patentId)));
      })
      .catch(() => setHearings([]));
  }, [cases]);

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
      eyebrow="Legal Dashboard"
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

      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs" data-testid="legal-stage-counts">
        <Link href="/legal/patents" className="block h-full rounded-xl transition-transform hover:scale-[1.01]">
          <StatCard
            title="Open Cases"
            value={cases.kind === 'ready' ? summary.open.length : '—'}
            icon={Briefcase}
            colorScheme="rose"
          />
        </Link>
        {PATENT_WORKFLOW_STAGES.map((s) => {
          const meta: Record<string, { icon: typeof Briefcase; color: 'blue' | 'indigo' | 'emerald' | 'purple' | 'amber' | 'rose' }> = {
            CELL_REVIEW: { icon: FileCheck, color: 'indigo' },
            DRAFTING: { icon: FileEdit, color: 'purple' },
            FILING: { icon: Send, color: 'blue' },
            PUBLISHING: { icon: BookOpen, color: 'emerald' },
            FER: { icon: FileSearch, color: 'amber' },
            HEARING: { icon: Gavel, color: 'rose' },
            GRANTED: { icon: Award, color: 'emerald' }
          };
          const cfg = meta[s] ?? { icon: Briefcase, color: 'blue' as const };
          return (
            <Link key={s} href={`/legal/patents?stage=${s}`} className="block h-full rounded-xl transition-transform hover:scale-[1.01]" data-testid={`legal-count-${s}`}>
              <StatCard
                title={PATENT_STAGE_LABELS[s].split(' (')[0]}
                value={cases.kind === 'ready' ? summary.byStage[s] : '—'}
                icon={cfg.icon}
                colorScheme={cfg.color}
              />
            </Link>
          );
        })}
      </section>

      {hearings.length > 0 && (
      <section className="bg-white border border-canvas-line rounded-2xl shadow-sm p-5 space-y-3 text-xs">
        <div className="flex items-center justify-between pb-2 border-b border-gray-100">
          <div className="flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-brand" />
            <h2 className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
              <span>Upcoming Hearings</span>
              <InfoTip text="Scheduled hearings for your assigned patent cases. Automatic 7-day and 1-day email & portal reminders are enabled." />
            </h2>
          </div>
          <span className="text-gray-500 font-semibold">{hearings.length} scheduled</span>
        </div>
        {hearings.length === 0 ? (
          <p className="py-4 text-center text-gray-500">No upcoming hearings scheduled for your cases.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {hearings.map((h) => (
              <li key={h.patentId} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-bold text-rose-700">{h.applicationNumber || h.trackingNumber || 'DOCKET PENDING'}</span>
                    <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
                      {new Date(h.hearingAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                    </span>
                  </div>
                  <p className="font-bold text-gray-900 uppercase mt-0.5">{h.title}</p>
                </div>
                <Link href={`/legal/patents/${encodeURIComponent(h.patentId)}`} className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold text-brand bg-rose-50 hover:bg-rose-100 rounded-lg border border-rose-200 transition">
                  Open <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 space-y-6">
          <CriticalDeadlinesCard role="Legal" cases={cases.kind === 'ready' ? cases.cases : []} />
          <section className="bg-white border border-canvas-line rounded-2xl shadow-sm text-xs flex flex-col">
          <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-gray-900 flex items-center gap-1.5">
                <span>Recently updated open cases</span>
                <InfoTip text="Active patent cases assigned to you. Click Open to update stages, generate Form 1–18/Form 2, schedule hearings, or chat." />
              </h2>
              <p className="text-xs text-gray-500">Your active assigned patent cases</p>
            </div>
            <Link href="/legal/patents" className="inline-flex items-center gap-1 py-1 font-semibold text-brand hover:text-brand-hover">
              <span>View all</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          {cases.kind !== 'ready' ? (
            <p className="px-5 py-10 text-center text-gray-500">{cases.kind === 'loading' ? 'Loading…' : ''}</p>
          ) : summary.open.length === 0 ? (
            <p className="px-5 py-10 text-center text-gray-500" data-testid="legal-dashboard-empty">You have no open cases. The Administrator assigns cases to you.</p>
          ) : (
            <div className="overflow-x-auto flex-1">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-gray-200 text-[11px] uppercase tracking-wider text-gray-500">
                    <th className="py-2.5 px-4 font-semibold">Tracking ID</th>
                    <th className="py-2.5 px-3 font-semibold">Title</th>
                    <th className="py-2.5 px-3 text-center font-semibold">Current Stage</th>
                    <th className="py-2.5 px-3 text-center font-semibold whitespace-nowrap">Last Updated</th>
                    <th className="py-2.5 px-4 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {summary.open.slice(0, 3).map((c) => (
                    <tr
                      key={c.id}
                      className="hover:bg-gray-50/60 cursor-pointer"
                      data-testid={`legal-dashboard-case-${c.id}`}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('a,button,input')) return;
                        window.location.assign(`/legal/patents/${encodeURIComponent(c.id)}`);
                      }}
                    >
                      <td className="py-3 px-4 font-mono font-semibold text-rose-700 whitespace-nowrap">
                        {c.disclosureTrackingNumber || c.applicationNumber || '—'}
                      </td>
                      <td className="py-3 px-3 text-[11px] font-semibold text-gray-800 uppercase">
                        {c.disclosureTitle}
                      </td>
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        <div className="flex justify-center"><StatusBadge status={c.currentStage} size="sm" /></div>
                      </td>
                      <td className="py-3 px-3 text-center text-gray-600 whitespace-nowrap">
                        {c.updatedAt ? new Date(c.updatedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <Link href={`/legal/patents/${encodeURIComponent(c.id)}`} className="inline-flex items-center gap-1 px-3 py-1.5 font-semibold text-brand bg-rose-50 hover:bg-rose-100 rounded-lg border border-rose-200 transition">
                          Open <ArrowRight className="w-3.5 h-3.5" />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {cases.kind === 'ready' && (
            <div className="px-5 py-3 border-t border-gray-100 bg-gray-50/50 flex flex-wrap items-center gap-2 text-[11px] font-semibold">
              <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                Total Granted: {summary.byStage.GRANTED ?? 0}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-purple-50 text-purple-700 border border-purple-200">
                Total Published: {summary.byStage.PUBLISHING ?? 0}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                Drafting &amp; Filing: {(summary.byStage.DRAFTING ?? 0) + (summary.byStage.FILING ?? 0)}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                Total Rejected: {summary.byStage.REJECTED ?? 0}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-gray-100 text-gray-700 border border-gray-300">
                Total Abandoned: {summary.byStage.ABANDONED ?? 0}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-slate-800 text-white border border-slate-800">
                Overall Total: {cases.cases.length}
              </span>
            </div>
          )}
          </section>
        </div>

        <div className="space-y-6">
          <LeaderboardWidget role="Legal" />
          <CalendarWidget role="Legal" />
        </div>
      </div>
    </PortalShell>
  );
}
