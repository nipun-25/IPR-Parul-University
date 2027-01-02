'use client';

import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { DateTimePicker } from '../ui/DateTimePicker';
import { ALLOWED_STAGE_TRANSITIONS, PATENT_STAGE_LABELS, isPatentStage, nextPatentStage, type PatentStage } from '@ipr/shared/stages';

interface Props {
  patent: { id: string; currentStage: string };
  title: string;
  csrfToken: string;
  initialStage?: PatentStage;
  onClose: () => void;
  onCompleted: (message: string) => void;
}

/** Move a patent case to its next stage, or close it as Rejected / Abandoned. */
export function StageTransitionDialog({ patent, title, csrfToken, initialStage, onClose, onCompleted }: Props) {
  const allowed: readonly PatentStage[] = isPatentStage(patent.currentStage) ? ALLOWED_STAGE_TRANSITIONS[patent.currentStage] : [];
  const forward = isPatentStage(patent.currentStage) ? nextPatentStage(patent.currentStage) : null;
  const [toStage, setToStage] = useState<PatentStage | ''>(
    initialStage && allowed.includes(initialStage) ? initialStage : (forward ?? allowed[0] ?? '')
  );
  const [note, setNote] = useState('');
  const [applicationNumber, setApplicationNumber] = useState('');
  const [filingDate, setFilingDate] = useState('');
  const [publicationNumber, setPublicationNumber] = useState('');
  const [publicationDate, setPublicationDate] = useState('');
  const [hearingAt, setHearingAt] = useState('');
  const [grantNumber, setGrantNumber] = useState('');
  const [grantDate, setGrantDate] = useState('');
  const [applicantName, setApplicantName] = useState('');
  const [assigneeName, setAssigneeName] = useState('');
  const [sourceProofUrl, setSourceProofUrl] = useState('');
  const [paymentDoc, setPaymentDoc] = useState<File | null>(null);
  const [publishedDoc, setPublishedDoc] = useState<File | null>(null);
  const [ferReportDoc, setFerReportDoc] = useState<File | null>(null);
  const [patseerDoc, setPatseerDoc] = useState<File | null>(null);
  const [form2Doc, setForm2Doc] = useState<File | null>(null);
  const [form2Verify, setForm2Verify] = useState<{ status: string | null; dueAt: string | null; remark: string | null; hasForm2Doc: boolean } | null>(null);
  const needsPatseerDoc = patent.currentStage === 'CELL_REVIEW' && toStage === 'DRAFTING';
  const needsForm2Doc = patent.currentStage === 'DRAFTING' && toStage === 'FILING';

  useEffect(() => {
    if (patent.currentStage !== 'DRAFTING') return;
    void fetch(`/api/bff/patents/${encodeURIComponent(patent.id)}/form2-verification`, { credentials: 'include', cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setForm2Verify({ status: d.status ?? null, dueAt: d.dueAt ?? null, remark: d.remark ?? null, hasForm2Doc: Boolean(d.hasForm2Doc) });
      })
      .catch(() => undefined);
  }, [patent.id, patent.currentStage]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const closing = toStage === 'REJECTED' || toStage === 'ABANDONED';

  const needsFilingDetails = patent.currentStage === 'FILING' && toStage === 'PUBLISHING';
  const needsPubDetails = patent.currentStage === 'PUBLISHING' && toStage === 'FER';
  const needsHearingDate = toStage === 'HEARING';
  const needsGrantDetails = toStage === 'GRANTED';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!toStage || !allowed.includes(toStage)) { setError('Choose the next stage.'); return; }
    if (!note.trim()) { setError('Add a short note explaining this change.'); return; }
    if (needsForm2Doc && !form2Doc && !form2Verify?.hasForm2Doc) {
      setError('Form 2 Document (PDF or Word) is required when completing Drafting.');
      return;
    }
    if (needsFilingDetails && (!applicationNumber.trim() || !filingDate.trim())) {
      setError('Application Number and Filing Date are required after completing the Filing stage.');
      return;
    }
    if (needsFilingDetails && !paymentDoc) {
      setError('Payment Receipt / Filing Document (PDF or Word) is required after completing the Filing stage.');
      return;
    }
    if (needsPubDetails && (!publicationNumber.trim() || !publicationDate.trim())) {
      setError('Publication Number and Publication Date are required after completing the Publishing stage.');
      return;
    }
    if (needsPubDetails && !publishedDoc) {
      setError('Published Patent Document (PDF or Word) is required after completing the Publishing stage.');
      return;
    }
    if (needsPubDetails && !ferReportDoc) {
      setError('FER Report (PDF or Word) is required when moving to the FER stage.');
      return;
    }
    if (needsHearingDate && !hearingAt.trim()) {
      setError('Hearing Date & Time is required when moving to Hearing stage.');
      return;
    }
    if (needsHearingDate && new Date(hearingAt).getTime() < Date.now()) {
      setError('Hearing Date & Time cannot be in the past.');
      return;
    }
    if (needsGrantDetails && (!grantNumber.trim() || !grantDate.trim())) {
      setError('Grant Number and Grant Date are required when moving to Granted stage.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const payload: Record<string, string> = { toStage, transitionReason: note.trim() };
      if (needsFilingDetails) {
        payload.applicationNumber = applicationNumber.trim();
        payload.filingDate = filingDate.trim();
      } else if (needsPubDetails) {
        payload.publicationNumber = publicationNumber.trim();
        payload.publicationDate = publicationDate.trim();
      } else if (needsHearingDate) {
        payload.hearingAt = new Date(hearingAt).toISOString();
      } else if (needsGrantDetails) {
        payload.grantNumber = grantNumber.trim();
        payload.grantDate = grantDate.trim();
        if (applicantName.trim()) payload.applicantName = applicantName.trim();
        if (assigneeName.trim()) payload.assigneeName = assigneeName.trim();
        if (sourceProofUrl.trim()) payload.sourceProofUrl = sourceProofUrl.trim();
      }
      const res = await fetch(`/api/bff/patents/${patent.id}/stage-transition`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
        credentials: 'include',
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.detail || data.message || 'Could not change the stage.'); return; }

      if (needsFilingDetails) {
        try {
          await fetch(`/api/bff/patents/${patent.id}/filing-details`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
            credentials: 'include',
            body: JSON.stringify({
              applicationNumber: applicationNumber.trim(),
              filingDate: filingDate.trim()
            })
          });
        } catch {
          // Non-fatal: stage transition already succeeded
        }
      } else if (needsPubDetails || needsGrantDetails) {
        try {
          const pubPayload: Record<string, string> = {};
          if (needsPubDetails) {
            pubPayload.publicationNumber = publicationNumber.trim();
            pubPayload.publicationDate = publicationDate.trim();
          }
          if (needsGrantDetails) {
            pubPayload.grantNumber = grantNumber.trim();
            pubPayload.grantDate = grantDate.trim();
            if (applicantName.trim()) pubPayload.applicantName = applicantName.trim();
            if (assigneeName.trim()) pubPayload.assigneeName = assigneeName.trim();
            if (sourceProofUrl.trim()) pubPayload.sourceProofUrl = sourceProofUrl.trim();
          }
          await fetch(`/api/bff/patents/${patent.id}/publication-details`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
            credentials: 'include',
            body: JSON.stringify(pubPayload)
          });
        } catch {
          // Non-fatal: stage transition already succeeded
        }
      }

      const uploads: Array<{ file: File | null; docType: string }> = needsPatseerDoc
        ? [{ file: patseerDoc, docType: 'PATSEER' }]
        : needsForm2Doc
          ? [{ file: form2Doc, docType: 'DRAFTED_FORM2' }]
          : needsFilingDetails
            ? [{ file: paymentDoc, docType: 'PAYMENT_RECEIPT' }]
            : needsPubDetails
              ? [
                  { file: publishedDoc, docType: 'PUBLISHED_PATENT' },
                  { file: ferReportDoc, docType: 'FER_REPORT' }
                ]
              : [];

      for (const item of uploads) {
        if (!item.file) continue;
        try {
          const bytes = await item.file.arrayBuffer();
          const docRes = await fetch(`/api/bff/patents/${patent.id}/stage-documents?docType=${item.docType}`, {
            method: 'POST',
            headers: {
              'Content-Type': item.file.type || 'application/octet-stream',
              'X-File-Name': item.file.name,
              'X-CSRF-Token': csrfToken
            },
            credentials: 'include',
            body: bytes
          });
          if (!docRes.ok) {
            const docErr = await docRes.json().catch(() => ({}));
            onCompleted(`Moved "${title}" to ${PATENT_STAGE_LABELS[toStage]}, but document upload failed: ${docErr.detail || docErr.message || docRes.status}.`);
            return;
          }
        } catch {
          onCompleted(`Moved "${title}" to ${PATENT_STAGE_LABELS[toStage]}, but document upload failed.`);
          return;
        }
      }

      onCompleted(`Moved "${title}" to ${PATENT_STAGE_LABELS[toStage]}.`);
    } catch {
      setError('Network error while changing the stage.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="stage-dialog-title"
      data-testid="stage-transition-dialog"
      onClick={(e) => { if (e.target === e.currentTarget && !note.trim() && !submitting) onClose(); }}
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
    >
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
              {allowed.map((s) => (
                <option key={s} value={s}>
                  {patent.currentStage === 'FER' && s === 'HEARING'
                    ? 'Hearing (if required)'
                    : patent.currentStage === 'FER' && s === 'GRANTED'
                      ? 'Granted (direct grant, skip Hearing)'
                      : s === forward
                        ? `${PATENT_STAGE_LABELS[s]} (next stage)`
                        : `Close as ${PATENT_STAGE_LABELS[s]}`}
                </option>
              ))}
            </select>
          </div>
          {needsPatseerDoc && (
            <div className="p-3 rounded-xl border border-gray-200 bg-gray-50/70">
              <label htmlFor="stage-patseer-doc" className="block font-semibold text-gray-700 mb-1">PatSeer Document (PDF / Word, optional)</label>
              <input id="stage-patseer-doc" type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => setPatseerDoc(e.target.files?.[0] ?? null)} className="w-full text-[11px]" />
            </div>
          )}
          {needsForm2Doc && (
            <div className="p-3 rounded-xl border border-gray-200 bg-gray-50/70 space-y-2">
              <label htmlFor="stage-form2-doc" className="block font-semibold text-gray-700">
                Form 2 Document (PDF / Word) {form2Verify?.hasForm2Doc ? '(already uploaded — optional to replace)' : '*'}
              </label>
              {form2Verify?.status === 'PENDING' && (
                <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                  Pending Inventor Verification{form2Verify.dueAt ? ` (due ${new Date(form2Verify.dueAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })})` : ''}
                </p>
              )}
              {form2Verify?.status === 'CHANGES_REQUESTED' && (
                <p className="text-[11px] font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                  Inventor Requested Changes: {form2Verify.remark}
                </p>
              )}
              {(form2Verify?.status === 'APPROVED' || form2Verify?.status === 'AUTO_APPROVED') && (
                <p className="text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                  {form2Verify.status === 'AUTO_APPROVED' ? 'Auto-Approved after 7 days' : 'Approved by Inventor'}
                </p>
              )}
              <input id="stage-form2-doc" type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => setForm2Doc(e.target.files?.[0] ?? null)} className="block w-full text-[11px] text-gray-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-rose-50 file:text-brand hover:file:bg-rose-100" />
              <div className="pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={async () => {
                    setError('');
                    if (!form2Doc && !form2Verify?.hasForm2Doc) {
                      setError('Upload Form 2 Document (PDF or Word) before sending for verification.');
                      return;
                    }
                    setSubmitting(true);
                    try {
                      if (form2Doc) {
                        const upRes = await fetch(`/api/bff/patents/${encodeURIComponent(patent.id)}/stage-documents?docType=DRAFTED_FORM2`, {
                          method: 'POST',
                          credentials: 'include',
                          headers: {
                            'Content-Type': form2Doc.type || 'application/octet-stream',
                            'X-File-Name': form2Doc.name,
                            ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {})
                          },
                          body: form2Doc
                        });
                        const upData = await upRes.json().catch(() => ({}));
                        if (!upRes.ok) throw new Error(upData.detail || upData.message || 'Could not upload Form 2 document.');
                      }
                      const res = await fetch(`/api/bff/patents/${encodeURIComponent(patent.id)}/form2-verification/send`, {
                        method: 'POST',
                        credentials: 'include',
                        headers: csrfToken ? { 'X-CSRF-Token': csrfToken } : {}
                      });
                      const data = await res.json().catch(() => ({}));
                      if (!res.ok) throw new Error(data.detail || data.message || 'Could not send Form 2 for verification.');
                      onCompleted('Form 2 uploaded and sent to the inventor for verification (7-day review window).');
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Could not send Form 2 for verification.');
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                  className="px-4 py-2 text-xs font-semibold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
                >
                  {form2Verify?.status === 'PENDING' ? 'Re-send Form 2 for Verification' : 'Send Form 2 for Inventor Verification'}
                </button>
              </div>
            </div>
          )}
          {needsFilingDetails && (
            <div className="space-y-3 p-3 rounded-xl bg-gray-50 border border-gray-200">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="stage-app-number" className="block font-semibold text-gray-700 mb-1">Application Number *</label>
                  <input id="stage-app-number" type="text" required value={applicationNumber} onChange={(e) => setApplicationNumber(e.target.value)} placeholder="e.g. 202621012345" className="w-full px-3 py-2 border border-gray-300 rounded-xl bg-white" />
                </div>
                <div>
                  <label htmlFor="stage-filing-date" className="block font-semibold text-gray-700 mb-1">Filing Date *</label>
                  <input id="stage-filing-date" type="date" required value={filingDate} onChange={(e) => setFilingDate(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-xl bg-white" />
                </div>
              </div>
              <div>
                <label htmlFor="stage-payment-doc" className="block font-semibold text-gray-700 mb-1">Payment Receipt / Filing Document (PDF / Word) *</label>
                <input id="stage-payment-doc" type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => setPaymentDoc(e.target.files?.[0] ?? null)} className="w-full text-xs text-gray-700 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-rose-50 file:text-brand file:font-semibold" />
              </div>
            </div>
          )}
          {needsPubDetails && (
            <div className="space-y-3 p-3 rounded-xl bg-gray-50 border border-gray-200">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="stage-pub-number" className="block font-semibold text-gray-700 mb-1">Publication Number *</label>
                  <input id="stage-pub-number" type="text" required value={publicationNumber} onChange={(e) => setPublicationNumber(e.target.value)} placeholder="e.g. 202621012345 A" className="w-full px-3 py-2 border border-gray-300 rounded-xl bg-white" />
                </div>
                <div>
                  <label htmlFor="stage-pub-date" className="block font-semibold text-gray-700 mb-1">Publication Date *</label>
                  <input id="stage-pub-date" type="date" required value={publicationDate} onChange={(e) => setPublicationDate(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-xl bg-white" />
                </div>
              </div>
              <div>
                <label htmlFor="stage-published-doc" className="block font-semibold text-gray-700 mb-1">Published Patent Document (PDF / Word) *</label>
                <input id="stage-published-doc" type="file" required accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => setPublishedDoc(e.target.files?.[0] ?? null)} className="w-full text-xs text-gray-700 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-rose-50 file:text-brand file:font-semibold" />
              </div>
              <div>
                <label htmlFor="stage-fer-report-doc" className="block font-semibold text-gray-700 mb-1">FER Report (PDF / Word) *</label>
                <input id="stage-fer-report-doc" type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => setFerReportDoc(e.target.files?.[0] ?? null)} className="w-full text-xs text-gray-700 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-rose-50 file:text-brand file:font-semibold" />
              </div>
            </div>
          )}
          {needsHearingDate && (
            <div className="p-3 rounded-xl bg-gray-50 border border-gray-200">
              <label htmlFor="stage-hearing-at" className="block font-semibold text-gray-700 mb-1">Hearing Date &amp; Time *</label>
              <DateTimePicker id="stage-hearing-at" value={hearingAt} onChange={setHearingAt} disablePast />
            </div>
          )}
          {needsGrantDetails && (
            <div className="space-y-3 p-3 rounded-xl bg-gray-50 border border-gray-200">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="stage-grant-number" className="block font-semibold text-gray-700 mb-1">Grant Number *</label>
                  <input id="stage-grant-number" type="text" required value={grantNumber} onChange={(e) => setGrantNumber(e.target.value)} placeholder="e.g. 512345" className="w-full px-3 py-2 border border-gray-300 rounded-xl bg-white" />
                </div>
                <div>
                  <label htmlFor="stage-grant-date" className="block font-semibold text-gray-700 mb-1">Grant Date *</label>
                  <input id="stage-grant-date" type="date" required value={grantDate} onChange={(e) => setGrantDate(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-xl bg-white" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="stage-applicant-name" className="block font-semibold text-gray-700 mb-1">Applicant Name(s)</label>
                  <input id="stage-applicant-name" type="text" value={applicantName} onChange={(e) => setApplicantName(e.target.value)} placeholder="Optional" className="w-full px-3 py-2 border border-gray-300 rounded-xl bg-white" />
                </div>
                <div>
                  <label htmlFor="stage-assignee-name" className="block font-semibold text-gray-700 mb-1">Assignee Name(s)</label>
                  <input id="stage-assignee-name" type="text" value={assigneeName} onChange={(e) => setAssigneeName(e.target.value)} placeholder="Optional" className="w-full px-3 py-2 border border-gray-300 rounded-xl bg-white" />
                </div>
              </div>
              <div>
                <label htmlFor="stage-source-proof" className="block font-semibold text-gray-700 mb-1">Source Proof Link (https://...)</label>
                <input id="stage-source-proof" type="url" value={sourceProofUrl} onChange={(e) => setSourceProofUrl(e.target.value)} placeholder="Optional" className="w-full px-3 py-2 border border-gray-300 rounded-xl bg-white" />
              </div>
            </div>
          )}
          <div>
            <label htmlFor="stage-note" className="block font-semibold text-gray-700 mb-1">Note *</label>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {(({
                CELL_REVIEW: [
                  'PatSeer search completed; novelty confirmed. Moving to Drafting.',
                  'Prior art reviewed; accepted for Drafting.',
                ],
                DRAFTING: [
                  'Form 2 complete specification drafted and ready for filing.',
                  'Claims, abstract, and drawings finalized; moving to Filing.',
                ],
                FILING: [
                  'Patent application filed with IPO; application number and receipt recorded.',
                  'Form 1, Form 2, Form 3, and Form 5 filed; moving to Publishing.',
                ],
                PUBLISHING: [
                  'Application published in the Patent Journal; publication details uploaded.',
                  'Publication number and date recorded; moving to FER.',
                ],
                FER: [
                  'FER reply drafted and submitted within deadline.',
                  'First Examination Report (FER) addressed; moving to next stage.',
                ],
                HEARING: [
                  'Hearing attended; written submissions filed.',
                  'Hearing completed; awaiting final grant.',
                ],
                GRANTED: [
                  'Patent granted by IPO; grant certificate uploaded.',
                  'All objections overcome; patent granted.',
                ],
                REJECTED: [
                  'Application rejected by Patent Office.',
                  'Case closed as rejected.',
                ],
                ABANDONED: [
                  'Application abandoned due to non-response / withdrawal.',
                  'Case closed as abandoned.',
                ],
              } as Record<string, string[]>)[(toStage === 'REJECTED' || toStage === 'ABANDONED') ? toStage : patent.currentStage] ?? [
                'Stage completed and documents verified.',
                'Progressed to next stage after review.',
              ]).map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => setNote(suggestion)}
                  className="text-[11px] px-2.5 py-1 rounded-full border border-gray-200 bg-gray-50 hover:bg-gray-100 text-gray-700 text-left transition"
                >
                  + {suggestion}
                </button>
              ))}
            </div>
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
