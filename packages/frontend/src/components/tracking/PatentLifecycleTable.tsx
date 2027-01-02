'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Clock, Download, MessageSquare, SkipForward, Trash2, Upload, X } from 'lucide-react';
import type { PatentStage } from '@ipr/shared';

type StageDocType =
  | 'PATSEER_REPORT'
  | 'DRAFTED_FORM2'
  | 'PAYMENT_RECEIPT'
  | 'PUBLISHED_PATENT'
  | 'FER_REPORT'
  | 'FER_REPLY'
  | 'HEARING_DOCUMENT'
  | 'GRANTED_DOCUMENT';

const LIFECYCLE_STAGES: Array<{
  stage: PatentStage;
  label: string;
  docSlots: Array<{ docType: StageDocType; shortLabel: string }>;
}> = [
  { stage: 'CELL_REVIEW', label: 'CELL REVIEW', docSlots: [{ docType: 'PATSEER_REPORT', shortLabel: 'PatSeer' }] },
  { stage: 'DRAFTING', label: 'DRAFTING', docSlots: [{ docType: 'DRAFTED_FORM2', shortLabel: 'Form 2' }] },
  { stage: 'FILING', label: 'FILING', docSlots: [{ docType: 'PAYMENT_RECEIPT', shortLabel: 'Receipt' }] },
  { stage: 'PUBLISHING', label: 'PUBLISHED', docSlots: [{ docType: 'PUBLISHED_PATENT', shortLabel: 'Published' }] },
  {
    stage: 'FER',
    label: 'FER (FIRST EXAM REPORT)',
    docSlots: [
      { docType: 'FER_REPORT', shortLabel: 'FER Report' },
      { docType: 'FER_REPLY', shortLabel: 'FER Reply' }
    ]
  },
  { stage: 'HEARING', label: 'HEARING', docSlots: [{ docType: 'HEARING_DOCUMENT', shortLabel: 'Hearing Doc' }] },
  { stage: 'GRANTED', label: 'GRANTED', docSlots: [{ docType: 'GRANTED_DOCUMENT', shortLabel: 'Granted Doc' }] },
];

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' });

interface Props {
  patentApplicationId: string | null;
  trackingNumber?: string | null;
  currentStage: string;
  timeline: Array<{ stage: string; at: string }>;
  canManageDocs?: boolean;
  csrfToken?: string;
  onChangeStage?: () => void;
  notesCount?: number;
  onOpenAllNotes?: () => void;
}

export function PatentLifecycleTable({
  patentApplicationId,
  trackingNumber,
  currentStage,
  timeline,
  canManageDocs = false,
  csrfToken = '',
  onChangeStage,
  notesCount,
  onOpenAllNotes
}: Props) {
  const [docs, setDocs] = useState<Record<string, boolean>>({});
  const [busyDoc, setBusyDoc] = useState<string | null>(null);
  const [notesStage, setNotesStage] = useState<{ stage: PatentStage; label: string } | null>(null);
  const [notes, setNotes] = useState<Array<{ id?: string; toStage?: string; fromStage?: string | null; note?: string; transitionedBy?: string; transitionedAt?: string }>>([]);
  const [loadingNotes, setLoadingNotes] = useState(false);

  const loadDocs = useCallback(() => {
    if (!patentApplicationId) return;
    fetch(`/api/bff/patents/${encodeURIComponent(patentApplicationId)}/stage-documents`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        if (!body || !Array.isArray(body.documents)) return;
        const map: Record<string, boolean> = {};
        for (const d of body.documents) {
          if (d?.docType) map[d.docType] = true;
        }
        setDocs(map);
      })
      .catch(() => {});
  }, [patentApplicationId]);

  useEffect(() => {
    loadDocs();
  }, [loadDocs]);

  const handleUpload = async (docType: StageDocType, file: File | undefined) => {
    if (!file || !patentApplicationId || !canManageDocs) return;
    setBusyDoc(docType);
    try {
      const bytes = await file.arrayBuffer();
      const res = await fetch(`/api/bff/patents/${encodeURIComponent(patentApplicationId)}/stage-documents?docType=${docType}`, {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name),
          'X-CSRF-Token': csrfToken
        },
        credentials: 'include',
        body: bytes
      });
      if (res.ok) loadDocs();
    } finally {
      setBusyDoc(null);
    }
  };

  const handleDelete = async (docType: StageDocType) => {
    if (!patentApplicationId || !canManageDocs) return;
    setBusyDoc(docType);
    try {
      const res = await fetch(`/api/bff/patents/${encodeURIComponent(patentApplicationId)}/stage-documents/${docType}/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
        credentials: 'include',
        body: JSON.stringify({})
      });
      if (res.ok) loadDocs();
    } finally {
      setBusyDoc(null);
    }
  };

  const openStageNotes = (stage: PatentStage, label: string) => {
    setNotesStage({ stage, label });
    if (!patentApplicationId) return;
    setLoadingNotes(true);
    fetch(`/api/bff/patents/${encodeURIComponent(patentApplicationId)}/workflow`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        const raw = body?.stageHistory ?? body?.workflow?.stageHistory;
        const list = Array.isArray(raw) ? raw : [];
        const rawDecisions = body?.decisions ?? body?.workflow?.decisions;
        const decisions = Array.isArray(rawDecisions)
          ? rawDecisions.map((d: { id?: string; decision?: string; remark?: string; decidedBy?: string; decidedAt?: string }) => ({
              id: d.id,
              toStage: 'CELL_REVIEW',
              note: d.remark ? `${d.decision}: ${d.remark}` : d.decision,
              transitionedBy: d.decidedBy,
              transitionedAt: d.decidedAt
            }))
          : [];
        if (stage === ('ALL' as PatentStage)) {
          setNotes([...decisions, ...list]);
        } else if (stage === 'CELL_REVIEW') {
          setNotes([...decisions, ...list.filter((n: { toStage?: string; fromStage?: string | null }) => n.toStage === 'CELL_REVIEW' || n.fromStage === 'CELL_REVIEW')]);
        } else {
          setNotes(list.filter((n: { toStage?: string; fromStage?: string | null }) => n.toStage === stage || n.fromStage === stage));
        }
      })
      .catch(() => setNotes([]))
      .finally(() => setLoadingNotes(false));
  };

  const currentIdx = LIFECYCLE_STAGES.findIndex((s) => s.stage === currentStage);
  const stageNumber = currentIdx >= 0 ? currentIdx + 1 : 1;

  const timelineMap = new Map<string, string>();
  for (const entry of timeline) {
    timelineMap.set(entry.stage, entry.at);
  }

  return (
    <div className="rounded-xl border border-gray-200 bg-white overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 bg-gray-50/60">
        <span className="text-[11px] font-bold uppercase tracking-wider text-gray-700">
          PATENT CASE LIFECYCLE
        </span>
        <div className="flex items-center gap-3">
          <span className="text-xs font-medium text-gray-500">
            Stage {stageNumber} of 7
          </span>
          <button
            type="button"
            onClick={() => openStageNotes('ALL' as PatentStage, 'All Stages')}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-gray-700 bg-white border border-gray-300 hover:bg-gray-100 rounded-lg transition"
          >
            <MessageSquare className="w-3 h-3" />
            Notes{typeof notesCount === 'number' ? ` (${notesCount})` : ''}
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-[11px]">
          <thead>
            <tr className="border-b border-gray-200 text-[10px] uppercase tracking-wider text-gray-500">
              <th className="py-2 px-2.5 text-center font-semibold">Stage</th>
              <th className="py-2 px-2 text-center font-semibold">Status</th>
              <th className="py-2 px-2 text-center font-semibold">Date</th>
              <th className="py-2 px-2 text-center font-semibold">Notes</th>
              <th className="py-2 px-2.5 text-center font-semibold">Documents</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {LIFECYCLE_STAGES.map((row, idx) => {
              const isActive = row.stage === currentStage;
              const isCompleted = currentIdx > idx || (currentStage === 'GRANTED' && row.stage === 'GRANTED');
              const isSkipped = currentStage === 'GRANTED' && row.stage === 'HEARING' && !timelineMap.has('HEARING');
              const dateVal = timelineMap.get(row.stage);

              return (
                <tr
                  key={row.stage}
                  onClick={(e) => {
                    if (!isActive || currentStage === 'GRANTED' || !onChangeStage) return;
                    if ((e.target as HTMLElement).closest('a,button,input,label')) return;
                    onChangeStage();
                  }}
                  className={`${isActive ? `border-l-4 border-l-brand bg-rose-50/70${currentStage !== 'GRANTED' && onChangeStage ? ' cursor-pointer hover:bg-rose-100/70' : ''}` : 'hover:bg-gray-50/60'}`}
                >
                  <td className={`py-2.5 px-2.5 font-bold text-center ${isActive ? 'text-brand' : 'text-gray-900'}`}>
                    {row.label}
                  </td>
                  <td className="py-2.5 px-2 whitespace-nowrap text-center">
                    {isSkipped ? (
                      <span className="inline-flex items-center justify-center gap-1 min-w-[88px] px-2 py-0.5 rounded-full bg-gray-100 border border-gray-300 text-gray-600 text-[10px] font-bold uppercase">
                        <SkipForward className="w-3 h-3" /> Skipped
                      </span>
                    ) : isCompleted ? (
                      <span className="inline-flex items-center justify-center gap-1 min-w-[88px] px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold uppercase">
                        <CheckCircle2 className="w-3 h-3" /> Completed
                      </span>
                    ) : isActive ? (
                      <span className="inline-flex items-center justify-center gap-1 min-w-[88px] px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-bold uppercase">
                        <Clock className="w-3 h-3" /> Active
                      </span>
                    ) : (
                      <span className="inline-flex items-center justify-center gap-1 min-w-[88px] px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-700 text-[10px] font-bold uppercase">
                        <Clock className="w-3 h-3" /> Upcoming
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-2 whitespace-nowrap text-center">
                    {isActive && currentStage !== 'GRANTED' ? (
                      <div className="flex flex-col items-center justify-center gap-0.5">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-brand">In Progress</span>
                        {onChangeStage && (
                          <span className="text-[10px] font-semibold text-brand">
                            {row.stage === 'CELL_REVIEW' ? 'Click row to Accept / Revise / Reject' : 'Click row to update'}
                          </span>
                        )}
                      </div>
                    ) : isCompleted && dateVal ? (
                      <span className="text-gray-700">{fmtDate(dateVal)}</span>
                    ) : (
                      <span className="text-gray-400">—</span>
                    )}
                  </td>
                  <td className="py-2.5 px-2 text-center whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => openStageNotes(row.stage, row.label)}
                      title="View stage notes"
                      className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-brand hover:underline"
                    >
                      <MessageSquare className="w-3 h-3" /> View Note
                    </button>
                  </td>
                  <td className="py-2.5 px-2.5 text-center">
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {row.docSlots.map((slot) => {
                        const hasDoc = Boolean(docs[slot.docType]);
                        const downloadUrl =
                          patentApplicationId && hasDoc
                            ? `/api/bff/patents/${encodeURIComponent(patentApplicationId)}/stage-documents/${slot.docType}/download${
                                trackingNumber ? `?trackingNumber=${encodeURIComponent(trackingNumber)}` : ''
                              }`
                            : null;
                        const isBusy = busyDoc === slot.docType;

                        return (
                          <div key={slot.docType} className="inline-flex items-center gap-1">
                            {downloadUrl ? (
                              <>
                                <a
                                  href={downloadUrl}
                                  title={`Download ${slot.shortLabel}`}
                                  className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-brand hover:underline"
                                >
                                  <Download className="w-3.5 h-3.5" /> {slot.shortLabel}
                                </a>
                                {canManageDocs && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleDelete(slot.docType)}
                                    title={`Remove ${slot.shortLabel}`}
                                    className="p-0.5 text-rose-600 hover:text-rose-800 disabled:opacity-50"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                )}
                              </>
                            ) : canManageDocs ? (
                              <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-600 hover:text-brand cursor-pointer">
                                <Upload className="w-3 h-3" />
                                <span>{isBusy ? '…' : slot.shortLabel}</span>
                                <input
                                  type="file"
                                  accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                                  disabled={isBusy}
                                  className="hidden"
                                  onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    e.target.value = '';
                                    void handleUpload(slot.docType, f);
                                  }}
                                />
                              </label>
                            ) : (
                              <span className="text-gray-400">—</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {notesStage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setNotesStage(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-gray-100 pb-2">
              <h3 className="text-sm font-bold text-gray-900">Stage Notes · {notesStage.label}</h3>
              <button
                type="button"
                onClick={() => setNotesStage(null)}
                className="p-1 text-gray-400 hover:text-gray-600 rounded-lg"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {loadingNotes ? (
              <p className="text-xs text-gray-500 py-4 text-center">Loading notes…</p>
            ) : notes.length === 0 ? (
              <p className="text-xs text-gray-500 py-4 text-center">No notes recorded for this stage yet.</p>
            ) : (
              <ul className="space-y-2 max-h-72 overflow-y-auto">
                {notes.map((n, i) => (
                  <li key={n.id || i} className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-xs space-y-1">
                    {n.toStage && (
                      <p className="text-[11px] font-bold text-gray-900">
                        {n.fromStage ? `${n.fromStage.replace(/_/g, ' ')} → ${n.toStage.replace(/_/g, ' ')}` : n.toStage.replace(/_/g, ' ')}
                      </p>
                    )}
                    <div className="flex items-center justify-between text-[11px] text-gray-500">
                      <span className="font-semibold text-gray-700">{n.transitionedBy || 'IPR Cell'}</span>
                      <span>{n.transitionedAt ? fmtDate(n.transitionedAt) : ''}</span>
                    </div>
                    <p className="text-gray-800 whitespace-pre-wrap">{n.note || '—'}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
