'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { PortalShell } from '../../../components/layout/PortalShell';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { LegalAssignmentDialog } from '../../../components/admin/LegalAssignmentDialog';
import type {
  AdminUserListItemDto,
  DisclosureLegalAssignmentDto,
  PatentApplicationListItemDto,
  PatentStage
} from '@ipr/shared';
import { ALLOWED_STAGE_TRANSITIONS, PATENT_STAGES, PATENT_STAGE_LABELS, isPatentStage } from '@ipr/shared/stages';
import {
  AlertCircle,
  CheckCircle2,
  History,
  UserCheck,
  ShieldAlert,
  Eye,
  X,
  RefreshCw,
  ArrowRightLeft
} from 'lucide-react';

interface AdminSessionUser {
  id: string;
  email: string;
  fullName: string;
  activeRoles: string[];
}

interface DisclosureRow {
  id: string;
  trackingNumber: string | null;
  title: string;
  status: string;
  reviewStatus: string;
  legalClearanceStatus: string;
  createdAt: string;
}

/** Allowed next stages for a case, from the shared lifecycle that mirrors migration 018. */
const nextStagesFor = (stage: string): readonly PatentStage[] =>
  isPatentStage(stage) ? ALLOWED_STAGE_TRANSITIONS[stage] : [];

export default function AdminPatentsPage() {
  const router = useRouter();
  const [sessionUser, setSessionUser] = useState<AdminSessionUser | null>(null);
  const [csrfToken, setCsrfToken] = useState('');
  const [isBackendConnected, setIsBackendConnected] = useState(false);

  const [disclosures, setDisclosures] = useState<DisclosureRow[]>([]);
  const [patents, setPatents] = useState<PatentApplicationListItemDto[]>([]);
  const [legalOfficers, setLegalOfficers] = useState<AdminUserListItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [stageFilter, setStageFilter] = useState('');

  const [actionBanner, setActionBanner] = useState('');
  const [actionError, setActionError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Assignment / Takeover Modal
  const [assignModalDisclosure, setAssignModalDisclosure] = useState<DisclosureRow | null>(null);
  const [assignMode, setAssignMode] = useState<'ASSIGN' | 'TAKEOVER'>('ASSIGN');

  // History Modal
  const [historyDisclosure, setHistoryDisclosure] = useState<DisclosureRow | null>(null);
  const [assignmentHistory, setAssignmentHistory] = useState<DisclosureLegalAssignmentDto[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Patent Stage Transition Modal
  const [transitionPatent, setTransitionPatent] = useState<PatentApplicationListItemDto | null>(null);
  const [toStage, setToStage] = useState<string>('');
  const [transitionReason, setTransitionReason] = useState('');

  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:4000';

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const sessRes = await fetch(`${backendUrl}/api/v1/auth/session`, { credentials: 'include' });
      if (!sessRes.ok) {
        router.push('/login');
        return;
      }
      const sessData = await sessRes.json();
      if (!sessData.authenticated || !sessData.user) {
        router.push('/login');
        return;
      }
      const roles: string[] = Array.isArray(sessData.user.activeRoles) ? sessData.user.activeRoles : [];
      if (!roles.includes('Administrator')) {
        router.push('/unauthorized');
        return;
      }
      setSessionUser(sessData.user);
      setCsrfToken(sessData.csrfToken || '');
      setIsBackendConnected(true);

      const [discRes, patRes, usersRes] = await Promise.all([
        fetch('/api/bff/disclosures', { credentials: 'include' }),
        fetch('/api/bff/patents?limit=50&offset=0', { credentials: 'include' }),
        fetch('/api/bff/admin/users?role=Legal&limit=50&offset=0', { credentials: 'include' })
      ]);

      const discData = await discRes.json().catch(() => ({}));
      const patData = await patRes.json().catch(() => ({}));
      const usersData = await usersRes.json().catch(() => ({}));

      if (!discRes.ok) {
        throw new Error(discData.detail || discData.message || 'Failed to load disclosures.');
      }
      if (!patRes.ok) {
        throw new Error(patData.detail || patData.message || 'Failed to load patent applications.');
      }

      setDisclosures(Array.isArray(discData.disclosures) ? discData.disclosures : []);
      setPatents(Array.isArray(patData.applications) ? patData.applications : []);
      setLegalOfficers(
        Array.isArray(usersData.users)
          ? usersData.users.filter((u: AdminUserListItemDto) => u.status === 'ACTIVE')
          : []
      );
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load Legal & Patent oversight workspace.');
    } finally {
      setLoading(false);
    }
  }, [backendUrl, router]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const filteredDisclosures = useMemo(() => {
    return disclosures.filter((d) => {
      if (d.status === 'DRAFT') return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const matchesTitle = d.title.toLowerCase().includes(q);
        const matchesTrack = (d.trackingNumber || '').toLowerCase().includes(q);
        if (!matchesTitle && !matchesTrack) return false;
      }
      return true;
    });
  }, [disclosures, searchQuery]);

  const filteredPatents = useMemo(() => {
    return patents.filter((p) => {
      if (stageFilter && p.currentStage !== stageFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const matchesTitle = p.disclosureTitle.toLowerCase().includes(q);
        const matchesNum = (p.applicationNumber || '').toLowerCase().includes(q);
        if (!matchesTitle && !matchesNum) return false;
      }
      return true;
    });
  }, [patents, searchQuery, stageFilter]);

  const patentByDisclosure = useMemo(() => {
    const map = new Map<string, PatentApplicationListItemDto>();
    for (const p of patents) {
      const prev = map.get(p.disclosureId);
      if (!prev || p.createdAt > prev.createdAt) map.set(p.disclosureId, p);
    }
    return map;
  }, [patents]);

  const openAssignmentModal = (d: DisclosureRow, mode: 'ASSIGN' | 'TAKEOVER') => {
    setActionError('');
    setAssignMode(mode);
    setAssignModalDisclosure(d);
  };

  const openHistoryModal = async (d: DisclosureRow) => {
    setHistoryDisclosure(d);
    setLoadingHistory(true);
    setAssignmentHistory([]);
    try {
      const res = await fetch(`/api/bff/disclosures/${d.id}/legal-assignment-history`, {
        credentials: 'include'
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.history)) {
        setAssignmentHistory(data.history);
      }
    } finally {
      setLoadingHistory(false);
    }
  };

  const handleTransitionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transitionPatent || submitting) return;
    setActionError('');
    if (!isPatentStage(toStage) || !nextStagesFor(transitionPatent.currentStage).includes(toStage)) {
      setActionError('Choose the next stage for this case.');
      return;
    }
    if (!transitionReason.trim()) {
      setActionError('Transition reason is required.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`/api/bff/patents/${transitionPatent.id}/stage-transition`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken
        },
        credentials: 'include',
        body: JSON.stringify({
          toStage,
          transitionReason: transitionReason.trim()
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.detail || data.message || 'Failed to transition patent stage.');
        return;
      }
      setActionBanner(`Moved "${transitionPatent.disclosureTitle}" to ${isPatentStage(toStage) ? PATENT_STAGE_LABELS[toStage] : toStage}.`);
      setTransitionPatent(null);
      await loadWorkspace();
    } catch {
      setActionError('Network error while transitioning patent stage.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PortalShell
      role="Administrator"
      isBackendConnected={isBackendConnected}
      currentPath="/admin/patents"
      title="Legal Operations & Patent Portfolio Oversight"
      subtitle="Assign submitted disclosures to Internal or External Legal, take over cases, and move patents through their stages"
      actions={
        <button
          type="button"
          onClick={() => void loadWorkspace()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold rounded-xl transition"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      }
    >
      {actionBanner && (
        <div
          role="status"
          data-testid="admin-legal-success-banner"
          className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex items-center justify-between gap-3 text-xs text-emerald-800"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{actionBanner}</span>
          </div>
          <button type="button" onClick={() => setActionBanner('')} aria-label="Dismiss notice">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {(loadError || actionError) && !assignModalDisclosure && !transitionPatent && (
        <div
          role="alert"
          data-testid="admin-legal-error-banner"
          className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-center gap-2 text-xs text-rose-700"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{loadError || actionError}</span>
        </div>
      )}

      {/* Search & Filters */}
      <section className="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm flex flex-wrap items-center gap-3 text-xs">
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search disclosures or patent numbers..."
          aria-label="Search disclosures or patents"
          data-testid="oversight-search-input"
          className="flex-1 min-w-[220px] px-3 py-2 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500"
        />
        <select
          aria-label="Filter by patent stage"
          value={stageFilter}
          onChange={(e) => setStageFilter(e.target.value)}
          data-testid="oversight-stage-filter"
          className="px-3 py-2 border border-gray-300 rounded-xl bg-white"
        >
          <option value="">All Patent Stages</option>
          {PATENT_STAGES.map((s) => (
            <option key={s} value={s}>{PATENT_STAGE_LABELS[s]}</option>
          ))}
        </select>
      </section>

      {/* Disclosures Requiring / Under Legal Oversight */}
      <section className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-gray-900">Institutional Disclosures &amp; Legal Assignments</h2>
          <span className="text-xs text-gray-500">{filteredDisclosures.length} disclosure(s)</span>
        </div>

        {loading ? (
          <div className="py-10 text-center text-xs text-gray-500" data-testid="oversight-loading">
            Loading institutional Legal operations...
          </div>
        ) : filteredDisclosures.length === 0 ? (
          <div className="py-10 text-center text-xs text-gray-500">No disclosures found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-gray-50 border-b border-canvas-line text-gray-500 uppercase tracking-wider text-[11px]">
                  <th className="px-4 py-3 font-semibold">Tracking / Title</th>
                  <th className="px-4 py-3 font-semibold">Disclosure Status</th>
                  <th className="px-4 py-3 font-semibold">Patent Stage</th>
                  <th className="px-4 py-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredDisclosures.map((d) => (
                  <tr key={d.id} className="hover:bg-gray-50/60">
                    <td className="min-w-[14rem] px-4 py-3">
                      <p className="font-mono text-[11px] text-rose-700 font-semibold">
                        {d.trackingNumber || 'DRAFT'}
                      </p>
                      <p className="font-bold text-gray-900">{d.title}</p>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={d.status} size="sm" />
                    </td>
                    <td className="px-4 py-3" data-testid={`disclosure-stage-${d.id}`}>
                      {patentByDisclosure.get(d.id) ? (
                        <StatusBadge status={patentByDisclosure.get(d.id)!.currentStage} size="sm" />
                      ) : (
                        <span className="text-gray-400">Awaiting Legal assignment</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => router.push(`/admin/disclosures/${d.id}`)}
                          data-testid={`view-disclosure-${d.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg border border-blue-200 transition"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>View</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openAssignmentModal(d, 'ASSIGN')}
                          data-testid={`assign-legal-${d.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg border border-indigo-200 transition"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>Assign Legal</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openAssignmentModal(d, 'TAKEOVER')}
                          data-testid={`takeover-legal-${d.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 rounded-lg border border-amber-200 transition"
                        >
                          <ShieldAlert className="w-3.5 h-3.5" />
                          <span>Take Over</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void openHistoryModal(d)}
                          data-testid={`history-legal-${d.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold text-gray-700 bg-gray-50 hover:bg-gray-100 rounded-lg border border-canvas-line transition"
                        >
                          <History className="w-3.5 h-3.5" />
                          <span>History</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Patent Applications Oversight Table */}
      <section className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-gray-900">Patent Applications Portfolio</h2>
          <span className="text-xs text-gray-500">{filteredPatents.length} application(s)</span>
        </div>

        {filteredPatents.length === 0 ? (
          <div className="py-10 text-center text-xs text-gray-500" data-testid="patents-empty">
            No patent applications matched the current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-gray-50 border-b border-canvas-line text-gray-500 uppercase tracking-wider text-[11px]">
                  <th className="px-4 py-3 font-semibold">Patent / Disclosure</th>
                  <th className="px-4 py-3 font-semibold">Current Stage</th>
                  <th className="px-4 py-3 font-semibold">Assigned Counsel</th>
                  <th className="px-4 py-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredPatents.map((p) => (
                  <tr key={p.id} className="hover:bg-gray-50/60">
                    <td className="min-w-[14rem] px-4 py-3">
                      <p className="font-mono text-[11px] text-brand font-semibold">
                        {p.applicationNumber || p.disclosureTrackingNumber || 'DOCKET PENDING'}
                      </p>
                      <p className="font-bold text-gray-900">{p.disclosureTitle}</p>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={p.currentStage} size="sm" />
                    </td>
                    <td className="min-w-[10rem] px-4 py-3 text-gray-700">
                      {p.assignedLegalOfficerName ? (
                        <span>
                          {p.assignedLegalOfficerName}{' '}
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
                            {p.assignedLegalOfficerClassification || 'LEGAL'}
                          </span>
                        </span>
                      ) : (
                        <span className="text-gray-400">Unassigned / Admin Oversight</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {nextStagesFor(p.currentStage).length === 0 ? (
                        <span className="text-xs text-gray-400" data-testid={`patent-closed-${p.id}`}>Case closed</span>
                      ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setActionError('');
                          setTransitionPatent(p);
                          setToStage(nextStagesFor(p.currentStage)[0] ?? '');
                          setTransitionReason('');
                        }}
                        data-testid={`transition-patent-${p.id}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg border border-rose-200 transition"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" />
                        <span>Transition Stage</span>
                      </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {assignModalDisclosure && (
        <LegalAssignmentDialog
          mode={assignMode}
          disclosure={{ id: assignModalDisclosure.id, title: assignModalDisclosure.title }}
          legalOfficers={legalOfficers}
          csrfToken={csrfToken}
          onClose={() => setAssignModalDisclosure(null)}
          onCompleted={(message) => {
            setAssignModalDisclosure(null);
            setActionBanner(message);
            void loadWorkspace();
          }}
        />
      )}

      {/* Assignment History Modal */}
      {historyDisclosure && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="assignment-history-title"
          data-testid="assignment-history-dialog"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-gray-100 space-y-4 text-xs max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h2 id="assignment-history-title" className="text-base font-bold text-gray-900">
                Legal Assignment History
              </h2>
              <button type="button" onClick={() => setHistoryDisclosure(null)} aria-label="Close history dialog">
                <X className="w-5 h-5 text-gray-400" />
              </button>
            </div>
            <p className="font-semibold text-gray-800">{historyDisclosure.title}</p>
            {loadingHistory ? (
              <p className="text-gray-500 py-4">Loading assignment history...</p>
            ) : assignmentHistory.length === 0 ? (
              <p className="text-gray-500 py-4">No Legal assignments recorded for this disclosure yet.</p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {assignmentHistory.map((h) => (
                  <div key={h.id} className="p-3 rounded-xl border border-canvas-line bg-gray-50 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-gray-900">
                        {h.assignedUserName} ({h.assignmentType})
                      </span>
                      <StatusBadge status={h.status} size="sm" />
                    </div>
                    <p className="text-gray-500">
                      Assigned by {h.assignedByEmail} on {new Date(h.assignedAt).toLocaleString()}
                    </p>
                    {h.endedAt && (
                      <p className="text-gray-500">Ended on {new Date(h.endedAt).toLocaleString()}</p>
                    )}
                    {h.notes && <p className="text-gray-700 italic">{h.notes}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}


      {/* Patent Stage Transition Modal */}
      {transitionPatent && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="patent-transition-title"
          data-testid="patent-transition-dialog"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-gray-100 space-y-4 text-xs max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h2 id="patent-transition-title" className="text-base font-bold text-gray-900">
                Transition Patent Stage
              </h2>
              <button type="button" onClick={() => setTransitionPatent(null)} aria-label="Close transition dialog">
                <X className="w-5 h-5 text-gray-400" />
              </button>
            </div>
            <form onSubmit={handleTransitionSubmit} className="space-y-4">
              <p className="font-semibold text-gray-800">{transitionPatent.disclosureTitle}</p>
              <div>
                <label htmlFor="to-stage-select" className="block font-semibold text-gray-700 mb-1">
                  Target Stage
                </label>
                <select
                  id="to-stage-select"
                  value={toStage}
                  onChange={(e) => setToStage(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl bg-white"
                >
                  {transitionPatent && nextStagesFor(transitionPatent.currentStage).map((s) => (
                    <option key={s} value={s}>{PATENT_STAGE_LABELS[s]}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="transition-reason-input" className="block font-semibold text-gray-700 mb-1">
                  Transition Reason
                </label>
                <textarea
                  id="transition-reason-input"
                  rows={3}
                  value={transitionReason}
                  onChange={(e) => setTransitionReason(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl"
                />
              </div>
              {actionError && (
                <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700">
                  {actionError}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
                <button type="button" onClick={() => setTransitionPatent(null)} className="px-4 py-2 bg-gray-100 rounded-xl">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 font-semibold text-white bg-brand hover:bg-brand-hover rounded-xl disabled:opacity-50"
                >
                  {submitting ? 'Saving...' : 'Record Transition'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </PortalShell>
  );
}
