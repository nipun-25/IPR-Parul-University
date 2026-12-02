'use client';

import { useCallback, useEffect, useState } from 'react';
import type { InstituteDto } from '@ipr/shared';

export type InstitutesState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; institutes: InstituteDto[] };

/** The institute list every institute selection uses. Admin pages pass includeInactive to see deactivated ones too. */
export function useInstitutes(includeInactive = false) {
  const [state, setState] = useState<InstitutesState>({ kind: 'loading' });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setState((s) => (s.kind === 'ready' ? s : { kind: 'loading' }));
    void (async () => {
      try {
        const res = await fetch(`/api/bff/institutes${includeInactive ? '?includeInactive=true' : ''}`, { credentials: 'include', cache: 'no-store' });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !Array.isArray(body.institutes)) throw new Error(body.detail || body.message || 'Unable to load the institute list.');
        if (alive) setState({ kind: 'ready', institutes: body.institutes as InstituteDto[] });
      } catch (err) {
        if (alive) setState({ kind: 'error', message: err instanceof Error ? err.message : 'Unable to load the institute list.' });
      }
    })();
    return () => { alive = false; };
  }, [includeInactive, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { state, reload };
}
