import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import StudentLeaderboardPage from '../src/app/student/leaderboard/page';
import AdminAnalyticsPage from '../src/app/admin/analytics/page';
import { formatPoints } from '../src/components/insights/LeaderboardView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/student/leaderboard'
}));

const flush = () => new Promise((r) => setTimeout(r, 30));
const settle = async () => { await act(async () => { await flush(); await flush(); }); };
const student = { id: 'u1', email: 's@paruluniversity.ac.in', fullName: 'Stu Dent', activeRoles: ['Student'], isActive: true };
const admin = { id: 'u2', email: 'a@paruluniversity.ac.in', fullName: 'Dr Admin', activeRoles: ['Administrator'], isActive: true };

const entry = (rank: number, name: string, points: number, projects = 1) => ({ rank, name, institute: `Inst ${rank}`, role: null, points, projects });

const analytics = (over: Record<string, unknown> = {}) => ({
  year: null,
  years: [2026, 2025],
  totals: { submitted: 4, passed: 3, filed: 1, published: 0, fer: 0, hearing: 0, granted: 0, closed: 1 },
  monthly: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, submitted: i === 2 ? 1 : 0, filed: i === 4 ? 1 : 0 })),
  yearly: [
    { year: 2026, submitted: 3, passed: 2, filed: 1, published: 0, fer: 0, hearing: 0, granted: 0, closed: 0 },
    { year: 2025, submitted: 1, passed: 1, filed: 0, published: 0, fer: 0, hearing: 0, granted: 0, closed: 1 }
  ],
  currentStages: {},
  topInnovators: [{ name: 'Fay Culty', institute: 'Inst A', role: 'Faculty', points: 1.5, projects: 2 }],
  topFaculty: [{ name: 'Fay Culty', institute: 'Inst A', points: 1.5, projects: 2 }],
  topStudents: [],
  instituteRanking: [{ institute: 'Inst A', points: 1.5 }],
  ...over
});

describe('Phase 9a UI: leaderboard and analytics', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let calls: string[] = [];
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const render = async (el: React.ReactElement) => { await act(async () => { root = createRoot(container); root.render(el); }); await settle(); };
  const stub = (user: unknown, handler: (url: string) => Response) => {
    calls = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/auth/session')) return new Response(JSON.stringify({ authenticated: true, user, csrfToken: 'csrf' }));
      return handler(url);
    }));
  };
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); });
  afterEach(() => { if (root) { act(() => root?.unmount()); root = null; } container.remove(); vi.unstubAllGlobals(); });

  describe('leaderboard', () => {
    const board = (entries: unknown[]) => new Response(JSON.stringify({ success: true, leaderboard: { entries } }));

    it('shows a podium and the ranked table, on the Total tab for all years', async () => {
      stub(student, () => board([entry(1, 'Fay Culty', 1.5, 2), entry(2, 'Stu Dent', 0.5), entry(3, 'Third Person', 0.33), entry(4, 'Fourth Person', 0.25)]));
      await render(<StudentLeaderboardPage />);
      expect(calls.find((c) => c.includes('/leaderboard'))).toBe('/api/bff/leaderboard?stage=TOTAL');
      expect(q('podium-1')?.textContent).toContain('Fay Culty');
      expect(q('podium-1')?.textContent).toContain('Gold');
      expect(q('podium-3')?.textContent).toContain('Bronze');
      expect(q('leaderboard-row-4')?.textContent).toContain('Fourth Person');
      expect(q('leaderboard-row-1')?.textContent).toContain('1.5');
    });

    it('asks for the stage and year that are chosen', async () => {
      stub(student, () => board([]));
      await render(<StudentLeaderboardPage />);
      await act(async () => { q('leaderboard-tab-GRANT')?.click(); });
      await settle();
      expect(calls.filter((c) => c.includes('/leaderboard')).pop()).toBe('/api/bff/leaderboard?stage=GRANT');
      const select = q('leaderboard-year') as HTMLSelectElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, String(new Date().getFullYear()));
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await settle();
      expect(calls.filter((c) => c.includes('/leaderboard')).pop()).toBe(`/api/bff/leaderboard?stage=GRANT&year=${new Date().getFullYear()}`);
    });

    it('says so when nothing has reached the stage, instead of showing an empty podium', async () => {
      stub(student, () => board([]));
      await render(<StudentLeaderboardPage />);
      expect(q('leaderboard-empty')?.textContent).toContain('No inventions have reached this stage');
      expect(q('leaderboard-podium')).toBeNull();
    });

    it('shows the reason when it cannot load', async () => {
      stub(student, () => new Response(JSON.stringify({ detail: 'Not permitted' }), { status: 403 }));
      await render(<StudentLeaderboardPage />);
      expect(q('leaderboard-error')?.textContent).toContain('Not permitted');
    });

    it('formats points without trailing zeros', () => {
      expect(formatPoints(1)).toBe('1');
      expect(formatPoints(1.5)).toBe('1.5');
      expect(formatPoints(0.333)).toBe('0.33');
    });
  });

  describe('analytics', () => {
    it('shows totals, the month chart, the yearly tracker and the rankings', async () => {
      stub(admin, () => new Response(JSON.stringify({ success: true, analytics: analytics() })));
      await render(<AdminAnalyticsPage />);
      expect(calls.find((c) => c.includes('/analytics'))).toBe('/api/bff/analytics');
      expect(q('analytics-total-submitted')?.textContent).toContain('4');
      expect(q('analytics-total-closed')?.textContent).toContain('1');
      expect(q('month-3-counts')?.textContent).toBe('1/0');
      expect(q('month-5-counts')?.textContent).toBe('0/1');
      expect(q('tracker-row-2026')?.textContent).toContain('3');
      expect(q('tracker-row-2025')).not.toBeNull();
      expect(q('rank-faculty')?.textContent).toContain('Fay Culty');
      expect(q('rank-students')?.textContent).toContain('Nothing to rank yet');
      expect(q('rank-institutes')?.textContent).toContain('Inst A');
    });

    it('reloads for the chosen year', async () => {
      stub(admin, () => new Response(JSON.stringify({ success: true, analytics: analytics() })));
      await render(<AdminAnalyticsPage />);
      const select = q('analytics-year') as HTMLSelectElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, '2026');
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await settle();
      expect(calls.filter((c) => c.includes('/analytics')).pop()).toBe('/api/bff/analytics?year=2026');
    });

    it('shows an error instead of empty charts when it cannot load', async () => {
      stub(admin, () => new Response(JSON.stringify({ detail: 'Forbidden' }), { status: 403 }));
      await render(<AdminAnalyticsPage />);
      expect(q('analytics-error')?.textContent).toContain('Forbidden');
      expect(q('analytics-totals')).toBeNull();
    });
  });
});
