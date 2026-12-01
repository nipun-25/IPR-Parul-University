'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertCircle, ArrowLeft, ArrowRightLeft, Check, CheckCircle2, FileText, History, Paperclip, ShieldAlert, UserCheck, Users, X } from 'lucide-react';
import type { AdminUserListItemDto, AttachmentItemDto, DisclosureLegalAssignmentDto, PatentApplicationListItemDto } from '@ipr/shared';
import { PATENT_STAGE_LABELS, PATENT_WORKFLOW_STAGES, TERMINAL_PATENT_STAGES, isPatentStage, type PatentStage } from '@ipr/shared/stages';
import { PortalShell } from '../../../../components/layout/PortalShell';
import { StatusBadge } from '../../../../components/ui/StatusBadge';
import { useAdminSession } from '../../../../components/admin/useAdminSession';
import { LegalAssignmentDialog, type LegalAssignmentMode } from '../../../../components/admin/LegalAssignmentDialog';
import { StageTransitionDialog } from '../../../../components/admin/StageTransitionDialog';
import { fullName, hydrateForm, type FormState } from '../../../../components/student/disclosure-form-model';

interface DisclosureDetail {
  id: string;
  trackingNumber: string | null;
  title: string;
  status: string;
  pidcsData: Record<string, unknown>;
  submissionTimestamp: string | null;
  createdAt: string;
  updatedAt: string;
}

type Loaded = {
  disclosure: DisclosureDetail;
  form: FormState;
  attachments: AttachmentItemDto[];
  history: DisclosureLegalAssignmentDto[];
  patent: PatentApplicationListItemDto | null;
  legalOfficers: AdminUserListItemDto[];
};

const fmtDate = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const kb = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.ceil(bytes / 1024))} KB`);

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid grid-cols-3 gap-3 py-2 border-b border-gray-50 last:border-0">
      <dt className="text-gray-500">{label}</dt>
      <dd className="col-span-2 text-gray-900 whitespace-pre-wrap break-words">{value === '' || value === null || value === undefined ? <span className="text-gray-400">Not provided</span> : value}</dd>
    </div>
  );
}

function Card({ title, icon, children, actions, testId }: { title: string; icon: React.ReactNode; children: React.ReactNode; actions?: React.ReactNode; testId?: string }) {
  return (
    <section className="bg-white border border-gray-100 rounded-2xl shadow-sm p-5" data-testid={testId}>
      <div className="flex items-center justify-between gap-3 border-b border-gray-100 pb-3 mb-3">
        <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">{icon}{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

function StageTrack({ stage }: { stage: string }) {
  const terminal = isPatentStage(stage) && TERMINAL_PATENT_STAGES.includes(stage) && stage !== 'GRANTED';
  const idx = (PATENT_WORKFLOW_STAGES as readonly string[]).indexOf(stage);
  return (
    <ol className="grid grid-cols-7 gap-1.5" data-testid="admin-stage-track">
      {PATENT_WORKFLOW_STAGES.map((s, i) => {
        const done = idx >= 0 && (i < idx || (s === 'GRANTED' && stage === 'GRANTED'));
        const current = i === idx && stage !== 'GRANTED';
        return (
          <li key={s} className={`rounded-xl border px-2 py-2 text-center text-[11px] font-semibold ${current ? 'border-rose-500 bg-rose-50 text-rose-800' : done ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-gray-200 bg-white text-gray-400'}`} aria-current={current ? 'step' : undefined}>
            {done && <Check className="w-3 h-3 inline mr-0.5" />}
            {PATENT_STAGE_LABELS[s].split(' (')[0]}
          </li>
        );
      })}
      {terminal && <li className="col-span-7 mt-1 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-800">Case closed as {PATENT_STAGE_LABELS[stage as PatentStage]}</li>}
    </ol>
  );
}

export default function AdminDisclosureDetailPage() {
  const params = useParams();
  const id = String(params?.id ?? '');
  const session = useAdminSession();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [banner, setBanner] = useState('');
  const [assignMode, setAssignMode] = useState<LegalAssignmentMode | null>(null);
  const [showStageDialog, setShowStageDialog] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const enc = encodeURIComponent(id);
      const [dRes, aRes, hRes, pRes, uRes] = await Promise.all([
        fetch(`/api/bff/disclosures/${enc}`, { credentials: 'include' }),
        fetch(`/api/bff/disclosures/${enc}/attachments`, { credentials: 'include' }),
        fetch(`/api/bff/disclosures/${enc}/legal-assignment-history`, { credentials: 'include' }),
        fetch('/api/bff/patents?limit=100&offset=0', { credentials: 'include' }),
        fetch('/api/bff/admin/users?role=Legal&limit=100&offset=0', { credentials: 'include' })
      ]);
      const d = await dRes.json().catch(() => ({}));
      if (dRes.status === 404) { setNotFound(true); return; }
      if (!dRes.ok || !d.disclosure) throw new Error(d.detail || d.message || 'Unable to load this disclosure.');
      const a = await aRes.json().catch(() => ({}));
      const h = await hRes.json().catch(() => ({}));
      const p = await pRes.json().catch(() => ({}));
      const u = await uRes.json().catch(() => ({}));
      const disclosure: DisclosureDetail = d.disclosure;
      const patents: PatentApplicationListItemDto[] = (Array.isArray(p.applications) ? p.applications : []).filter((x: PatentApplicationListItemDto) => x.disclosureId === disclosure.id);
      patents.sort((x, y) => (x.createdAt < y.createdAt ? 1 : -1));
      setData({
        disclosure,
        form: hydrateForm(disclosure.pidcsData || {}, disclosure.title).form,
        attachments: aRes.ok && Array.isArray(a.attachments) ? a.attachments : [],
        history: hRes.ok && Array.isArray(h.history) ? h.history : [],
        patent: patents[0] ?? null,
        legalOfficers: uRes.ok && Array.isArray(u.users) ? u.users : []
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load this disclosure.');
    }
  }, [id]);

  useEffect(() => {
    if (session.status === 'ready' && id) void load();
  }, [session.status, id, load]);

  const activeAssignment = useMemo(() => data?.history.find((h) => h.status === 'ACTIVE') ?? null, [data]);
  const csrf = session.status === 'ready' ? session.csrfToken : '';
  const user = session.status === 'ready' ? { fullName: session.user.fullName, email: session.user.email } : null;
  const done = (message: string) => { setAssignMode(null); setShowStageDialog(false); setBanner(message); void load(); };

  const handlerLabel = activeAssignment
    ? activeAssignment.assignmentType === 'ADMIN_TAKEOVER'
      ? `Administrator takeover (${activeAssignment.assignedUserName})`
      : `${activeAssignment.assignedUserName} · ${activeAssignment.assignmentType === 'EXTERNAL_LEGAL' ? 'External' : 'Internal'} Legal`
    : 'Not assigned yet';
  const canAssign = data ? data.disclosure.status !== 'DRAFT' : false;
  const caseOpen = data?.patent ? !(isPatentStage(data.patent.currentStage) && TERMINAL_PATENT_STAGES.includes(data.patent.currentStage)) : false;

  return (
    <PortalShell
      role="Administrator"
      currentPath="/admin/disclosures"
      title={data?.disclosure.title ?? 'Disclosure'}
      subtitle={data ? `Tracking No. ${data.disclosure.trackingNumber ?? '—'}` : 'Loading…'}
      isBackendConnected={session.status === 'ready'}
      user={user}
      actions={<Link href="/admin/disclosures" className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 text-xs font-semibold rounded-xl"><ArrowLeft className="w-3.5 h-3.5" /> All disclosures</Link>}
    >
      {banner && (
        <div role="status" data-testid="admin-detail-banner" className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex items-center justify-between gap-3 text-xs text-emerald-800">
          <span className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4" />{banner}</span>
          <button type="button" onClick={() => setBanner('')} aria-label="Dismiss notice"><X className="w-4 h-4" /></button>
        </div>
      )}
      {(error || session.status === 'error') && (
        <div role="alert" data-testid="admin-detail-error" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-center gap-2 text-xs text-rose-700">
          <AlertCircle className="w-4 h-4 shrink-0" />{session.status === 'error' ? session.message : error}
        </div>
      )}
      {notFound && <div data-testid="admin-detail-not-found" className="bg-white border border-gray-100 rounded-2xl p-8 text-center text-sm text-gray-600">This disclosure does not exist.</div>}
      {!data && !error && !notFound && <div className="bg-white border border-gray-100 rounded-2xl p-8 text-center text-xs text-gray-500" data-testid="admin-detail-loading">Loading disclosure…</div>}

      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 text-xs">
          <div className="lg:col-span-2 space-y-6">
            <Card
              title="Patent case"
              icon={<ArrowRightLeft className="w-4 h-4 text-rose-600" />}
              testId="admin-case-card"
              actions={
                <div className="flex flex-wrap gap-1.5">
                  {canAssign && (
                    <>
                      <button type="button" data-testid="detail-assign-legal" onClick={() => setAssignMode('ASSIGN')} className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg border border-indigo-200"><UserCheck className="w-3.5 h-3.5" />{activeAssignment ? 'Reassign Legal' : 'Assign Legal'}</button>
                      <button type="button" data-testid="detail-takeover" onClick={() => setAssignMode('TAKEOVER')} className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 rounded-lg border border-amber-200"><ShieldAlert className="w-3.5 h-3.5" />Take over</button>
                    </>
                  )}
                  {data.patent && caseOpen && (
                    <button type="button" data-testid="detail-change-stage" onClick={() => setShowStageDialog(true)} className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg border border-rose-200"><ArrowRightLeft className="w-3.5 h-3.5" />Change stage</button>
                  )}
                </div>
              }
            >
              <dl>
                <Row label="Handled by" value={<span data-testid="detail-handler">{handlerLabel}</span>} />
                <Row label="Current stage" value={data.patent ? <StatusBadge status={data.patent.currentStage} size="sm" /> : <span data-testid="detail-no-case" className="text-gray-500">Starts at Cell Review when you assign Legal</span>} />
                {data.patent && <Row label="Stage last changed" value={fmtDate(data.patent.updatedAt)} />}
              </dl>
              {data.patent && <div className="mt-3"><StageTrack stage={data.patent.currentStage} /></div>}
            </Card>

            <Card title="Invention details" icon={<FileText className="w-4 h-4 text-blue-600" />} testId="admin-invention-card">
              <dl>
                <Row label="Title" value={data.disclosure.title} />
                <Row label="Mode of filing" value={data.form.modeOfFiling} />
                <Row label="Source of invention" value={data.form.sourceOfInvention} />
                <Row label="Funding / sponsoring agency" value={data.form.fundingAgency} />
                <Row label="Invention related to" value={data.form.inventionRelatedTo} />
                <Row label="Industrial application" value={data.form.industrialApplication} />
                <Row label="Disclosed publicly?" value={data.form.publicDisclosure === 'yes' ? `Yes — ${data.form.publicLinks.filter(Boolean).join(', ') || 'no links given'}` : data.form.publicDisclosure === 'no' ? 'No' : ''} />
                <Row label="Objective" value={data.form.objective} />
                <Row label="Novelty" value={data.form.novelty} />
                <Row label="Keywords" value={data.form.keywords} />
                <Row label="TRL level" value={data.form.trlLevel} />
                <Row label="Background" value={data.form.background} />
                <Row label="Results and advantages" value={data.form.results} />
                <Row label="Prior art" value={Object.entries(data.form.priorArt).map(([k, v]) => `${k}: ${v || 'no details'}`).join('\n')} />
                <Row label="Royalty-bearing patent used?" value={data.form.royaltyUsed === 'yes' ? `Yes — ${data.form.royaltyDetails}` : data.form.royaltyUsed === 'no' ? 'No' : ''} />
              </dl>
            </Card>
          </div>

          <div className="space-y-6">
            <Card title="Submission" icon={<FileText className="w-4 h-4 text-gray-500" />}>
              <dl>
                <Row label="Tracking No." value={<span className="font-mono">{data.disclosure.trackingNumber ?? '—'}</span>} />
                <Row label="Status" value={<StatusBadge status={data.disclosure.status} size="sm" />} />
                <Row label="Submitted" value={fmtDate(data.disclosure.submissionTimestamp)} />
              </dl>
            </Card>

            <Card title={`Inventors (${data.form.inventors.length})`} icon={<Users className="w-4 h-4 text-blue-600" />} testId="admin-inventors-card">
              <ul className="space-y-2.5">
                {data.form.inventors.map((inv, i) => (
                  <li key={inv.id} className="p-3 bg-gray-50 rounded-xl space-y-0.5" data-testid={`admin-inventor-${i}`}>
                    <p className="font-bold text-gray-900">{fullName(inv) || <span className="text-gray-400">Name not provided</span>}{i === 0 && <span className="ml-1.5 text-[10px] font-semibold text-blue-700">PRIMARY</span>}</p>
                    <p className="text-gray-600">{i === 0 ? 'Internal' : inv.type === 'external' ? 'External' : 'Internal'} inventor{inv.institute && ` · ${inv.institute}`}{inv.designation && ` · ${inv.designation}`}</p>
                    {inv.email && <p className="text-gray-600">{inv.email}{inv.mobile && ` · ${inv.mobile}`}</p>}
                    {inv.enrollmentNumber && <p className="text-gray-500">Enrollment No. {inv.enrollmentNumber}</p>}
                    {inv.cityState && <p className="text-gray-500">{inv.cityState}</p>}
                    {inv.type === 'external' && inv.activeMou && <p className="text-gray-500">Active MOU with Parul University: {inv.activeMou === 'yes' ? 'Yes' : 'No'}</p>}
                    {inv.signature ? <p className="text-gray-500">Signature: {inv.signature.fileName}</p> : <p className="text-gray-400">No signature on record</p>}
                  </li>
                ))}
              </ul>
            </Card>

            <Card title={`Attachments (${data.attachments.filter((a) => a.scanStatus !== 'ABANDONED').length})`} icon={<Paperclip className="w-4 h-4 text-emerald-600" />} testId="admin-attachments-card">
              {data.attachments.filter((a) => a.scanStatus !== 'ABANDONED').length === 0 ? (
                <p className="text-gray-500">No attachments.</p>
              ) : (
                <ul className="space-y-2">
                  {data.attachments.filter((a) => a.scanStatus !== 'ABANDONED').map((a) => (
                    <li key={a.id} className="p-3 bg-gray-50 rounded-xl flex items-center justify-between gap-2">
                      <span className="min-w-0"><span className="block font-semibold text-gray-900 truncate">{a.fileName}</span><span className="text-gray-500">{kb(a.fileSizeBytes)} · {a.mimeType}</span></span>
                      <StatusBadge status={a.scanStatus} size="sm" />
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-[11px] text-gray-500">File download is not available yet: the portal does not yet have permanent file storage.</p>
            </Card>

            <Card title="Assignment history" icon={<History className="w-4 h-4 text-gray-500" />} testId="admin-history-card">
              {data.history.length === 0 ? <p className="text-gray-500">No Legal assignments yet.</p> : (
                <ul className="space-y-2">
                  {data.history.map((h) => (
                    <li key={h.id} className="p-3 bg-gray-50 rounded-xl">
                      <p className="font-semibold text-gray-900">{h.assignmentType === 'ADMIN_TAKEOVER' ? 'Administrator takeover' : `${h.assignedUserName} · ${h.assignmentType === 'EXTERNAL_LEGAL' ? 'External' : 'Internal'} Legal`}</p>
                      <p className="text-gray-500">{h.status === 'ACTIVE' ? 'Active since' : 'From'} {fmtDate(h.assignedAt)}{h.endedAt && ` to ${fmtDate(h.endedAt)}`}</p>
                      {h.notes && <p className="text-gray-600 mt-0.5">{h.notes}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      )}

      {data && assignMode && (
        <LegalAssignmentDialog mode={assignMode} disclosure={{ id: data.disclosure.id, title: data.disclosure.title }} legalOfficers={data.legalOfficers} csrfToken={csrf} onClose={() => setAssignMode(null)} onCompleted={done} />
      )}
      {data?.patent && showStageDialog && (
        <StageTransitionDialog patent={data.patent} title={data.disclosure.title} csrfToken={csrf} onClose={() => setShowStageDialog(false)} onCompleted={done} />
      )}
    </PortalShell>
  );
}
