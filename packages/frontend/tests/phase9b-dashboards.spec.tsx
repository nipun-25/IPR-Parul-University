import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import LegalDashboardPage from '../src/app/legal/dashboard/page';
import { CalendarWidget, describeEvent, istDay, monthRange, type CalendarEvent } from '../src/components/insights/CalendarWidget';
import { LeaderboardWidget } from '../src/components/insights/LeaderboardWidget';
import { InsightsRow, JourneyTracker } from '../src/components/insights/InsightsRow';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/legal/dashboard'
}));

const flush = () => new Promise((r) => setTimeout(r, 30));
const settle = async () => { await act(async () => { await flush(); await flush(); }); };
const NOW = new Date();
const thisMonthDay = (d: number) => `${NOW.getFullYear()}-${String(NOW.getMonth() + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const legal = { id: 'l1', email: 'l@paruluniversity.ac.in', fullName: 'Legal One', activeRoles: ['Legal'], legalClassification: 'INTERNAL' };

const ev = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
  kind: 'HEARING', at: `${thisMonthDay(15)}T09:00:00Z`, stage: null, title: 'Smart Irrigation', trackingNumber: 'IPR-1',
  disclosureId: 'd1', patentApplicationId: 'p1', notes: 'Room 4', ...over
});

describe('Phase 9b UI: calendar, leaderboard widget, journey, legal dashboard', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let calls: string[] = [];
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const render = async (el: React.ReactElement) => { await act(async () => { root = createRoot(container); root.render(el); }); await settle(); };
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
  const stub = (routes: Record<string, () => Response>) => {
    calls = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const url = String(input);
      calls.push(url);
      const key = Object.keys(routes).find((k) => url.includes(k));
      return key ? routes[key]() : json({});
    }));
  };
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); });
  afterEach(() => { if (root) { act(() => root?.unmount()); root = null; } container.remove(); vi.unstubAllGlobals(); });

  describe('calendar', () => {
    it('asks for the month, marks days that have events and lists a day on click', async () => {
      stub({ '/calendar': () => json({ success: true, events: [ev(), ev({ kind: 'SUBMITTED', at: `${thisMonthDay(15)}T05:00:00Z`, notes: null })] }) });
      await render(<CalendarWidget role="Legal" />);
      const { from, to } = monthRange(NOW.getFullYear(), NOW.getMonth());
      expect(calls[0]).toBe(`/api/bff/calendar?from=${from}&to=${to}`);
      await act(async () => { q(`calendar-day-${thisMonthDay(15)}`)?.click(); });
      expect(q('calendar-event-HEARING')?.textContent).toContain('Hearing at');
      expect(q('calendar-event-HEARING')?.textContent).toContain('IST');
      expect(q('calendar-event-HEARING')?.textContent).toContain('Room 4');
      expect(q('calendar-event-HEARING')?.querySelector('a')?.getAttribute('href')).toBe('/legal/patents/p1');
      // Submissions are not one of the legend categories, so they are not shown.
      expect(q('calendar-event-SUBMITTED')).toBeNull();
    });

    it('colours stage changes by stage and lists the legend', async () => {
      const d = thisMonthDay(10);
      stub({ '/calendar': () => json({ success: true, events: [ev({ kind: 'STAGE', stage: 'DRAFTING', at: `${d}T05:00:00Z`, notes: null }), ev({ kind: 'STAGE', stage: 'GRANTED', at: `${d}T06:00:00Z`, notes: null })] }) });
      await render(<CalendarWidget role="Student" />);
      const dots = Array.from(q(`calendar-day-${d}`)?.querySelectorAll('span.rounded-full') ?? []).map((s) => s.className);
      expect(dots.some((c) => c.includes('bg-amber-500'))).toBe(true);
      expect(dots.some((c) => c.includes('bg-pink-500'))).toBe(true);
      const legend = q('calendar-legend')?.textContent ?? '';
      for (const l of ['Cell Review', 'Drafting', 'Filing', 'Published', 'FER', 'Hearing', 'Granted', 'Today']) expect(legend).toContain(l);
    });

    it('says a day with nothing on it is empty, and invents no events', async () => {
      stub({ '/calendar': () => json({ success: true, events: [] }) });
      await render(<CalendarWidget role="Student" />);
      await act(async () => { q(`calendar-day-${thisMonthDay(10)}`)?.click(); });
      expect(q('calendar-none')?.textContent).toContain('Nothing on this day');
    });

    it('loads the neighbouring month when the arrows are used', async () => {
      stub({ '/calendar': () => json({ success: true, events: [] }) });
      await render(<CalendarWidget role="Student" />);
      await act(async () => { q('calendar-next')?.click(); });
      await settle();
      const next = new Date(Date.UTC(NOW.getFullYear(), NOW.getMonth() + 1, 1));
      const { from } = monthRange(next.getUTCFullYear(), next.getUTCMonth());
      expect(calls[calls.length - 1]).toContain(`from=${from}`);
    });

    it('links an inventor to the disclosure and an Administrator to the admin page', async () => {
      stub({ '/calendar': () => json({ success: true, events: [ev({ kind: 'STAGE', stage: 'DRAFTING', notes: null })] }) });
      await render(<CalendarWidget role="Student" />);
      await act(async () => { q(`calendar-day-${thisMonthDay(15)}`)?.click(); });
      expect(q('calendar-event-STAGE')?.textContent).toContain('Moved to Drafting');
      expect(q('calendar-event-STAGE')?.querySelector('a')?.getAttribute('href')).toBe('/student/tracking');
      act(() => root?.unmount());
      await render(<CalendarWidget role="Administrator" />);
      await act(async () => { q(`calendar-day-${thisMonthDay(15)}`)?.click(); });
      expect(q('calendar-event-STAGE')?.querySelector('a')?.getAttribute('href')).toBe('/admin/disclosures/d1');
    });

    it('shows the reason when it cannot load', async () => {
      stub({ '/calendar': () => json({ detail: 'Not permitted' }, 403) });
      await render(<CalendarWidget role="Student" />);
      expect(q('calendar-error')?.textContent).toContain('Not permitted');
    });

    it('puts an instant on the Indian calendar day and describes events', () => {
      expect(istDay('2030-01-10T20:00:00Z')).toBe('2030-01-11');
      expect(monthRange(2030, 1)).toEqual({ from: '2030-02-01', to: '2030-02-28' });
      expect(describeEvent(ev({ kind: 'SUBMITTED' }))).toBe('Disclosure submitted');
    });
  });

  describe('leaderboard widget', () => {
    it('shows the top three with a link to the board', async () => {
      const entries = [1, 2, 3, 4].map((r) => ({ rank: r, name: `Person ${r}`, institute: `Inst ${r}`, role: null, points: 5 - r, projects: 1 }));
      stub({ '/leaderboard': () => json({ success: true, leaderboard: { entries } }) });
      await render(<LeaderboardWidget role="Faculty" />);
      expect(q('leaderboard-widget-3')?.textContent).toContain('Person 3');
      expect(q('leaderboard-widget-4')).toBeNull();
      expect(q('leaderboard-widget-link')?.getAttribute('href')).toBe('/faculty/leaderboard');
    });

    it('says so when nobody has passed Cell Review yet', async () => {
      stub({ '/leaderboard': () => json({ success: true, leaderboard: { entries: [] } }) });
      await render(<LeaderboardWidget role="Student" />);
      expect(q('leaderboard-widget-empty')?.textContent).toContain('passed Cell Review');
    });
  });

  describe('journey tracker', () => {
    const item = (over: Record<string, unknown>) => ({ disclosureId: 'd1', trackingNumber: 'IPR-1', title: 'Smart Irrigation', disclosureStatus: 'SUBMITTED', submittedAt: null, patentApplicationId: 'p1', currentStage: 'DRAFTING', stageUpdatedAt: null, handlerAssigned: true, stageHistory: [], ...over });

    it('draws the stage track for a case and a waiting note before Legal is assigned', async () => {
      stub({ '/tracking/mine': () => json({ success: true, items: [item({}), item({ disclosureId: 'd2', title: 'Second', currentStage: null, patentApplicationId: null, handlerAssigned: false })] }) });
      await render(<JourneyTracker role="Student" />);
      expect(q('journey-track-d1')?.textContent).toContain('Drafting');
      expect(q('journey-waiting-d2')?.textContent).toContain('Waiting for the IPR Cell');
    });

    it('says so when nothing has been submitted', async () => {
      stub({ '/tracking/mine': () => json({ success: true, items: [] }) });
      await render(<JourneyTracker role="Faculty" />);
      expect(q('journey-empty')).not.toBeNull();
    });

    it('is shown to inventors only, not on the staff row', async () => {
      stub({ '/tracking/mine': () => json({ success: true, items: [] }), '/calendar': () => json({ events: [] }), '/leaderboard': () => json({ leaderboard: { entries: [] } }) });
      await render(<InsightsRow role="Legal" />);
      expect(q('journey-tracker')).toBeNull();
      expect(q('calendar-widget')).not.toBeNull();
      expect(q('leaderboard-widget')).not.toBeNull();
      act(() => root?.unmount());
      await render(<InsightsRow role="Student" />);
      expect(q('journey-tracker')).not.toBeNull();
    });
  });

  describe('Legal dashboard', () => {
    const cases = [
      { id: 'p1', disclosureId: 'd1', disclosureTitle: 'One', disclosureTrackingNumber: 'IPR-1', currentStage: 'DRAFTING', createdAt: `${NOW.getFullYear()}-02-01T10:00:00Z`, updatedAt: '2026-03-01T10:00:00Z' },
      { id: 'p2', disclosureId: 'd2', disclosureTitle: 'Two', disclosureTrackingNumber: 'IPR-2', currentStage: 'FILING', createdAt: `${NOW.getFullYear() - 1}-02-01T10:00:00Z`, updatedAt: '2026-03-01T10:00:00Z' }
    ];
    const routes = () => ({
      '/auth/session': () => json({ authenticated: true, user: legal, csrfToken: 'c' }),
      '/patents': () => json({ success: true, applications: cases }),
      '/calendar': () => json({ events: [] }),
      '/leaderboard': () => json({ leaderboard: { entries: [] } }),
      '/tracking/mine': () => json({ items: [] })
    });

    it('links each stage counter to the case list for that stage and offers quick links', async () => {
      stub(routes());
      await render(<LegalDashboardPage />);
      expect(q('legal-count-DRAFTING')?.getAttribute('href')).toBe('/legal/patents?stage=DRAFTING');
      expect(q('legal-quick-links')?.textContent).toContain('Leaderboard');
      expect(q('calendar-widget')).not.toBeNull();
    });

    it('counts only the cases opened in the chosen year', async () => {
      stub(routes());
      await render(<LegalDashboardPage />);
      expect(q('legal-open-count')?.textContent).toBe('2');
      const select = q('legal-year') as HTMLSelectElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, String(NOW.getFullYear()));
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(q('legal-open-count')?.textContent).toBe('1');
      expect(q('legal-count-FILING')?.textContent).toContain('0');
    });
  });
});
