'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { isPatentStage } from '@ipr/shared/stages';
import { CheckCircle2, RefreshCw, UserCheck, X } from 'lucide-react';
import type { AdminUserListItemDto, CaseOverviewItemDto } from '@ipr/shared';
import { PortalShell } from '../../../components/layout/PortalShell';
import { useAdminSession } from '../../../components/admin/useAdminSession';
import { BulkAssignDialog } from '../../../components/admin/BulkAssignDialog';
import { CaseOverviewPanel } from '../../../components/cases/CaseOverviewPanel';
import { useCaseOverview } from '../../../components/cases/useCaseOverview';

/**
 * Administrator: every submitted Student/Faculty disclosure, institution-wide, with
 * a tab per patent stage, server-side filters and bulk assignment of Legal officers.
 * Shows only what the database returns; drafts never appear unless they are a case
 * that was sent back to its inventor for a revision.
 */
export default function AdminDisclosuresPage() {
  const session = useAdminSession();
  const ready = session.status === 'ready';
  const stageParam = useSearchParams().get('stage') ?? '';
  const overview = useCaseOverview(ready, 300, isPatentStage(stageParam) ? stageParam : '');
  const [officers, setOfficers] = useState<AdminUserListItemDto[]>([]);
  const [selected, setSelected] = useState<Map<string, string>>(new Map());
  const [showBulk, setShowBulk] = useState(false);
  const [banner, setBanner] = useState('');

  useEffect(() => {
    if (!ready) return;
    void fetch('/api/bff/admin/users?role=Legal&limit=100&offset=0', { credentials: 'include' })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (res.ok && Array.isArray(data.users)) setOfficers(data.users);
      })
      .catch(() => undefined);
  }, [ready]);

  const toggle = useCallback((id: string, title = '') => {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(id)) next.delete(id); else next.set(id, title);
      return next;
    });
  }, []);

  const items = overview.state.kind === 'ready' ? overview.state.data.items : [];
  const titleOf = (id: string) => items.find((i) => i.disclosureId === id)?.title ?? '';

  const togglePage = (page: CaseOverviewItemDto[], on: boolean) =>
    setSelected((prev) => {
      const next = new Map(prev);
      for (const i of page) { if (on) next.set(i.disclosureId, i.title); else next.delete(i.disclosureId); }
      return next;
    });

  const user = ready ? { fullName: session.user.fullName, email: session.user.email } : null;
  const csrf = ready ? session.csrfToken : '';

  return (
    <PortalShell
      role="Administrator"
      currentPath="/admin/disclosures"
      title="Submitted Disclosures"
      subtitle="Every disclosure submitted by Students and Faculty"
      isBackendConnected={ready}
      user={user}
      actions={
        <button type="button" onClick={overview.reload} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold rounded-xl transition">
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      }
    >
      {banner && (
        <div role="status" data-testid="admin-list-banner" className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex items-center justify-between gap-3 text-xs text-emerald-800">
          <span className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4" />{banner}</span>
          <button type="button" onClick={() => setBanner('')} aria-label="Dismiss notice"><X className="w-4 h-4" /></button>
        </div>
      )}

      {session.status === 'error' && (
        <div role="alert" data-testid="admin-disclosures-error" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs text-rose-700">{session.message}</div>
      )}

      {selected.size > 0 && (
        <div data-testid="bulk-bar" className="bg-rose-50 border border-rose-200 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-900">
          <span data-testid="bulk-count" className="font-semibold">{selected.size} selected</span>
          <div className="flex gap-2">
            <button type="button" onClick={() => setSelected(new Map())} data-testid="bulk-clear" className="px-3 py-2 bg-white border border-rose-200 rounded-xl font-semibold">Clear</button>
            <button type="button" onClick={() => setShowBulk(true)} data-testid="bulk-open" className="inline-flex items-center gap-1.5 px-3 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-semibold"><UserCheck className="w-3.5 h-3.5" /> Assign Legal</button>
          </div>
        </div>
      )}

      <CaseOverviewPanel
        role="Administrator"
        accent="bg-rose-600"
        state={overview.state}
        filters={overview.filters}
        setFilters={overview.setFilters}
        reset={overview.reset}
        page={overview.page}
        setPage={overview.setPage}
        officers={officers}
        selected={new Set(selected.keys())}
        onToggle={(id) => toggle(id, titleOf(id))}
        onTogglePage={togglePage}
        openHref={(c) => `/admin/disclosures/${encodeURIComponent(c.disclosureId)}`}
      />

      {showBulk && (
        <BulkAssignDialog
          disclosures={[...selected.entries()].map(([id, title]) => ({ id, title }))}
          legalOfficers={officers}
          csrfToken={csrf}
          onClose={() => setShowBulk(false)}
          onCompleted={(message) => { setShowBulk(false); setSelected(new Map()); setBanner(message); overview.reload(); }}
        />
      )}
    </PortalShell>
  );
}
