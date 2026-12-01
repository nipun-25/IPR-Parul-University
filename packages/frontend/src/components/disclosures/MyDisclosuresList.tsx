'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import type { DisclosureListItemDto } from '@ipr/shared';
import { PortalShell } from '../layout/PortalShell';
import { DataTable } from '../ui/DataTable';
import { StatusBadge } from '../ui/StatusBadge';
import { AlertTriangle, Edit3, Eye, Loader2, PlusCircle } from 'lucide-react';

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
    button: 'bg-blue-600 hover:bg-blue-700',
    link: 'hover:text-blue-600',
    action: 'text-blue-600 hover:bg-blue-50'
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

/** DRAFT rows open the role's edit form; everything else opens the live workspace. */
export function disclosureHref(role: ListRole, disc: Pick<DisclosureListItemDto, 'id' | 'status'>): string {
  const slug = role.toLowerCase();
  return disc.status === 'DRAFT'
    ? `/${slug}/disclosures/${encodeURIComponent(disc.id)}/edit`
    : `/disclosures/${encodeURIComponent(disc.id)}`;
}

export function MyDisclosuresList({ role, title, subtitle, createLabel }: MyDisclosuresListProps) {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [user, setUser] = useState<SessionUser | null>(null);
  const slug = role.toLowerCase();
  const theme = THEME[role];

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
      className: 'w-36 font-mono text-xs font-semibold text-gray-500',
      render: (disc: DisclosureListItemDto) =>
        disc.trackingNumber ? disc.trackingNumber : <span className="italic text-gray-400">Draft</span>
    },
    {
      key: 'title',
      header: 'Invention Title',
      render: (disc: DisclosureListItemDto) => (
        <Link href={disclosureHref(role, disc)} className={`font-bold text-gray-900 transition ${theme.link}`}>
          {disc.title || 'Untitled disclosure'}
        </Link>
      )
    },
    {
      key: 'status',
      header: 'Status',
      className: 'w-32',
      render: (disc: DisclosureListItemDto) => <StatusBadge status={disc.status} size="sm" />
    },
    {
      key: 'legalClearanceStatus',
      header: 'Legal Clearance',
      className: 'w-36',
      render: (disc: DisclosureListItemDto) => <StatusBadge status={disc.legalClearanceStatus} size="sm" />
    },
    {
      key: 'createdAt',
      header: 'Created',
      className: 'w-28 text-xs text-gray-600',
      render: (disc: DisclosureListItemDto) => formatListDate(disc.createdAt)
    },
    {
      key: 'updatedAt',
      header: 'Last Updated',
      className: 'w-28 text-xs text-gray-600',
      render: (disc: DisclosureListItemDto) => formatListDate(disc.updatedAt)
    },
    {
      key: 'actions',
      header: 'Actions',
      className: 'w-28 text-right',
      render: (disc: DisclosureListItemDto) =>
        disc.status === 'DRAFT' ? (
          <Link
            href={disclosureHref(role, disc)}
            className="p-1.5 text-amber-600 hover:bg-amber-50 rounded-lg inline-flex items-center gap-1 text-xs font-semibold transition"
            title="Edit Draft"
          >
            <Edit3 className="w-4 h-4" />
            <span>Edit</span>
          </Link>
        ) : (
          <div className="inline-flex items-center gap-2">
            {disc.trackingNumber && (
              <Link
                href={`/${slug}/tracking?tracking=${encodeURIComponent(disc.trackingNumber)}`}
                className="p-1.5 text-gray-600 hover:bg-gray-100 rounded-lg inline-flex items-center gap-1 text-xs font-semibold transition"
                title="Track Patent Progress"
              >
                <span>Track</span>
              </Link>
            )}
            <Link
              href={disclosureHref(role, disc)}
              className={`p-1.5 rounded-lg inline-flex items-center gap-1 text-xs font-semibold transition ${theme.action}`}
              title="Open Workspace"
            >
              <Eye className="w-4 h-4" />
              <span>View</span>
            </Link>
          </div>
        )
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
      {body}
    </PortalShell>
  );
}
