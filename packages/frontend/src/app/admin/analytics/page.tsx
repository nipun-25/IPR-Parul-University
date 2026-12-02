'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { PortalShell } from '../../../components/layout/PortalShell';
import { useAdminSession } from '../../../components/admin/useAdminSession';
import { formatPoints } from '../../../components/insights/LeaderboardView';

interface Totals { submitted: number; passed: number; filed: number; published: number; fer: number; hearing: number; granted: number; closed: number }
interface YearRow extends Totals { year: number }
interface Person { name: string; institute: string | null; role?: string | null; points: number; projects: number }
interface Analytics {
  year: number | null;
  years: number[];
  totals: Totals;
  monthly: Array<{ month: number; submitted: number; filed: number }>;
  yearly: YearRow[];
  currentStages: Record<string, number>;
  topInnovators: Person[];
  topFaculty: Person[];
  topStudents: Person[];
  instituteRanking: Array<{ institute: string; points: number }>;
}

type State = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; data: Analytics };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const TOTAL_CARDS: Array<[keyof Totals, string]> = [
  ['submitted', 'Submitted'], ['passed', 'Passed Cell Review'], ['filed', 'Filed'], ['published', 'Published'],
  ['fer', 'FER'], ['hearing', 'Hearing'], ['granted', 'Granted'], ['closed', 'Rejected / Abandoned']
];

function Ranking({ title, rows, testId }: { title: string; rows: Array<{ label: string; sub?: string | null; points: number }>; testId: string }) {
  return (
    <section className="bg-white border border-gray-100 rounded-2xl shadow-sm p-4 text-xs" data-testid={testId}>
      <h3 className="font-bold text-gray-900 mb-2">{title}</h3>
      {rows.length === 0 ? <p className="text-gray-500">Nothing to rank yet.</p> : (
        <ol className="space-y-1.5">
          {rows.map((r, i) => (
            <li key={`${r.label}-${i}`} className="flex items-center justify-between gap-3">
              <span className="min-w-0"><span className="text-gray-400 mr-2">{i + 1}</span><span className="font-semibold text-gray-800">{r.label}</span>{r.sub ? <span className="text-gray-500"> · {r.sub}</span> : null}</span>
              <span className="font-bold shrink-0">{formatPoints(r.points)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Administrator: filings by month, stage totals, the annual patent performance tracker and rankings. */
export default function AdminAnalyticsPage() {
  const session = useAdminSession();
  const [year, setYear] = useState('');
  const [state, setState] = useState<State>({ kind: 'loading' });

  const load = useCallback(async (y: string) => {
    setState({ kind: 'loading' });
    try {
      const res = await fetch(`/api/bff/analytics${y ? `?year=${encodeURIComponent(y)}` : ''}`, { credentials: 'include', cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.analytics) throw new Error(body.detail || body.message || 'Unable to load the analytics.');
      setState({ kind: 'ready', data: body.analytics as Analytics });
    } catch (err) {
      setState({ kind: 'error', message: err instanceof Error ? err.message : 'Unable to load the analytics.' });
    }
  }, []);

  useEffect(() => { if (session.status === 'ready') void load(year); }, [session.status, year, load]);

  const user = session.status === 'ready' ? { fullName: session.user.fullName, email: session.user.email } : null;
  const data = state.kind === 'ready' ? state.data : null;
  const peak = data ? Math.max(1, ...data.monthly.map((m) => Math.max(m.submitted, m.filed))) : 1;
  const person = (p: Person) => ({ label: p.name, sub: p.institute, points: p.points });

  return (
    <PortalShell role="Administrator" currentPath="/admin/analytics" title="Analytics" subtitle="Filings, stage totals and the annual patent performance tracker" isBackendConnected={session.status === 'ready'} user={user}>
      <div className="flex items-center justify-end">
        <label className="text-xs text-gray-600 flex items-center gap-2">Year
          <select value={year} onChange={(e) => setYear(e.target.value)} data-testid="analytics-year" className="px-3 py-2 border border-gray-300 rounded-xl bg-white">
            <option value="">All years</option>
            {(data?.years ?? []).map((y) => <option key={y} value={String(y)}>{y}</option>)}
            {year && !(data?.years ?? []).includes(Number(year)) && <option value={year}>{year}</option>}
          </select>
        </label>
      </div>

      {session.status === 'error' && <div role="alert" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs text-rose-700 flex items-center gap-2"><AlertCircle className="w-4 h-4" />{session.message}</div>}
      {state.kind === 'error' && <div role="alert" data-testid="analytics-error" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs text-rose-700 flex items-center gap-2"><AlertCircle className="w-4 h-4" />{state.message}</div>}
      {state.kind === 'loading' && <p className="text-xs text-gray-500" data-testid="analytics-loading">Loading…</p>}

      {data && (
        <>
          <section className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs" data-testid="analytics-totals">
            {TOTAL_CARDS.map(([key, label]) => (
              <div key={key} className="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm" data-testid={`analytics-total-${key}`}>
                <p className="text-gray-500">{label}</p>
                <p className="text-2xl font-bold text-gray-900">{data.totals[key]}</p>
              </div>
            ))}
          </section>

          <section className="bg-white border border-gray-100 rounded-2xl shadow-sm p-4 text-xs" data-testid="analytics-monthly">
            <h3 className="font-bold text-gray-900 mb-3">Month by month {data.year ? `in ${data.year}` : '(all years)'}</h3>
            <div className="flex items-end gap-2 h-40">
              {data.monthly.map((m) => (
                <div key={m.month} className="flex-1 flex flex-col items-center gap-1" data-testid={`month-${m.month}`}>
                  <div className="flex items-end gap-0.5 h-32 w-full justify-center">
                    <div className="w-1/3 bg-blue-500 rounded-t" style={{ height: `${(m.submitted / peak) * 100}%` }} title={`${m.submitted} submitted`} />
                    <div className="w-1/3 bg-emerald-500 rounded-t" style={{ height: `${(m.filed / peak) * 100}%` }} title={`${m.filed} filed`} />
                  </div>
                  <span className="text-[10px] text-gray-500">{MONTHS[m.month - 1]}</span>
                  <span className="text-[10px] text-gray-700" data-testid={`month-${m.month}-counts`}>{m.submitted}/{m.filed}</span>
                </div>
              ))}
            </div>
            <p className="mt-2 text-gray-500"><span className="inline-block w-2.5 h-2.5 bg-blue-500 rounded-sm mr-1" />Submitted <span className="inline-block w-2.5 h-2.5 bg-emerald-500 rounded-sm mx-1 ml-3" />Filed (the counts under each month read submitted / filed)</p>
          </section>

          <section className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-x-auto" data-testid="analytics-tracker">
            <div className="px-4 py-3 border-b border-gray-100"><h3 className="font-bold text-gray-900 text-xs">Annual patent performance tracker</h3><p className="text-[11px] text-gray-500">Each count is placed in the year the event happened: submission, or the first time a case reached the stage.</p></div>
            {data.yearly.length === 0 ? <p className="p-6 text-center text-xs text-gray-500">No submissions yet.</p> : (
              <table className="w-full text-xs">
                <thead><tr className="text-left text-gray-500 border-b border-gray-100">
                  <th className="px-4 py-2">Year</th>{TOTAL_CARDS.map(([k, l]) => <th key={k} className="px-3 py-2 text-right">{l}</th>)}
                </tr></thead>
                <tbody className="divide-y divide-gray-100">
                  {data.yearly.map((y) => (
                    <tr key={y.year} data-testid={`tracker-row-${y.year}`}>
                      <td className="px-4 py-2 font-bold">{y.year}</td>
                      {TOTAL_CARDS.map(([k]) => <td key={k} className="px-3 py-2 text-right">{y[k]}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="grid gap-4 lg:grid-cols-2">
            <Ranking testId="rank-institutes" title="Institutes by points" rows={data.instituteRanking.slice(0, 10).map((i) => ({ label: i.institute, points: i.points }))} />
            <Ranking testId="rank-innovators" title="Top innovators" rows={data.topInnovators.map(person)} />
            <Ranking testId="rank-faculty" title="Top faculty" rows={data.topFaculty.map(person)} />
            <Ranking testId="rank-students" title="Top students" rows={data.topStudents.map(person)} />
          </section>
          <p className="text-[11px] text-gray-500">Points: an invention counts once its case has passed Cell Review; each inventor earns 1 divided by the number of inventors. Faculty and student rankings only include inventors whose e-mail matches a portal account.</p>
        </>
      )}
    </PortalShell>
  );
}
