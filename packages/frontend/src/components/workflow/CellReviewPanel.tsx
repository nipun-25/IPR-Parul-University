'use client';

import React, { useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import type { CellReviewDecision, PatentWorkflowDto } from '@ipr/shared';
import { DetailCard } from '../disclosures/SubmissionDetails';
import { postJson } from './api';

const LABEL: Record<CellReviewDecision, string> = {
  ACCEPTED: 'Accepted',
  REVISION_REQUESTED: 'Revision requested',
  REJECTED: 'Rejected'
};

const fmt = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

interface Props {
  patentId: string;
  workflow: PatentWorkflowDto;
  csrfToken: string;
  onDecided: (message: string) => void;
}

/** Cell Review: accept, request a revision, or reject — with the decision history. Legal and Administrator only. */
export function CellReviewPanel({ patentId, workflow, csrfToken, onDecided }: Props) {
  const [choice, setChoice] = useState<CellReviewDecision | null>(null);
  const [remark, setRemark] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const atCellReview = workflow.currentStage === 'CELL_REVIEW';
  const withInventor = atCellReview && workflow.disclosureStatus !== 'SUBMITTED';
  const canDecide = atCellReview && !withInventor;
  if (!atCellReview && workflow.decisions.length === 0) return null;

  const needsRemark = choice !== null && choice !== 'ACCEPTED';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!choice) return;
    if (needsRemark && !remark.trim()) { setError('A remark is required for this decision.'); return; }
    setBusy(true);
    setError('');
    try {
      await postJson(`/patents/${encodeURIComponent(patentId)}/cell-review`, { decision: choice, ...(remark.trim() ? { remark: remark.trim() } : {}) }, csrfToken, 'Could not record the decision.');
      const message = choice === 'ACCEPTED' ? 'Cell Review accepted. The case moved to Drafting.'
        : choice === 'REJECTED' ? 'The case was rejected and closed.'
        : 'Revision requested. The disclosure is back with the inventor.';
      setChoice(null);
      setRemark('');
      onDecided(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record the decision.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <DetailCard title="Cell Review" icon={<ClipboardCheck className="w-4 h-4 text-indigo-600" />} testId="cell-review-panel">
      {withInventor && (
        <p className="mb-3 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900" data-testid="cell-review-waiting">
          Waiting for the inventor to revise and resubmit the disclosure.
          {workflow.revision && <span className="block mt-1 text-amber-800">Your remark: {workflow.revision.remark}</span>}
        </p>
      )}

      {canDecide && (
        <form onSubmit={submit} className="space-y-3 mb-4" data-testid="cell-review-form">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Cell Review decision">
            {(['ACCEPTED', 'REVISION_REQUESTED', 'REJECTED'] as const).map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={choice === d}
                data-testid={`decision-${d}`}
                onClick={() => { setChoice(d); setError(''); }}
                className={`px-3 py-2 rounded-xl border font-semibold ${choice === d
                  ? d === 'REJECTED' ? 'bg-rose-600 text-white border-rose-600' : d === 'ACCEPTED' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-amber-500 text-white border-amber-500'
                  : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'}`}
              >
                {d === 'ACCEPTED' ? 'Accept' : d === 'REVISION_REQUESTED' ? 'Request revision' : 'Reject'}
              </button>
            ))}
          </div>

          {choice && (
            <>
              <label className="block">
                <span className="block font-semibold text-gray-700 mb-1">
                  {needsRemark ? 'Remark for the inventor (required)' : 'Remark (optional)'}
                </span>
                <textarea
                  value={remark}
                  rows={3}
                  maxLength={2000}
                  onChange={(e) => setRemark(e.target.value)}
                  data-testid="decision-remark"
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl"
                />
              </label>
              <p className="text-gray-500" data-testid="decision-hint">
                {choice === 'ACCEPTED' && 'The case moves to Drafting and the inventor is emailed.'}
                {choice === 'REVISION_REQUESTED' && 'The disclosure goes back to the inventor to edit and resubmit. The case stays at Cell Review.'}
                {choice === 'REJECTED' && 'The case is closed as Rejected. This cannot be undone.'}
              </p>
              {error && <p role="alert" data-testid="decision-error" className="text-rose-700">{error}</p>}
              <button type="submit" disabled={busy} data-testid="decision-submit" className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold rounded-xl">
                {busy ? 'Saving…' : 'Confirm decision'}
              </button>
            </>
          )}
        </form>
      )}

      {workflow.decisions.length > 0 && (
        <ol className="space-y-2" data-testid="decision-history">
          {workflow.decisions.map((d) => (
            <li key={d.id} className="p-3 bg-gray-50 rounded-xl">
              <p className="font-semibold text-gray-900">{LABEL[d.decision]} <span className="font-normal text-gray-500">· {d.decidedBy} · {fmt(d.decidedAt)}</span></p>
              {d.remark && <p className="text-gray-700 mt-0.5">{d.remark}</p>}
            </li>
          ))}
        </ol>
      )}
    </DetailCard>
  );
}
