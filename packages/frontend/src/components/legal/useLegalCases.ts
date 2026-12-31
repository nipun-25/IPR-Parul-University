'use client';

import { useCallback, useEffect, useState } from 'react';
import type { PatentApplicationListItemDto } from '@ipr/shared';
import { usePortalSession, type PortalSessionState } from '../session/usePortalSession';

export type LegalCasesState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; cases: PatentApplicationListItemDto[] };

/**
 * The signed-in Legal officer's own cases. Visibility is enforced in the database
 * (list_patent_applications_v1 returns only cases where this officer holds the
 * active assignment), so nothing is filtered or invented here.
 */
export function useLegalCases(): { session: PortalSessionState; cases: LegalCasesState; reload: () => void } {
  const session = usePortalSession('Legal');
  const [cases, setCases] = useState<LegalCasesState>({ kind: 'loading' });

  const reload = useCallback(() => {
    setCases({ kind: 'loading' });
    void (async () => {
      try {
        const res = await fetch('/api/bff/patents?limit=100&offset=0', { credentials: 'include' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || data.message || 'Unable to load your patent cases.');
        const list: PatentApplicationListItemDto[] = Array.isArray(data.applications) ? data.applications : [];
        list.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
        setCases({ kind: 'ready', cases: list });
      } catch (err) {
        setCases({ kind: 'error', message: err instanceof Error ? err.message : 'Unable to load your patent cases.' });
      }
    })();
  }, []);

  useEffect(() => {
    if (session.status === 'ready') reload();
  }, [session.status, reload]);

  return { session, cases, reload };
}

export function legalTypeLabel(session: PortalSessionState): string {
  if (session.status !== 'ready') return 'Legal';
  return session.user.legalClassification === 'EXTERNAL'
    ? 'External Legal'
    : session.user.legalClassification === 'INTERN'
      ? 'Staff / Intern'
      : session.user.legalClassification === 'INTERNAL'
        ? 'Internal Legal'
        : 'Legal';
}
