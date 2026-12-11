'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { AlertCircle, Bell, CheckCheck, ChevronLeft, ChevronRight, Trash2 } from 'lucide-react';
import { PortalShell } from '../layout/PortalShell';
import { usePortalSession } from '../session/usePortalSession';
import { useNotifications } from './useNotifications';
import { NOTIFICATIONS_PATH, formatRelativeTime, safePortalLink } from './time';

type InboxRole = keyof typeof NOTIFICATIONS_PATH;
const PAGE_SIZE = 20;

/** Full notifications page for a role: filter, page through, mark read, delete. */
export function NotificationsInbox({ role }: { role: InboxRole }) {
  const session = usePortalSession(role);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(0);
  const ready = session.status === 'ready';
  const n = useNotifications({ enabled: ready, limit: PAGE_SIZE, offset: page * PAGE_SIZE, unreadOnly });
  const pages = Math.max(1, Math.ceil(n.totalCount / PAGE_SIZE));
  const user = ready ? { fullName: session.user.fullName, email: session.user.email } : null;

  return (
    <PortalShell
      role={role}
      currentPath={NOTIFICATIONS_PATH[role]}
      title="Notifications"
      subtitle="Updates about your disclosures and patent cases"
      isBackendConnected={ready}
      user={user}
      actions={
        <button
          type="button"
          onClick={() => void n.markAllRead()}
          disabled={n.unreadCount === 0}
          data-testid="inbox-mark-all"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-gray-100 hover:bg-gray-200 disabled:opacity-40 text-gray-700 text-xs font-semibold rounded-xl"
        >
          <CheckCheck className="w-3.5 h-3.5" /> Mark all read ({n.unreadCount})
        </button>
      }
    >
      <section className="bg-white border border-gray-100 rounded-2xl p-3 shadow-sm flex items-center justify-between text-xs">
        <label className="inline-flex items-center gap-2 text-gray-700">
          <input type="checkbox" checked={unreadOnly} onChange={(e) => { setUnreadOnly(e.target.checked); setPage(0); }} data-testid="inbox-unread-only" />
          Show unread only
        </label>
        <span className={n.live ? 'text-emerald-600' : 'text-gray-400'}>{n.live ? '● Live updates on' : 'Refreshes every minute'}</span>
      </section>

      {(session.status === 'error' || n.error) && (
        <div role="alert" data-testid="inbox-error" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-center gap-2 text-xs text-rose-700">
          <AlertCircle className="w-4 h-4 shrink-0" />{session.status === 'error' ? session.message : n.error}
        </div>
      )}

      <section className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden text-xs">
        {session.status === 'loading' || (ready && n.loading) ? (
          <div className="py-12 text-center text-gray-500" data-testid="inbox-loading">Loading notifications…</div>
        ) : n.items.length === 0 ? (
          <div className="py-14 text-center text-gray-500 space-y-2" data-testid="inbox-empty">
            <Bell className="w-6 h-6 mx-auto text-gray-300" />
            <p>{unreadOnly ? 'No unread notifications.' : 'You have no notifications yet.'}</p>
          </div>
        ) : (
          <ul className="divide-y divide-gray-100" data-testid="inbox-list">
            {n.items.map((item) => {
              const unread = item.readAt === null;
              const target = safePortalLink(item.link);
              return (
                <li key={item.id} data-testid={`inbox-item-${item.id}`} className={`px-4 py-3.5 flex flex-wrap items-start gap-3 sm:flex-nowrap ${unread ? 'bg-primary-50/40' : ''}`}>
                  <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${unread ? 'bg-brand' : 'bg-gray-200'}`} aria-label={unread ? 'Unread' : 'Read'} />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-gray-900">{item.title}</p>
                    <p className="text-gray-600 mt-0.5">{item.body}</p>
                    <p className="text-[11px] text-gray-400 mt-1">{formatRelativeTime(item.createdAt)} · {new Date(item.createdAt).toLocaleString('en-GB')}</p>
                  </div>
                  <div className="flex w-full items-center justify-end gap-2 shrink-0 sm:w-auto">
                    {target && (
                      <Link href={target} onClick={() => unread && void n.markRead(item.id)} data-testid={`inbox-open-${item.id}`} className="px-2.5 py-1.5 font-semibold text-primary-700 bg-primary-50 hover:bg-primary-100 rounded-lg border border-primary-200">Open</Link>
                    )}
                    {unread && (
                      <button type="button" onClick={() => void n.markRead(item.id)} data-testid={`inbox-read-${item.id}`} className="px-2.5 py-1.5 font-semibold text-gray-700 bg-gray-50 hover:bg-gray-100 rounded-lg border border-canvas-line">Mark read</button>
                    )}
                    <button type="button" onClick={() => void n.remove(item.id)} aria-label="Delete notification" data-testid={`inbox-delete-${item.id}`} className="p-1.5 text-gray-400 hover:text-rose-600 rounded-lg hover:bg-gray-100">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {n.totalCount > PAGE_SIZE && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 text-gray-600">
            <button type="button" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0} data-testid="inbox-prev" className="inline-flex items-center gap-1 disabled:opacity-30"><ChevronLeft className="w-4 h-4" /> Newer</button>
            <span data-testid="inbox-page">Page {page + 1} of {pages} · {n.totalCount} total</span>
            <button type="button" onClick={() => setPage((p) => Math.min(pages - 1, p + 1))} disabled={page >= pages - 1} data-testid="inbox-next" className="inline-flex items-center gap-1 disabled:opacity-30">Older <ChevronRight className="w-4 h-4" /></button>
          </div>
        )}
      </section>
    </PortalShell>
  );
}
