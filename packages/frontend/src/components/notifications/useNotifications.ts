'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { NotificationItemDto } from '@ipr/shared';

export interface NotificationsState {
  items: NotificationItemDto[];
  totalCount: number;
  unreadCount: number;
  loading: boolean;
  error: string | null;
  /** True when the live stream is connected; otherwise the list refreshes on a timer. */
  live: boolean;
}

export interface UseNotificationsOptions {
  /** Do nothing (no requests, no stream) until the user is signed in. */
  enabled: boolean;
  limit?: number;
  offset?: number;
  unreadOnly?: boolean;
  /** Seconds between refreshes while the live stream is not connected. */
  fallbackPollSeconds?: number;
}

let cachedCsrf: { token: string; at: number } | null = null;

async function getCsrfToken(): Promise<string> {
  if (cachedCsrf && Date.now() - cachedCsrf.at < 10 * 60 * 1000) return cachedCsrf.token;
  const res = await fetch('/api/bff/auth/session', { credentials: 'include', cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  const token = typeof data.csrfToken === 'string' ? data.csrfToken : '';
  if (!token) throw new Error('Your session could not be confirmed. Please sign in again.');
  cachedCsrf = { token, at: Date.now() };
  return token;
}

/** Test helper: forget the cached token. */
export function resetNotificationCsrfCache(): void {
  cachedCsrf = null;
}

/**
 * The signed-in user's notifications, kept current by the live stream
 * (GET /api/bff/notifications/stream). If the stream cannot be opened or drops for good,
 * the list refreshes on a timer instead, and `live` is false so the page can say so.
 */
export function useNotifications(options: UseNotificationsOptions) {
  const { enabled, limit = 20, offset = 0, unreadOnly = false, fallbackPollSeconds = 60 } = options;
  const [state, setState] = useState<NotificationsState>({ items: [], totalCount: 0, unreadCount: 0, loading: true, error: null, live: false });
  const mounted = useRef(true);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ limit: String(limit), offset: String(offset), unreadOnly: String(unreadOnly) });
      const res = await fetch(`/api/bff/notifications?${params.toString()}`, { credentials: 'include', cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!mounted.current) return;
      if (!res.ok) {
        setState((s) => ({ ...s, loading: false, error: data.detail || data.message || 'Unable to load notifications.' }));
        return;
      }
      setState((s) => ({
        ...s,
        items: Array.isArray(data.items) ? data.items : [],
        totalCount: Number(data.totalCount ?? 0),
        unreadCount: Number(data.unreadCount ?? 0),
        loading: false,
        error: null
      }));
    } catch {
      if (mounted.current) setState((s) => ({ ...s, loading: false, error: 'Network error while loading notifications.' }));
    }
  }, [limit, offset, unreadOnly]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void load();
  }, [enabled, load]);

  // Live stream with timer fallback.
  useEffect(() => {
    if (!enabled) return;
    let source: EventSource | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;

    const startPolling = () => {
      if (poll) return;
      poll = setInterval(() => void load(), fallbackPollSeconds * 1000);
    };
    const stopPolling = () => {
      if (poll) clearInterval(poll);
      poll = null;
    };

    if (typeof EventSource === 'undefined') {
      startPolling();
    } else {
      source = new EventSource('/api/bff/notifications/stream', { withCredentials: true });
      source.addEventListener('ready', () => {
        stopPolling();
        if (mounted.current) setState((s) => ({ ...s, live: true }));
        void load(); // catch anything that arrived while the stream was reconnecting
      });
      source.addEventListener('notification', () => void load());
      source.onerror = () => {
        if (mounted.current) setState((s) => ({ ...s, live: false }));
        startPolling();
        // readyState CLOSED means the browser gave up (for example the session ended); otherwise it retries by itself.
      };
    }

    const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      source?.close();
      stopPolling();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, load, fallbackPollSeconds]);

  const mutate = useCallback(async (method: 'POST' | 'DELETE', path: string): Promise<boolean> => {
    try {
      const token = await getCsrfToken();
      const res = await fetch(`/api/bff${path}`, {
        method,
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token },
        body: method === 'POST' ? '{}' : undefined
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (mounted.current) setState((s) => ({ ...s, error: data.detail || data.message || 'That action could not be completed.' }));
        return false;
      }
      await load();
      return true;
    } catch (err) {
      if (mounted.current) setState((s) => ({ ...s, error: err instanceof Error ? err.message : 'That action could not be completed.' }));
      return false;
    }
  }, [load]);

  return {
    ...state,
    reload: load,
    markRead: (id: string) => mutate('POST', `/notifications/${encodeURIComponent(id)}/read`),
    markAllRead: () => mutate('POST', '/notifications/read-all'),
    remove: (id: string) => mutate('DELETE', `/notifications/${encodeURIComponent(id)}`)
  };
}
