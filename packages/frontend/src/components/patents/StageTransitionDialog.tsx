'use client';

import React, { useState } from 'react';
import { X } from 'lucide-react';
import { ALLOWED_STAGE_TRANSITIONS, PATENT_STAGE_LABELS, isPatentStage, nextPatentStage, type PatentStage } from '@ipr/shared/stages';

interface Props {
  patent: { id: string; currentStage: string };
  title: string;
  csrfToken: string;
  onClose: () => void;
  onCompleted: (message: string) => void;
}

/** Move a patent case to its next stage, or close it as Rejected / Abandoned. */
export function StageTransitionDialog({ patent, title, csrfToken, onClose, onCompleted }: Props) {
  const allowed: readonly PatentStage[] = isPatentStage(patent.currentStage) ? ALLOWED_STAGE_TRANSITIONS[patent.currentStage] : [];
  const forward = isPatentStage(patent.currentStage) ? nextPatentStage(patent.currentStage) : null;
  const [toStage, setToStage] = useState<PatentStage | ''>(forward ?? allowed[0] ?? '');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const closing = toStage === 'REJECTED' || toStage === 'ABANDONED';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!toStage || !allowed.includes(toStage)) { setError('Choose the next stage.'); return; }
    if (!note.trim()) { setError('Add a short note explaining this change.'); return; }
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch(`/api/bff/patents/${patent.id}/stage-transition`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
        credentials: 'include',
        body: JSON.stringify({ toStage, transitionReason: note.trim() })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.detail || data.message || 'Could not change the stage.'); return; }
      onCompleted(`Moved "${title}" to ${PATENT_STAGE_LABELS[toStage]}.`);
    } catch {
      setError('Network error while changing the stage.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="stage-dialog-title" data-testid="stage-transition-dialog" className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-gray-100 space-y-4 text-xs max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-gray-100 pb-3">
          <h2 id="stage-dialog-title" className="text-base font-bold text-gray-900">Change stage</h2>
          <button type="button" onClick={onClose} aria-label="Close stage dialog"><X className="w-5 h-5 text-gray-400" /></button>
        </div>
        <form onSubmit={submit} className="space-y-4">
          <p className="text-gray-600">
            <span className="font-semibold text-gray-900">{title}</span> is at{' '}
            <strong>{isPatentStage(patent.currentStage) ? PATENT_STAGE_LABELS[patent.currentStage] : patent.currentStage}</strong>.
          </p>
          <div>
            <label htmlFor="stage-select" className="block font-semibold text-gray-700 mb-1">Move to</label>
            <select id="stage-select" data-testid="stage-select" value={toStage} onChange={(e) => setToStage(e.target.value as PatentStage)} className="w-full px-3 py-2 border border-gray-300 rounded-xl bg-white">
              {allowed.map((s) => <option key={s} value={s}>{s === forward ? `${PATENT_STAGE_LABELS[s]} (next stage)` : `Close as ${PATENT_STAGE_LABELS[s]}`}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="stage-note" className="block font-semibold text-gray-700 mb-1">Note *</label>
            <textarea id="stage-note" data-testid="stage-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-xl" />
          </div>
          {closing && <p className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-900">This closes the case. A closed case cannot be moved again.</p>}
          {error && <div role="alert" data-testid="stage-dialog-error" className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700">{error}</div>}
          <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
            <button type="button" onClick={onClose} className="px-4 py-2 font-medium text-gray-700 bg-gray-100 rounded-xl">Cancel</button>
            <button type="submit" disabled={submitting || allowed.length === 0} data-testid="stage-submit" className="px-4 py-2 font-semibold text-white bg-brand hover:bg-brand-hover rounded-xl disabled:opacity-50">
              {submitting ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
