'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CaseOverviewDto } from '@ipr/shared';

export const PAGE_SIZE = 25;

export interface CaseFilters {
  stage: string;
  q: string;
  handlerId: string;
  from: string;
  to: string;
}

export const EMPTY_FILTERS: CaseFilters = { stage: '', q: '', handlerId: '', from: '', to: '' };

export type OverviewState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; data: CaseOverviewDto };

export function buildOverviewQuery(filters: CaseFilters, page: number): string {
  const p = new URLSearchParams();
  if (filters.stage) p.set('stage', filters.stage);
  if (filters.q.trim()) p.set('q', filters.q.trim());
  if (filters.handlerId) p.set('handlerId', filters.handlerId);
  if (filters.from) p.set('from', filters.from);
  if (filters.to) p.set('to', filters.to);
  p.set('limit', String(PAGE_SIZE));
  p.set('offset', String(page * PAGE_SIZE));
  return p.toString();
}

/**
 * Server-side filtered case list. Text search waits briefly after typing so each keystroke
 * does not hit the database; every other filter applies at once. Changing a filter returns to page 1.
 */
export function useCaseOverview(enabled: boolean, debounceMs = 300, initialStage = '') {
  const [filters, setFiltersState] = useState<CaseFilters>({ ...EMPTY_FILTERS, stage: initialStage });
  const [debouncedQ, setDebouncedQ] = useState('');
  const [page, setPage] = useState(0);
  const [state, setState] = useState<OverviewState>({ kind: 'loading' });
  const [tick, setTick] = useState(0);
  const latest = useRef(0);

  // Only the search text waits; clearing it (or any other filter) applies at once.
  useEffect(() => {
    if (filters.q === '') { setDebouncedQ(''); return; }
    const t = setTimeout(() => setDebouncedQ(filters.q), debounceMs);
    return () => clearTimeout(t);
  }, [filters.q, debounceMs]);

  const { stage, handlerId, from, to } = filters;
  useEffect(() => {
    if (!enabled) return;
    const id = ++latest.current;
    setState((s) => (s.kind === 'ready' ? s : { kind: 'loading' }));
    void (async () => {
      try {
        const query = buildOverviewQuery({ stage, handlerId, from, to, q: debouncedQ }, page);
        const res = await fetch(`/api/bff/case-overview?${query}`, { credentials: 'include', cache: 'no-store' });
        const body = await res.json().catch(() => ({}));
        if (id !== latest.current) return; // a newer request superseded this one
        if (!res.ok || !body.overview) throw new Error(body.detail || body.message || 'Unable to load cases.');
        setState({ kind: 'ready', data: body.overview as CaseOverviewDto });
      } catch (err) {
        if (id !== latest.current) return;
        setState({ kind: 'error', message: err instanceof Error ? err.message : 'Unable to load cases.' });
      }
    })();
  }, [enabled, stage, handlerId, from, to, debouncedQ, page, tick]);

  const setFilters = useCallback((patch: Partial<CaseFilters>) => {
    setPage(0);
    setFiltersState((f) => ({ ...f, ...patch }));
  }, []);
  const reset = useCallback(() => { setPage(0); setFiltersState(EMPTY_FILTERS); }, []);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  return { filters, setFilters, reset, page, setPage, state, reload };
}
