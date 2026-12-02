'use client';

import { useCallback, useEffect, useState } from 'react';
import type { PatentWorkflowDto } from '@ipr/shared';
import { fetchWorkflow } from './api';

/** Loads a case's workflow details (hearing, Cell Review decisions, revision). Pass null to stay idle. */
export function useWorkflow(patentId: string | null) {
  const [workflow, setWorkflow] = useState<PatentWorkflowDto | null>(null);
  const [error, setError] = useState('');

  const reload = useCallback(() => {
    if (!patentId) return;
    fetchWorkflow(patentId)
      .then((w) => { setWorkflow(w); setError(''); })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load workflow details.'));
  }, [patentId]);

  useEffect(() => { reload(); }, [reload]);

  return { workflow, error, reload };
}
