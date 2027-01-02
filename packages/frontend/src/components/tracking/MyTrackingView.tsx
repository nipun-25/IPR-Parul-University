'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertCircle, ArrowRight, Clock, RefreshCw, Search } from 'lucide-react';
import type { MyPatentTrackingItemDto } from '@ipr/shared';
import { PATENT_STAGE_LABELS, TERMINAL_PATENT_STAGES, isPatentStage } from '@ipr/shared/stages';
import { PortalShell } from '../layout/PortalShell';
import { StageTrack } from '../patents/StageTrack';
import { StatusBadge } from '../ui/StatusBadge';
import { usePortalSession } from '../session/usePortalSession';
import { RevisionBanner } from '../workflow/RevisionBanner';
import { TrackingCaseExtras } from '../workflow/TrackingCaseExtras';
import { PatentLifecycleTable } from './PatentLifecycleTable';

type TrackingRole = 'Student' | 'Faculty';

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; items: MyPatentTrackingItemDto[] };

const THEME: Record<TrackingRole, { ring: string; button: string; link: string }> = {
  Student: {
    ring: 'ring-2 ring-primary-500 border-primary-300',
    button: 'bg-brand hover:bg-brand-hover text-white',
    link: 'text-primary-700 bg-primary-50 hover:bg-primary-100 border-primary-200'
  },
  Faculty: {
    ring: 'ring-2 ring-emerald-500 border-emerald-300',
    button: 'bg-emerald-600 hover:bg-emerald-700 text-white',
    link: 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border-emerald-200'
  }
};

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function Form2VerificationCard({
  patentId,
  csrfToken,
  onApprove,
  onRequestChanges,
}: {
  patentId: string;
  csrfToken?: string;
  onApprove: () => void;
  onRequestChanges: () => void;
}) {
  const [info, setInfo] = useState<{ status: string | null; dueAt: string | null; remark: string | null; hasForm2Doc: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void fetch(`/api/bff/patents/${encodeURIComponent(patentId)}/form2-verification`, { credentials: 'include', cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setInfo({ status: d.status ?? null, dueAt: d.dueAt ?? null, remark: d.remark ?? null, hasForm2Doc: Boolean(d.hasForm2Doc) });
      })
      .catch(() => undefined);
  }, [patentId]);

  if (!info || (!info.status && !info.hasForm2Doc)) return null;

  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="text-xs space-y-0.5">
        <p className="font-bold text-amber-900">Form 2 Draft Verification</p>
        {info.status === 'PENDING' && (
          <p className="text-amber-800">
            Review the Form 2 draft and approve it to advance to Filing (auto-advances after 7 days if no objection{info.dueAt ? ` — due ${new Date(info.dueAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}` : ''}).
          </p>
        )}
        {info.status === 'CHANGES_REQUESTED' && (
          <p className="text-rose-800 font-medium">
            Changes requested: {info.remark}
          </p>
        )}
        {(info.status === 'APPROVED' || info.status === 'AUTO_APPROVED') && (
          <p className="text-emerald-800 font-medium">
            {info.status === 'AUTO_APPROVED' ? 'Auto-approved after 7-day review window.' : 'Approved by you.'}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {info.hasForm2Doc && (
          <a
            href={`/api/bff/patents/${encodeURIComponent(patentId)}/stage-documents/DRAFTED_FORM2/download`}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-gray-800"
          >
            Download Form 2
          </a>
        )}
        {info.status === 'PENDING' && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await fetch(`/api/bff/patents/${encodeURIComponent(patentId)}/form2-verification/respond`, {
                    method: 'POST',
                    credentials: 'include',
                    headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) },
                    body: JSON.stringify({ action: 'APPROVE' })
                  });
                  if (res.ok) onApprove();
                } finally {
                  setBusy(false);
                }
              }}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white"
            >
              Approve Form 2
            </button>
            <button
              type="button"
              onClick={onRequestChanges}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-700"
            >
              Request Changes
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export function MyTrackingView({ role }: { role: TrackingRole }) {
  const session = usePortalSession(role);
  const searchParams = useSearchParams();
  const highlighted = (searchParams?.get('tracking') ?? '').trim();
  const [query, setQuery] = useState(highlighted);
  const [load, setLoad] = useState<LoadState>({ kind: 'loading' });
  const [changeModalPatentId, setChangeModalPatentId] = useState<string | null>(null);
  const [changeRemark, setChangeRemark] = useState('');
  const [changeBusy, setChangeBusy] = useState(false);
  const [changeError, setChangeError] = useState('');
  const [verifyFeedback, setVerifyFeedback] = useState<string | null>(null);
  const theme = THEME[role];
  const slug = role.toLowerCase();

  useEffect(() => {
    if (highlighted) setQuery(highlighted);
  }, [highlighted]);

  const fetchTracking = useCallback(async () => {
    setLoad({ kind: 'loading' });
    try {
      const res = await fetch('/api/bff/tracking/mine', {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store'
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(data?.items)) {
        setLoad({
          kind: 'error',
          message: data?.detail || data?.message || 'Unable to load your patent tracking status.'
        });
        return;
      }
      setLoad({ kind: 'ready', items: data.items as MyPatentTrackingItemDto[] });
    } catch {
      setLoad({ kind: 'error', message: 'Network error while loading your patent tracking status.' });
    }
  }, []);

  useEffect(() => {
    if (session.status === 'ready') {
      void fetchTracking();
    }
  }, [session.status, fetchTracking]);

  const filtered = useMemo(() => {
    if (load.kind !== 'ready') return [];
    const q = query.trim().toLowerCase();
    if (!q) return load.items;
    return load.items.filter(
      (item) =>
        (item.trackingNumber || '').toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q)
    );
  }, [load, query]);

  const user = session.status === 'ready'
    ? { fullName: session.user.fullName, email: session.user.email }
    : null;

  return (
    <PortalShell
      role={role}
      currentPath={`/${slug}/tracking`}
      title={role === 'Student' ? 'Submission Tracking' : 'Patent Tracking'}
      subtitle="Live patent prosecution status for your submitted disclosures"
      isBackendConnected={session.status === 'ready'}
      user={user}
      actions={
        <button
          type="button"
          onClick={() => void fetchTracking()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold rounded-xl"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      }
    >
      <section className="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm text-xs">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by tracking number or disclosure title…"
            aria-label="Search tracked disclosures"
            data-testid="tracking-search"
            className="w-full pl-8 pr-3 py-2 border border-gray-300 rounded-xl"
          />
        </div>
      </section>

      <RevisionBanner enabled={session.status === 'ready'} role={role} />

      {(session.status === 'error' || load.kind === 'error') && (
        <div
          role="alert"
          data-testid="tracking-error"
          className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-center gap-2 text-xs text-rose-700"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          {session.status === 'error' ? session.message : load.kind === 'error' ? load.message : ''}
        </div>
      )}

      {(session.status === 'loading' || (session.status === 'ready' && load.kind === 'loading')) && (
        <div className="bg-white border border-gray-100 rounded-2xl py-12 text-center text-xs text-gray-500" data-testid="tracking-loading">
          Loading your submitted disclosures…
        </div>
      )}

      {session.status === 'ready' && load.kind === 'ready' && load.items.length === 0 && (
        <div className="bg-white border border-gray-100 rounded-2xl py-12 px-6 text-center space-y-3 text-xs" data-testid="tracking-empty">
          <p className="text-gray-600 font-medium">You have no submitted disclosures yet.</p>
          <Link
            href={`/${slug}/create`}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl font-semibold ${theme.button}`}
          >
            Create Disclosure <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}

      {session.status === 'ready' && load.kind === 'ready' && load.items.length > 0 && filtered.length === 0 && (
        <div className="bg-white border border-gray-100 rounded-2xl py-10 text-center text-xs text-gray-500" data-testid="tracking-no-matches">
          No submitted disclosures match your search.
        </div>
      )}

      {session.status === 'ready' && load.kind === 'ready' && filtered.length > 0 && (
        <div className="space-y-4" data-testid="tracking-list">
          {filtered.map((item) => {
            const isHighlighted =
              Boolean(highlighted) &&
              (item.trackingNumber || '').toLowerCase() === highlighted.toLowerCase();
            const isClosed =
              item.currentStage !== null &&
              isPatentStage(item.currentStage) &&
              TERMINAL_PATENT_STAGES.includes(item.currentStage) &&
              item.currentStage !== 'GRANTED';
            const timeline = [...item.stageHistory].sort((a, b) => a.at.localeCompare(b.at));

            return (
              <article
                key={item.disclosureId}
                data-testid={`tracking-card-${item.disclosureId}`}
                data-highlighted={isHighlighted ? 'true' : undefined}
                className={`bg-white rounded-2xl border p-5 shadow-sm space-y-4 text-xs ${isHighlighted ? theme.ring : 'border-canvas-line'}`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-gray-100 pb-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-brand">Tracking No. {item.trackingNumber ?? '—'}</span>
                      <span className="text-gray-300">•</span>
                      <span className="text-gray-500">Submitted {fmtDate(item.submittedAt)}</span>
                      <span className="text-gray-300">•</span>
                      <span className="text-gray-500">Last updated {fmtDate(item.stageUpdatedAt)}</span>
                      {item.applicationNumber && (
                        <>
                          <span className="text-gray-300">•</span>
                          <span className="font-mono font-semibold text-brand">Application No. {item.applicationNumber}</span>
                        </>
                      )}
                    </div>
                    <h3 className="text-sm font-bold text-gray-900 uppercase">{item.title}</h3>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {item.currentStage === null && !item.handlerAssigned ? (
                      <span
                        data-testid={`tracking-status-${item.disclosureId}`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-semibold"
                      >
                        <Clock className="w-3.5 h-3.5" /> Awaiting Legal assignment
                      </span>
                    ) : item.currentStage !== null ? (
                      <StatusBadge status={item.currentStage} size="sm" />
                    ) : (
                      <span
                        data-testid={`tracking-status-${item.disclosureId}`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-primary-50 border border-primary-200 text-primary-800 font-semibold"
                      >
                        <Clock className="w-3.5 h-3.5" /> Assigned for Legal review
                      </span>
                    )}
                  </div>
                </div>

                {item.currentStage !== null && (
                  <div className="space-y-3">
                    {item.patentApplicationId && (
                      <Form2VerificationCard
                        patentId={item.patentApplicationId}
                        csrfToken={session.status === 'ready' ? session.csrfToken : undefined}
                        onApprove={() => {
                          setVerifyFeedback('Form 2 approved! Case moved to Filing.');
                          void fetchTracking();
                        }}
                        onRequestChanges={() => {
                          setChangeModalPatentId(item.patentApplicationId!);
                          setChangeRemark('');
                          setChangeError('');
                        }}
                      />
                    )}
                    {isClosed && (
                      <p className="text-rose-700 font-semibold" data-testid={`tracking-closed-${item.disclosureId}`}>
                        {item.disclosureStatus === 'WITHDRAWN'
                          ? 'You withdrew this disclosure, so the case is closed.'
                          : `This patent case was closed at ${PATENT_STAGE_LABELS[item.currentStage]}.`}
                      </p>
                    )}

                    <PatentLifecycleTable
                      patentApplicationId={item.patentApplicationId}
                      trackingNumber={item.trackingNumber}
                      currentStage={item.currentStage}
                      timeline={timeline}
                    />

                    {item.patentApplicationId && (
                      <TrackingCaseExtras patentApplicationId={item.patentApplicationId} disclosureId={item.disclosureId} csrfToken={session.csrfToken} />
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {verifyFeedback && (
        <div className="fixed bottom-4 right-4 z-50 bg-gray-900 text-white text-xs px-4 py-2.5 rounded-xl shadow-lg flex items-center gap-3">
          <span>{verifyFeedback}</span>
          <button type="button" onClick={() => setVerifyFeedback(null)} className="text-gray-300 hover:text-white font-bold">✕</button>
        </div>
      )}

      {changeModalPatentId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setChangeModalPatentId(null)}>
          <div className="bg-white rounded-2xl border border-gray-200 shadow-xl w-full max-w-md p-5 space-y-3 text-xs" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-gray-100 pb-2">
              <h3 className="text-sm font-bold text-gray-900">Request Changes in Form 2</h3>
              <button type="button" onClick={() => setChangeModalPatentId(null)} className="text-gray-400 hover:text-gray-600 font-bold">✕</button>
            </div>
            <label className="block space-y-1">
              <span className="font-semibold text-gray-700">Describe the changes needed *</span>
              <textarea
                rows={4}
                value={changeRemark}
                onChange={(e) => setChangeRemark(e.target.value)}
                placeholder="Mention the sections, claims, or details that need correction..."
                className="w-full px-3 py-2 border border-gray-300 rounded-xl"
              />
            </label>
            {changeError && <p className="text-rose-700 font-medium">{changeError}</p>}
            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
              <button type="button" onClick={() => setChangeModalPatentId(null)} className="px-3.5 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 font-semibold text-gray-700">
                Cancel
              </button>
              <button
                type="button"
                disabled={changeBusy}
                onClick={async () => {
                  if (!changeRemark.trim()) {
                    setChangeError('Please describe the changes needed in Form 2.');
                    return;
                  }
                  setChangeBusy(true);
                  setChangeError('');
                  try {
                    const res = await fetch(`/api/bff/patents/${encodeURIComponent(changeModalPatentId)}/form2-verification/respond`, {
                      method: 'POST',
                      credentials: 'include',
                      headers: { 'Content-Type': 'application/json', ...(session.status === 'ready' && session.csrfToken ? { 'X-CSRF-Token': session.csrfToken } : {}) },
                      body: JSON.stringify({ action: 'REQUEST_CHANGES', remark: changeRemark.trim() })
                    });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok) throw new Error(data.detail || data.message || 'Could not submit change request.');
                    setChangeModalPatentId(null);
                    setVerifyFeedback('Change request sent to Legal.');
                    void fetchTracking();
                  } catch (err) {
                    setChangeError(err instanceof Error ? err.message : 'Could not submit change request.');
                  } finally {
                    setChangeBusy(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-50 text-white font-semibold"
              >
                {changeBusy ? 'Submitting…' : 'Submit Request'}
              </button>
            </div>
          </div>
        </div>
      )}
    </PortalShell>
  );
}
