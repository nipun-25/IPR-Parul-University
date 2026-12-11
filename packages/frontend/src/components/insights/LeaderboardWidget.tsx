'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Award } from 'lucide-react';
import { formatPoints, type LeaderboardEntry, type LeaderboardRole } from './LeaderboardView';

const SLUG: Record<LeaderboardRole, string> = { Student: 'student', Faculty: 'faculty', Legal: 'legal', Administrator: 'admin' };
type State = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; entries: LeaderboardEntry[] };

/** The top three inventors on the leaderboard, with a link to the full board. Shown on every dashboard. */
export function LeaderboardWidget({ role }: { role: LeaderboardRole }) {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/bff/leaderboard?stage=TOTAL', { credentials: 'include', cache: 'no-store' });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !body.leaderboard) throw new Error(body.detail || body.message || 'Unable to load the leaderboard.');
        if (!cancelled) setState({ kind: 'ready', entries: body.leaderboard.entries as LeaderboardEntry[] });
      } catch (err) {
        if (!cancelled) setState({ kind: 'error', message: err instanceof Error ? err.message : 'Unable to load the leaderboard.' });
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const entries = state.kind === 'ready' ? state.entries : [];
  return (
    <section className="bg-white border border-gray-100 rounded-2xl shadow-sm p-4 text-xs" data-testid="leaderboard-widget">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2"><Award className="w-4 h-4 text-amber-500" />Leaderboard</h2>
        <Link href={`/${SLUG[role]}/leaderboard`} className="inline-block py-1 font-semibold text-brand" data-testid="leaderboard-widget-link">View all</Link>
      </div>
      {state.kind === 'loading' && <p className="text-gray-500">Loading…</p>}
      {state.kind === 'error' && <p role="alert" data-testid="leaderboard-widget-error" className="text-rose-700">{state.message}</p>}
      {state.kind === 'ready' && entries.length === 0 && <p className="text-gray-500" data-testid="leaderboard-widget-empty">No inventions have passed Cell Review yet.</p>}
      {entries.length > 0 && (
        <ol className="space-y-2">
          {entries.slice(0, 3).map((e, i) => (
            <li key={e.rank} className="flex items-center justify-between gap-3" data-testid={`leaderboard-widget-${i + 1}`}>
              <span className="min-w-0"><span className="text-gray-400 mr-2">{e.rank}</span><span className="font-semibold text-gray-900">{e.name}</span><span className="block text-gray-500 truncate pl-5">{e.institute ?? '—'}</span></span>
              <span className="font-bold shrink-0">{formatPoints(e.points)} pts</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
