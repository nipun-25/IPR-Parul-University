'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, ChevronLeft, ChevronRight, RefreshCw, Search } from 'lucide-react';
import type { AuditLogItemDto } from '@ipr/shared';
import { PortalShell } from '../../../components/layout/PortalShell';
import { useAdminSession } from '../../../components/admin/useAdminSession';
import { AUDIT_ACTION_LABELS, summarizeAudit } from '../../../components/audit/summarize';

const PAGE_SIZE = 25;

interface Filters {
  action: string;
  actorEmail: string;
  from: string; // yyyy-mm-dd
  to: string;
}
const EMPTY: Filters = { action: '', actorEmail: '', from: '', to: '' };

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; items: AuditLogItemDto[]; total: number };

/** Local start / end of the chosen day, as ISO timestamps with an offset. */
const startOfDay = (d: string) => new Date(`${d}T00:00:00`).toISOString();
const endOfDay = (d: string) => new Date(`${d}T23:59:59.999`).toISOString();

/** Administrator: the institution-wide audit log (append-only, written by the database). */
export default function AdminAuditPage() {
  const session = useAdminSession();
  const [draft, setDraft] = useState<Filters>(EMPTY);
  const [applied, setApplied] = useState<Filters>(EMPTY);
  const [page, setPage] = useState(0);
  const [state, setState] = useState<LoadState>({ kind: 'loading' });

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) });
      if (applied.action) params.set('action', applied.action);
      if (applied.actorEmail.trim()) params.set('actorEmail', applied.actorEmail.trim());
      if (applied.from) params.set('from', startOfDay(applied.from));
      if (applied.to) params.set('to', endOfDay(applied.to));
      const res = await fetch(`/api/bff/audit-log?${params.toString()}`, { credentials: 'include', cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || data.message || 'Unable to load the audit log.');
      setState({ kind: 'ready', items: Array.isArray(data.items) ? data.items : [], total: Number(data.totalCount ?? 0) });
    } catch (err) {
      setState({ kind: 'error', message: err instanceof Error ? err.message : 'Unable to load the audit log.' });
    }
  }, [applied, page]);

  useEffect(() => {
    if (session.status === 'ready') void load();
  }, [session.status, load]);

  const pages = state.kind === 'ready' ? Math.max(1, Math.ceil(state.total / PAGE_SIZE)) : 1;
  const user = session.status === 'ready' ? { fullName: session.user.fullName, email: session.user.email } : null;
  const apply = (e: React.FormEvent) => { e.preventDefault(); setPage(0); setApplied(draft); };
  const reset = () => { setDraft(EMPTY); setApplied(EMPTY); setPage(0); };

  return (
    <PortalShell
      role="Administrator"
      currentPath="/admin/audit"
      title="Audit Log"
      subtitle="Who did what, and when. Entries are written by the database and can never be edited or deleted."
      isBackendConnected={session.status === 'ready'}
      user={user}
      actions={<button type="button" onClick={() => void load()} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold rounded-xl"><RefreshCw className="w-3.5 h-3.5" /> Refresh</button>}
    >
      <form onSubmit={apply} className="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm grid gap-3 md:grid-cols-5 items-end text-xs" data-testid="audit-filters">
        <label className="block">
          <span className="block font-semibold text-gray-700 mb-1">Action</span>
          <select value={draft.action} onChange={(e) => setDraft({ ...draft, action: e.target.value })} data-testid="audit-filter-action" className="w-full px-3 py-2 border border-gray-300 rounded-xl bg-white">
            <option value="">All actions</option>
            {Object.entries(AUDIT_ACTION_LABELS).map(([a, label]) => <option key={a} value={a}>{label}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="block font-semibold text-gray-700 mb-1">Person (email)</span>
          <input type="search" value={draft.actorEmail} onChange={(e) => setDraft({ ...draft, actorEmail: e.target.value })} placeholder="part of an email" data-testid="audit-filter-actor" className="w-full px-3 py-2 border border-gray-300 rounded-xl" />
        </label>
        <label className="block">
          <span className="block font-semibold text-gray-700 mb-1">From</span>
          <input type="date" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} data-testid="audit-filter-from" className="w-full px-3 py-2 border border-gray-300 rounded-xl" />
        </label>
        <label className="block">
          <span className="block font-semibold text-gray-700 mb-1">To</span>
          <input type="date" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} data-testid="audit-filter-to" className="w-full px-3 py-2 border border-gray-300 rounded-xl" />
        </label>
        <div className="flex gap-2">
          <button type="submit" data-testid="audit-apply" className="inline-flex items-center gap-1.5 px-4 py-2 bg-brand hover:bg-brand-hover text-white font-semibold rounded-xl"><Search className="w-3.5 h-3.5" /> Apply</button>
          <button type="button" onClick={reset} data-testid="audit-reset" className="px-3 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold rounded-xl">Reset</button>
        </div>
      </form>

      {(session.status === 'error' || state.kind === 'error') && (
        <div role="alert" data-testid="audit-error" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-center gap-2 text-xs text-rose-700">
          <AlertCircle className="w-4 h-4 shrink-0" />{session.status === 'error' ? session.message : state.kind === 'error' ? state.message : ''}
        </div>
      )}

      <section className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden text-xs">
        {session.status === 'loading' || state.kind === 'loading' ? (
          <div className="py-12 text-center text-gray-500" data-testid="audit-loading">Loading the audit log…</div>
        ) : state.kind === 'ready' && state.items.length === 0 ? (
          <div className="py-12 text-center text-gray-500" data-testid="audit-empty">No entries match these filters.</div>
        ) : state.kind === 'ready' ? (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left" data-testid="audit-table">
                <thead>
                  <tr className="bg-gray-50 border-b border-canvas-line text-gray-500 uppercase tracking-wider text-[11px]">
                    <th className="px-4 py-3 font-semibold">When</th>
                    <th className="px-4 py-3 font-semibold">Who</th>
                    <th className="px-4 py-3 font-semibold">Action</th>
                    <th className="px-4 py-3 font-semibold">What</th>
                    <th className="px-4 py-3 font-semibold">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {state.items.map((item) => (
                    <tr key={item.id} data-testid={`audit-row-${item.id}`} className="align-top hover:bg-gray-50/60">
                      <td className="px-4 py-3 whitespace-nowrap text-gray-600">{new Date(item.occurredAt).toLocaleString('en-GB')}</td>
                      <td className="px-4 py-3">
                        <span className="block font-semibold text-gray-900">{item.actorEmail ?? 'Not signed in'}</span>
                        {item.actorRoles && <span className="text-gray-500">{item.actorRoles.join(', ')}</span>}
                        {item.ipAddress && <span className="block text-gray-400 font-mono">{item.ipAddress}</span>}
                      </td>
                      <td className="px-4 py-3 font-semibold text-gray-800">{AUDIT_ACTION_LABELS[item.action] ?? item.action}</td>
                      <td className="px-4 py-3 text-gray-700">{summarizeAudit(item) || <span className="text-gray-400">—</span>}</td>
                      <td className="px-4 py-3">
                        <details>
                          <summary className="cursor-pointer text-brand font-semibold">View</summary>
                          <pre className="mt-1 min-w-[16rem] max-w-xs overflow-x-auto bg-gray-50 border border-canvas-line rounded-lg p-2 text-[11px] text-gray-700">{JSON.stringify(item.details, null, 2)}</pre>
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 text-gray-600">
              <button type="button" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0} data-testid="audit-prev" className="inline-flex items-center gap-1 disabled:opacity-30"><ChevronLeft className="w-4 h-4" /> Newer</button>
              <span data-testid="audit-page">Page {page + 1} of {pages} · {state.total} entries</span>
              <button type="button" onClick={() => setPage((p) => Math.min(pages - 1, p + 1))} disabled={page >= pages - 1} data-testid="audit-next" className="inline-flex items-center gap-1 disabled:opacity-30">Older <ChevronRight className="w-4 h-4" /></button>
            </div>
          </>
        ) : null}
      </section>
    </PortalShell>
  );
}
