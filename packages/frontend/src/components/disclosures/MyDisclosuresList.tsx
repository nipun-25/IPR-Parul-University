'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import type { DisclosureListItemDto } from '@ipr/shared';
import { PortalShell } from '../layout/PortalShell';
import { DataTable } from '../ui/DataTable';
import { StatusBadge } from '../ui/StatusBadge';
import { AlertTriangle, Clock, Edit3, Eye, Loader2, PlusCircle, Trash2, Undo2 } from 'lucide-react';

type ListRole = 'Student' | 'Faculty';

interface SessionUser {
  fullName?: string;
  email?: string;
}

type LoadState =
  | { kind: 'loading' }
  | { kind: 'unauthenticated' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; disclosures: DisclosureListItemDto[] };

interface MyDisclosuresListProps {
  role: ListRole;
  title: string;
  subtitle: string;
  createLabel: string;
}

const THEME: Record<ListRole, { button: string; link: string; action: string }> = {
  Student: {
    button: 'bg-brand hover:bg-brand-hover',
    link: 'hover:text-brand',
    action: 'text-primary-600 hover:bg-primary-50'
  },
  Faculty: {
    button: 'bg-emerald-600 hover:bg-emerald-700',
    link: 'hover:text-emerald-600',
    action: 'text-emerald-600 hover:bg-emerald-50'
  }
};

export function formatListDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** DRAFT rows open the role's edit form; submitted rows open the role's tracking page. */
export function disclosureHref(role: ListRole, disc: Pick<DisclosureListItemDto, 'id' | 'status'>): string {
  const slug = role.toLowerCase();
  return disc.status === 'DRAFT'
    ? `/${slug}/disclosures/${encodeURIComponent(disc.id)}/edit`
    : `/${slug}/tracking`;
}

/**
 * Withdraw is offered only while the IPR Cell has not accepted the case: it is waiting for assignment or at Cell Review,
 * or it was sent back for revision (a draft that already has a tracking number). The database enforces the same rule.
 */
export function canWithdraw(disc: Pick<DisclosureListItemDto, 'status' | 'trackingNumber'>, stage: string | null | undefined): boolean {
  if (!disc.trackingNumber) return false;
  if (disc.status === 'DRAFT') return true; // returned for revision
  return disc.status === 'SUBMITTED' && (stage === null || stage === undefined || stage === 'CELL_REVIEW');
}

export function MyDisclosuresList({ role, title, subtitle, createLabel }: MyDisclosuresListProps) {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [user, setUser] = useState<SessionUser | null>(null);
  const [csrf, setCsrf] = useState('');
  /** Current patent stage per disclosure id, from the tracking list; a failed load simply hides Withdraw for submitted rows. */
  const [stages, setStages] = useState<Record<string, string | null> | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const slug = role.toLowerCase();
  const theme = THEME[role];

  const sendAction = async (disc: DisclosureListItemDto, kind: 'delete' | 'withdraw', reason?: string) => {
    setBusyId(disc.id);
    setNotice(null);
    try {
      const res = await fetch(kind === 'delete' ? `/api/bff/drafts/${encodeURIComponent(disc.id)}` : `/api/bff/disclosures/${encodeURIComponent(disc.id)}/withdraw`, {
        method: kind === 'delete' ? 'DELETE' : 'POST',
        headers: { ...(kind === 'withdraw' ? { 'Content-Type': 'application/json' } : {}), ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
        credentials: 'include',
        ...(kind === 'withdraw' ? { body: JSON.stringify(reason ? { reason } : {}) } : {})
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.detail || data?.message || (kind === 'delete' ? 'The draft could not be deleted.' : 'The disclosure could not be withdrawn.'));
      setState((old) => old.kind !== 'ready' ? old : {
        kind: 'ready',
        disclosures: kind === 'delete' ? old.disclosures.filter((d) => d.id !== disc.id) : old.disclosures.map((d) => (d.id === disc.id ? { ...d, status: 'WITHDRAWN' } : d))
      });
      setNotice({ kind: 'success', text: kind === 'delete' ? 'The draft and its uploaded files were deleted.' : 'The disclosure was withdrawn. The record is kept, marked as withdrawn.' });
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'The request could not be completed.' });
    } finally {
      setBusyId(null);
    }
  };

  const deleteDraft = (disc: DisclosureListItemDto) => {
    if (!window.confirm(`Delete the draft "${disc.title || 'Untitled disclosure'}" and all its uploaded files? This cannot be undone.`)) return;
    void sendAction(disc, 'delete');
  };

  const withdraw = (disc: DisclosureListItemDto) => {
    const reason = window.prompt(`Withdraw "${disc.title || 'Untitled disclosure'}" (${disc.trackingNumber})? The IPR Cell is told, and you cannot undo this. You may say why (optional):`, '');
    if (reason === null) return;
    void sendAction(disc, 'withdraw', reason.trim());
  };

  useEffect(() => {
    let active = true;

    async function load() {
      try {
        const sessionRes = await fetch('/api/bff/auth/session', {
          method: 'GET',
          credentials: 'include',
          cache: 'no-store'
        });
        const session = await sessionRes.json().catch(() => null);
        if (!active) return;
        if (!sessionRes.ok || !session?.authenticated || !session?.user) {
          setState({ kind: 'unauthenticated' });
          return;
        }
        setUser({ fullName: session.user.fullName, email: session.user.email });
        if (typeof session.csrfToken === 'string') setCsrf(session.csrfToken);

        // Which submitted cases are still before acceptance (best effort; no tracking data means no Withdraw button).
        void fetch('/api/bff/tracking/mine', { method: 'GET', credentials: 'include', cache: 'no-store' })
          .then(async (r) => {
            const t = await r.json().catch(() => null);
            if (!active || !r.ok || !Array.isArray(t?.items)) return;
            setStages(Object.fromEntries((t.items as Array<{ disclosureId: string; currentStage: string | null }>).map((i) => [i.disclosureId, i.currentStage])));
          })
          .catch(() => undefined);

        const listRes = await fetch('/api/bff/disclosures', {
          method: 'GET',
          credentials: 'include',
          cache: 'no-store'
        });
        const data = await listRes.json().catch(() => null);
        if (!active) return;
        if (!listRes.ok || !Array.isArray(data?.disclosures)) {
          setState({
            kind: 'error',
            message: data?.detail || data?.message || 'Unable to load your disclosures. Please try again.'
          });
          return;
        }
        setState({ kind: 'ready', disclosures: data.disclosures as DisclosureListItemDto[] });
      } catch {
        if (active) {
          setState({ kind: 'error', message: 'Network error while loading your disclosures. Please try again.' });
        }
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, []);

  const columns = [
    {
      key: 'trackingNumber',
      header: 'Tracking No.',
      className: 'lg:w-[15%] whitespace-nowrap font-mono text-[10px] font-semibold text-brand',
      render: (disc: DisclosureListItemDto) =>
        disc.trackingNumber ? disc.trackingNumber : <span className="italic text-gray-400">Draft</span>
    },
    {
      key: 'title',
      header: 'Invention Title',
      className: 'lg:w-[27%] text-[11px] break-words',
      render: (disc: DisclosureListItemDto) => (
        <Link href={disclosureHref(role, disc)} className={`font-semibold text-gray-900 uppercase transition ${theme.link}`}>
          {disc.title || 'Untitled disclosure'}
        </Link>
      )
    },
    {
      key: 'status',
      header: 'Status',
      className: 'lg:w-[11%] text-center',
      render: (disc: DisclosureListItemDto) => <div className="flex justify-center"><StatusBadge status={disc.status} size="sm" /></div>
    },
    {
      key: 'currentStage',
      header: 'Stage',
      className: 'lg:w-[12%] text-center',
      render: (disc: DisclosureListItemDto) => {
        const st = stages && disc.id in stages ? stages[disc.id] : null;
        return <div className="flex justify-center">{st ? <StatusBadge status={st} size="sm" /> : <span className="text-xs text-gray-400">—</span>}</div>;
      }
    },
    {
      key: 'createdAt',
      header: 'Created',
      className: 'lg:w-[9%] text-[11px] text-gray-600',
      render: (disc: DisclosureListItemDto) => formatListDate(disc.createdAt)
    },
    {
      key: 'updatedAt',
      header: 'Updated',
      className: 'lg:w-[9%] text-[11px] text-gray-600',
      render: (disc: DisclosureListItemDto) => formatListDate(disc.updatedAt)
    },
    {
      key: 'actions',
      header: 'Actions',
      className: 'lg:w-[17%] text-right text-[11px]',
      render: (disc: DisclosureListItemDto) => {
        const withdrawable = canWithdraw(disc, stages === null || !(disc.id in stages) ? undefined : stages[disc.id]) && (disc.status === 'DRAFT' || (stages !== null && disc.id in stages));
        const withdrawButton = withdrawable ? (
          <button
            type="button"
            disabled={busyId === disc.id}
            onClick={() => withdraw(disc)}
            data-testid={`withdraw-${disc.id}`}
            className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg inline-flex items-center gap-1 text-xs font-semibold transition disabled:opacity-50"
            title="Withdraw this disclosure"
          >
            <Undo2 className="w-4 h-4" />
            <span>Withdraw</span>
          </button>
        ) : null;
        if (disc.status === 'DRAFT') {
          return (
            <div className="inline-flex flex-wrap justify-end gap-1">
              <Link
                href={disclosureHref(role, disc)}
                className="p-1.5 text-amber-600 hover:bg-amber-50 rounded-lg inline-flex items-center gap-1 text-xs font-semibold transition"
                title="Edit Draft"
              >
                <Edit3 className="w-4 h-4" />
                <span>Edit</span>
              </Link>
              {!disc.trackingNumber && (
                <button
                  type="button"
                  disabled={busyId === disc.id}
                  onClick={() => deleteDraft(disc)}
                  data-testid={`delete-draft-${disc.id}`}
                  className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg inline-flex items-center gap-1 text-xs font-semibold transition disabled:opacity-50"
                  title="Delete this draft"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Delete</span>
                </button>
              )}
              {withdrawButton}
            </div>
          );
        }
        return (
          <div className="inline-flex flex-col items-end gap-1">
            <div className="inline-flex items-center gap-1.5">
              {disc.trackingNumber && (
                <Link
                  href={`/${slug}/tracking?tracking=${encodeURIComponent(disc.trackingNumber)}`}
                  className={`p-1 rounded-lg inline-flex items-center gap-1 text-[11px] font-semibold transition ${theme.action}`}
                  title="Track Patent Progress"
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>Track</span>
                </Link>
              )}
              <Link
                href={disclosureHref(role, disc)}
                className={`p-1 rounded-lg inline-flex items-center gap-1 text-[11px] font-semibold transition ${theme.action}`}
                title="Open Workspace"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>View</span>
              </Link>
            </div>
            {withdrawButton}
          </div>
        );
      }
    }
  ];

  let body: React.ReactNode;
  if (state.kind === 'loading') {
    body = (
      <div className="flex items-center gap-2 p-6 text-sm text-gray-500" role="status">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Loading your disclosures…</span>
      </div>
    );
  } else if (state.kind === 'unauthenticated') {
    body = (
      <div className="p-6 rounded-xl border border-amber-200 bg-amber-50 text-sm text-amber-800" role="alert">
        Your session has expired or you are not signed in.{' '}
        <Link href="/login" className="font-semibold underline">
          Sign in
        </Link>{' '}
        to see your disclosures.
      </div>
    );
  } else if (state.kind === 'error') {
    body = (
      <div
        className="flex items-start gap-2 p-6 rounded-xl border border-red-200 bg-red-50 text-sm text-red-700"
        role="alert"
      >
        <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
        <span>{state.message}</span>
      </div>
    );
  } else {
    body = (
      <DataTable
        columns={columns}
        data={state.disclosures}
        rowKey={(d) => d.id}
        emptyMessage="You have not created any disclosures yet."
        searchPlaceholder="Search disclosures by title or tracking number..."
        searchFilter={(disc, q) =>
          (disc.title || '').toLowerCase().includes(q) ||
          (disc.trackingNumber || '').toLowerCase().includes(q)
        }
      />
    );
  }

  return (
    <PortalShell
      role={role}
      currentPath={`/${slug}/disclosures`}
      title={title}
      subtitle={subtitle}
      isBackendConnected={state.kind === 'ready'}
      user={user}
      actions={
        <Link
          href={`/${slug}/create`}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-white text-xs font-semibold rounded-xl shadow-sm transition ${theme.button}`}
        >
          <PlusCircle className="w-4 h-4" />
          <span>{createLabel}</span>
        </Link>
      }
    >
      {notice && (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
          data-testid="list-notice"
          className={`mb-4 rounded-xl border p-3 text-sm ${notice.kind === 'error' ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}
        >
          {notice.text}
        </div>
      )}
      {body}
    </PortalShell>
  );
}
