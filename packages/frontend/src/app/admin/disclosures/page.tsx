'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, Eye, RefreshCw, Search } from 'lucide-react';
import type { DisclosureListItemDto, PatentApplicationListItemDto } from '@ipr/shared';
import { PATENT_STAGES, PATENT_STAGE_LABELS } from '@ipr/shared/stages';
import { PortalShell } from '../../../components/layout/PortalShell';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { useAdminSession } from '../../../components/admin/useAdminSession';

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; disclosures: DisclosureListItemDto[]; patents: PatentApplicationListItemDto[] };

const AWAITING = 'AWAITING_ASSIGNMENT';

function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

/**
 * Administrator: every submitted Student/Faculty disclosure, institution-wide.
 * Shows only what the database returns; drafts are not listed (they have not been
 * submitted to the Administrator yet).
 */
export default function AdminDisclosuresPage() {
  const session = useAdminSession();
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [query, setQuery] = useState('');
  const [stageFilter, setStageFilter] = useState('');

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const [dRes, pRes] = await Promise.all([
        fetch('/api/bff/disclosures', { credentials: 'include' }),
        fetch('/api/bff/patents?limit=100&offset=0', { credentials: 'include' })
      ]);
      const dData = await dRes.json().catch(() => ({}));
      const pData = await pRes.json().catch(() => ({}));
      if (!dRes.ok) throw new Error(dData.detail || dData.message || 'Unable to load disclosures.');
      if (!pRes.ok) throw new Error(pData.detail || pData.message || 'Unable to load patent stages.');
      setState({
        kind: 'ready',
        disclosures: (Array.isArray(dData.disclosures) ? dData.disclosures : []).filter((d: DisclosureListItemDto) => d.status !== 'DRAFT'),
        patents: Array.isArray(pData.applications) ? pData.applications : []
      });
    } catch (err) {
      setState({ kind: 'error', message: err instanceof Error ? err.message : 'Unable to load disclosures.' });
    }
  }, []);

  useEffect(() => {
    if (session.status === 'ready') void load();
  }, [session.status, load]);

  const latestPatent = useMemo(() => {
    const map = new Map<string, PatentApplicationListItemDto>();
    if (state.kind !== 'ready') return map;
    for (const p of state.patents) {
      const prev = map.get(p.disclosureId);
      if (!prev || p.createdAt > prev.createdAt) map.set(p.disclosureId, p);
    }
    return map;
  }, [state]);

  const rows = useMemo(() => {
    if (state.kind !== 'ready') return [];
    const q = query.trim().toLowerCase();
    return state.disclosures.filter((d) => {
      const stage = latestPatent.get(d.id)?.currentStage ?? AWAITING;
      if (stageFilter && stage !== stageFilter) return false;
      if (q && !d.title.toLowerCase().includes(q) && !(d.trackingNumber || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [state, query, stageFilter, latestPatent]);

  const user = session.status === 'ready' ? { fullName: session.user.fullName, email: session.user.email } : null;

  return (
    <PortalShell
      role="Administrator"
      currentPath="/admin/disclosures"
      title="Submitted Disclosures"
      subtitle="Every disclosure submitted by Students and Faculty"
      isBackendConnected={session.status === 'ready'}
      user={user}
      actions={
        <button type="button" onClick={() => void load()} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold rounded-xl transition">
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      }
    >
      <section className="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm flex flex-wrap items-center gap-3 text-xs">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by title or tracking number…" aria-label="Search disclosures" data-testid="admin-disclosure-search" className="w-full pl-8 pr-3 py-2 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500" />
        </div>
        <select aria-label="Filter by patent stage" value={stageFilter} onChange={(e) => setStageFilter(e.target.value)} data-testid="admin-disclosure-stage-filter" className="px-3 py-2 border border-gray-300 rounded-xl bg-white">
          <option value="">All stages</option>
          <option value={AWAITING}>Awaiting Legal assignment</option>
          {PATENT_STAGES.map((s) => <option key={s} value={s}>{PATENT_STAGE_LABELS[s]}</option>)}
        </select>
      </section>

      {(session.status === 'error' || state.kind === 'error') && (
        <div role="alert" data-testid="admin-disclosures-error" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-center gap-2 text-xs text-rose-700">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{session.status === 'error' ? session.message : state.kind === 'error' ? state.message : ''}</span>
        </div>
      )}

      <section className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden">
        {state.kind === 'loading' || session.status === 'loading' ? (
          <div className="py-12 text-center text-xs text-gray-500" data-testid="admin-disclosures-loading">Loading disclosures…</div>
        ) : state.kind === 'ready' && rows.length === 0 ? (
          <div className="py-12 text-center text-xs text-gray-500" data-testid="admin-disclosures-empty">
            {state.disclosures.length === 0 ? 'No disclosures have been submitted yet.' : 'No disclosures match these filters.'}
          </div>
        ) : state.kind === 'ready' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs" data-testid="admin-disclosures-table">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-gray-500 uppercase tracking-wider text-[11px]">
                  <th className="px-4 py-3 font-semibold">Tracking No.</th>
                  <th className="px-4 py-3 font-semibold">Title</th>
                  <th className="px-4 py-3 font-semibold">Last updated</th>
                  <th className="px-4 py-3 font-semibold">Patent stage</th>
                  <th className="px-4 py-3 font-semibold text-right">Open</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map((d) => {
                  const patent = latestPatent.get(d.id);
                  return (
                    <tr key={d.id} className="hover:bg-gray-50/60" data-testid={`admin-disclosure-row-${d.id}`}>
                      <td className="px-4 py-3 font-mono text-[11px] font-semibold text-rose-700">{d.trackingNumber ?? '—'}</td>
                      <td className="px-4 py-3 font-semibold text-gray-900">{d.title}</td>
                      <td className="px-4 py-3 text-gray-600">{formatDate(d.updatedAt)}</td>
                      <td className="px-4 py-3">
                        {patent ? <StatusBadge status={patent.currentStage} size="sm" /> : <span className="text-gray-500">Awaiting Legal assignment</span>}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link href={`/admin/disclosures/${encodeURIComponent(d.id)}`} data-testid={`admin-view-disclosure-${d.id}`} className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg border border-blue-200">
                          <Eye className="w-3.5 h-3.5" /> View
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
    </PortalShell>
  );
}
