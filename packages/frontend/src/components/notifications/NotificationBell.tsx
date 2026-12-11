'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bell, CheckCheck } from 'lucide-react';
import { useNotifications } from './useNotifications';
import { NOTIFICATIONS_PATH, formatRelativeTime, safePortalLink } from './time';

type PortalRole = keyof typeof NOTIFICATIONS_PATH;

/**
 * Bell with an unread badge and a dropdown of the latest notifications.
 * Renders nothing until the user is signed in (enabled) and for roles without a notifications inbox.
 */
export function NotificationBell({ role, enabled }: { role: string; enabled: boolean }) {
  const supported = role in NOTIFICATIONS_PATH;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const { items, unreadCount, loading, error, live, markRead, markAllRead } = useNotifications({ enabled: enabled && supported, limit: 8 });

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!enabled || !supported) return null;

  const inboxPath = NOTIFICATIONS_PATH[role as PortalRole];
  const badge = unreadCount > 99 ? '99+' : String(unreadCount);

  const openItem = async (id: string, link: string | null, unread: boolean) => {
    if (unread) await markRead(id);
    setOpen(false);
    const target = safePortalLink(link);
    if (target) router.push(target);
  };

  return (
    <div className="relative" ref={panelRef} data-testid="notification-bell">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
        aria-expanded={open}
        aria-haspopup="true"
        data-testid="notification-bell-button"
        className="relative p-2 rounded-xl text-gray-500 hover:text-gray-800 hover:bg-gray-100 transition focus:outline-none focus:ring-2 focus:ring-brand/40"
      >
        <Bell className="w-5 h-5" />
        {unreadCount > 0 && (
          <span data-testid="notification-badge" className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
            {badge}
          </span>
        )}
      </button>

      {open && (
        <div role="dialog" aria-label="Notifications" data-testid="notification-panel" className="fixed left-2 right-2 top-16 sm:absolute sm:left-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-[22rem] bg-white border border-canvas-line rounded-2xl shadow-xl z-50 text-xs">
          <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
            <span className="font-bold text-gray-900 text-sm">Notifications</span>
            <button
              type="button"
              onClick={() => void markAllRead()}
              disabled={unreadCount === 0}
              data-testid="notification-mark-all"
              className="inline-flex items-center gap-1 font-semibold text-brand disabled:text-gray-300"
            >
              <CheckCheck className="w-3.5 h-3.5" /> Mark all read
            </button>
          </div>

          <ul className="max-h-[min(24rem,55vh)] overflow-y-auto divide-y divide-gray-50">
            {loading && items.length === 0 && <li className="px-4 py-6 text-center text-gray-500">Loading…</li>}
            {error && <li role="alert" className="px-4 py-3 text-rose-700 bg-rose-50">{error}</li>}
            {!loading && !error && items.length === 0 && <li className="px-4 py-8 text-center text-gray-500" data-testid="notification-empty">You have no notifications yet.</li>}
            {items.map((n) => {
              const unread = n.readAt === null;
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => void openItem(n.id, n.link, unread)}
                    data-testid={`notification-item-${n.id}`}
                    className={`w-full text-left px-4 py-3 hover:bg-gray-50 flex gap-2.5 ${unread ? 'bg-primary-50/40' : ''}`}
                  >
                    <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${unread ? 'bg-brand' : 'bg-transparent'}`} aria-label={unread ? 'Unread' : undefined} />
                    <span className="min-w-0">
                      <span className="block font-semibold text-gray-900">{n.title}</span>
                      <span className="block text-gray-600 line-clamp-2">{n.body}</span>
                      <span className="block text-[11px] text-gray-400 mt-0.5">{formatRelativeTime(n.createdAt)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="flex items-center justify-between px-4 py-2.5 border-t border-gray-100 text-[11px]">
            <span className={live ? 'text-emerald-600' : 'text-gray-400'} data-testid="notification-live">{live ? '● Live' : 'Refreshes every minute'}</span>
            <Link href={inboxPath} onClick={() => setOpen(false)} className="inline-block py-1 font-semibold text-brand">View all</Link>
          </div>
        </div>
      )}
    </div>
  );
}
