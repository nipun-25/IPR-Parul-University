'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Award } from 'lucide-react';
import { PortalShell } from '../layout/PortalShell';
import { usePortalSession } from '../session/usePortalSession';

export type LeaderboardRole = 'Student' | 'Faculty' | 'Legal' | 'Administrator';

export const LEADERBOARD_TABS = [
  { key: 'TOTAL', label: 'Total' },
  { key: 'FILING', label: 'Filing' },
  { key: 'PUBLICATION', label: 'Publication' },
  { key: 'FER', label: 'FER' },
  { key: 'GRANT', label: 'Grant' }
] as const;

export interface LeaderboardEntry { rank: number; name: string; institute: string | null; role: string | null; points: number; projects: number }

type State = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; entries: LeaderboardEntry[] };

const MEDAL = ['bg-amber-100 border-amber-300 text-amber-800', 'bg-slate-100 border-slate-300 text-slate-700', 'bg-orange-100 border-orange-300 text-orange-800'];
const MEDAL_NAME = ['Gold', 'Silver', 'Bronze'];
export const formatPoints = (p: number) => (Number.isInteger(p) ? String(p) : p.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''));

/**
 * Leaderboard for every signed-in role: inventors ranked by points. An invention counts once its case has passed
 * Cell Review; each inventor earns 1 divided by the number of inventors. The tabs count inventions whose case
 * reached that stage.
 */
export function LeaderboardView({ role, currentPath }: { role: LeaderboardRole; currentPath: string }) {
  const session = usePortalSession(role);
  const [stage, setStage] = useState<string>('TOTAL');
  const [year, setYear] = useState<string>('');
  const [state, setState] = useState<State>({ kind: 'loading' });
  const thisYear = new Date().getFullYear();

  const load = useCallback(async (s: string, y: string) => {
    setState({ kind: 'loading' });
    try {
      const qs = new URLSearchParams({ stage: s });
      if (y) qs.set('year', y);
      const res = await fetch(`/api/bff/leaderboard?${qs.toString()}`, { credentials: 'include', cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.leaderboard) throw new Error(body.detail || body.message || 'Unable to load the leaderboard.');
      setState({ kind: 'ready', entries: body.leaderboard.entries as LeaderboardEntry[] });
    } catch (err) {
      setState({ kind: 'error', message: err instanceof Error ? err.message : 'Unable to load the leaderboard.' });
    }
  }, []);

  useEffect(() => { if (session.status === 'ready') void load(stage, year); }, [session.status, stage, year, load]);

  const user = session.status === 'ready' ? { fullName: session.user.fullName, email: session.user.email } : null;
  const entries = state.kind === 'ready' ? state.entries : [];

  return (
    <PortalShell role={role} currentPath={currentPath} title="Leaderboard" subtitle="Inventors ranked by points" isBackendConnected={session.status === 'ready'} user={user}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="tablist" data-testid="leaderboard-tabs">
          {LEADERBOARD_TABS.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={stage === t.key} onClick={() => setStage(t.key)} data-testid={`leaderboard-tab-${t.key}`}
              className={`px-4 py-2 rounded-xl text-xs font-semibold border ${stage === t.key ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-700 border-gray-200'}`}>{t.label}</button>
          ))}
        </div>
        <label className="text-xs text-gray-600 flex items-center gap-2">Year
          <select value={year} onChange={(e) => setYear(e.target.value)} data-testid="leaderboard-year" className="px-3 py-2 border border-gray-300 rounded-xl bg-white">
            <option value="">All years</option>
            {Array.from({ length: 6 }, (_, i) => thisYear - i).map((y) => <option key={y} value={String(y)}>{y}</option>)}
          </select>
        </label>
      </div>

      {session.status === 'error' && <div role="alert" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs text-rose-700 flex items-center gap-2"><AlertCircle className="w-4 h-4" />{session.message}</div>}
      {state.kind === 'error' && <div role="alert" data-testid="leaderboard-error" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs text-rose-700 flex items-center gap-2"><AlertCircle className="w-4 h-4" />{state.message}</div>}
      {state.kind === 'loading' && <p className="text-xs text-gray-500" data-testid="leaderboard-loading">Loading…</p>}

      {state.kind === 'ready' && entries.length === 0 && (
        <p className="bg-white border border-gray-100 rounded-2xl p-8 text-center text-xs text-gray-500" data-testid="leaderboard-empty">
          No inventions have reached this stage{year ? ` in ${year}` : ''} yet.
        </p>
      )}

      {entries.length > 0 && (
        <>
          <section className="grid gap-3 sm:grid-cols-3" data-testid="leaderboard-podium">
            {entries.slice(0, 3).map((e, i) => (
              <div key={e.rank} className={`border rounded-2xl p-4 text-center ${MEDAL[i]}`} data-testid={`podium-${i + 1}`}>
                <Award className="w-6 h-6 mx-auto" />
                <p className="text-[11px] font-bold uppercase tracking-wide mt-1">{MEDAL_NAME[i]}</p>
                <p className="font-bold text-sm mt-1 truncate">{e.name}</p>
                <p className="text-[11px] truncate">{e.institute ?? '—'}</p>
                <p className="text-xl font-bold mt-1">{formatPoints(e.points)} <span className="text-[11px] font-semibold">pts</span></p>
              </div>
            ))}
          </section>
          <section className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-x-auto">
            <table className="w-full text-xs" data-testid="leaderboard-table">
              <thead><tr className="text-left text-gray-500 border-b border-gray-100"><th className="px-4 py-3">Rank</th><th className="px-4 py-3">Name</th><th className="px-4 py-3">Institute</th><th className="px-4 py-3 text-right">Inventions</th><th className="px-4 py-3 text-right">Points</th></tr></thead>
              <tbody className="divide-y divide-gray-100">
                {entries.map((e) => (
                  <tr key={e.rank} data-testid={`leaderboard-row-${e.rank}`}>
                    <td className="px-4 py-3 font-bold">{e.rank}</td>
                    <td className="px-4 py-3 font-semibold text-gray-900">{e.name}</td>
                    <td className="px-4 py-3 text-gray-600">{e.institute ?? '—'}</td>
                    <td className="px-4 py-3 text-right">{e.projects}</td>
                    <td className="px-4 py-3 text-right font-bold">{formatPoints(e.points)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
      <p className="text-[11px] text-gray-500">An invention counts once its case has passed Cell Review. Each inventor earns 1 divided by the number of inventors on it. The stage tabs count inventions whose case reached that stage.</p>
    </PortalShell>
  );
}
