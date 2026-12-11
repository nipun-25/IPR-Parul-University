import React from 'react';
import { FileText, Paperclip, Users } from 'lucide-react';
import type { AttachmentItemDto } from '@ipr/shared';
import { StatusBadge } from '../ui/StatusBadge';
import { DossierLinks } from './DossierLinks';
import { ViewFileButton } from '../attachments/ViewFileButton';
import { fullName, type FormState } from '../student/disclosure-form-model';

/**
 * Read-only views of what a Student/Faculty inventor submitted, built from the
 * saved form snapshot (pidcsData via hydrateForm). Shared by the Administrator
 * and Legal case pages. Missing values say "Not provided" — nothing is filled in.
 */

export function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid grid-cols-3 gap-3 py-2 border-b border-gray-50 last:border-0">
      <dt className="text-gray-500">{label}</dt>
      <dd className="col-span-2 text-gray-900 whitespace-pre-wrap break-words">
        {value === '' || value === null || value === undefined ? <span className="text-gray-400">Not provided</span> : value}
      </dd>
    </div>
  );
}

export function DetailCard({ title, icon, children, actions, testId }: { title: string; icon: React.ReactNode; children: React.ReactNode; actions?: React.ReactNode; testId?: string }) {
  return (
    <section className="bg-white border border-gray-100 rounded-2xl shadow-sm p-5" data-testid={testId}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-3 mb-3">
        <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">{icon}{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function InventionDetailsCard({ title, form, testId = 'invention-card', disclosureId }: { title: string; form: FormState; testId?: string; disclosureId?: string }) {
  return (
    <DetailCard title="Invention details" icon={<FileText className="w-4 h-4 text-brand" />} testId={testId} actions={disclosureId ? <DossierLinks disclosureId={disclosureId} /> : undefined}>
      <dl>
        <DetailRow label="Title" value={title} />
        <DetailRow label="Mode of filing" value={form.modeOfFiling} />
        <DetailRow label="Source of invention" value={form.sourceOfInvention} />
        <DetailRow label="Funding / sponsoring agency" value={form.fundingAgency} />
        <DetailRow label="Invention related to" value={form.inventionRelatedTo} />
        <DetailRow label="Industrial application" value={form.industrialApplication} />
        <DetailRow label="Disclosed publicly?" value={form.publicDisclosure === 'yes' ? `Yes — ${form.publicLinks.filter(Boolean).join(', ') || 'no links given'}` : form.publicDisclosure === 'no' ? 'No' : ''} />
        <DetailRow label="Objective" value={form.objective} />
        <DetailRow label="Problem addressed" value={form.problemAddressed} />
        <DetailRow label="Research gap" value={form.researchGap} />
        <DetailRow label="Collaborating institute" value={form.collaboratingInstitute === 'yes' ? `Yes — ${form.collaboratingInstituteName || 'name not given'}` : form.collaboratingInstitute === 'no' ? 'No' : ''} />
        {form.collaboratingInstitute === 'yes' && <DetailRow label="MOU proof" value={form.mouProof ? form.mouProof.fileName : ''} />}
        <DetailRow label="Novelty" value={form.novelty} />
        <DetailRow label="Keywords" value={form.keywords} />
        <DetailRow label="TRL level" value={form.trlLevel} />
        <DetailRow label="Background" value={form.background} />
        <DetailRow label="Results and advantages" value={form.results} />
        <DetailRow label="Prior art" value={Object.entries(form.priorArt).map(([k, v]) => `${k}: ${v || 'no details'}`).join('\n')} />
        <DetailRow label="Royalty-bearing patent used?" value={form.royaltyUsed === 'yes' ? `Yes — ${form.royaltyDetails}` : form.royaltyUsed === 'no' ? 'No' : ''} />
      </dl>
    </DetailCard>
  );
}

export function InventorsCard({ form, testIdPrefix = 'inventor', testId = 'inventors-card' }: { form: FormState; testIdPrefix?: string; testId?: string }) {
  return (
    <DetailCard title={`Inventors (${form.inventors.length})`} icon={<Users className="w-4 h-4 text-brand" />} testId={testId}>
      <ul className="space-y-2.5">
        {form.inventors.map((inv, i) => (
          <li key={inv.id} className="p-3 bg-gray-50 rounded-xl space-y-0.5" data-testid={`${testIdPrefix}-${i}`}>
            <p className="font-bold text-gray-900">
              {fullName(inv) || <span className="text-gray-400">Name not provided</span>}
              {i === 0 && <span className="ml-1.5 text-[10px] font-semibold text-brand">PRIMARY</span>}
            </p>
            <p className="text-gray-600">{i === 0 || inv.type === 'internal' ? 'Internal' : 'External'} inventor{inv.institute && ` · ${inv.institute}`}{inv.designation && ` · ${inv.designation}`}</p>
            {inv.email && <p className="text-gray-600 [overflow-wrap:anywhere]">{inv.email}{inv.mobile && ` · ${inv.mobile}`}</p>}
            {inv.enrollmentNumber && <p className="text-gray-500">Enrollment No. {inv.enrollmentNumber}</p>}
            {inv.misId && <p className="text-gray-500">MIS ID: {inv.misId}</p>}
            {inv.department && <p className="text-gray-500">Department: {inv.department}</p>}
            {(inv.address || inv.city || inv.state || inv.pincode || inv.country) && <p className="text-gray-500">{[inv.address, inv.city, inv.state, inv.pincode, inv.country].filter(Boolean).join(', ')}</p>}
            {inv.nationality && <p className="text-gray-500">Nationality: {inv.nationality}</p>}
            {inv.type === 'external' && inv.activeMou && <p className="text-gray-500">Active MOU with Parul University: {inv.activeMou === 'yes' ? 'Yes' : 'No'}</p>}
            {inv.signature ? <p className="text-gray-500">Signature: {inv.signature.fileName}</p> : <p className="text-gray-400">No signature on record</p>}
          </li>
        ))}
      </ul>
    </DetailCard>
  );
}

const size = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.ceil(bytes / 1024))} KB`);

export function AttachmentsCard({ attachments, testId = 'attachments-card', unavailable }: { attachments: AttachmentItemDto[]; testId?: string; unavailable?: string }) {
  const visible = attachments.filter((a) => a.scanStatus !== 'ABANDONED');
  return (
    <DetailCard title={`Attachments (${visible.length})`} icon={<Paperclip className="w-4 h-4 text-emerald-600" />} testId={testId}>
      {unavailable ? (
        <p className="text-gray-500">{unavailable}</p>
      ) : visible.length === 0 ? (
        <p className="text-gray-500">No attachments.</p>
      ) : (
        <ul className="space-y-2">
          {visible.map((a) => (
            <li key={a.id} className="p-3 bg-gray-50 rounded-xl flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 grow basis-40">
                <span className="block font-semibold text-gray-900 truncate">{a.fileName}</span>
                <span className="text-gray-500">{size(a.fileSizeBytes)} · {a.mimeType}</span>
              </span>
              <span className="flex flex-wrap items-center gap-2">
                {a.scanStatus === 'CLEAN' && (
                  <ViewFileButton id={a.id} fileName={a.fileName} mimeType={a.mimeType} className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold text-white bg-brand hover:bg-brand-hover rounded-lg" />
                )}
                {a.scanStatus === 'CLEAN' && (
                  <a
                    href={`/api/bff/attachments/${a.id}/download`}
                    download={a.fileName}
                    data-testid={`attachment-download-${a.id}`}
                    className="px-2.5 py-1.5 font-semibold text-primary-700 bg-primary-50 hover:bg-primary-100 rounded-lg border border-primary-200"
                  >
                    Download
                  </a>
                )}
                <StatusBadge status={a.scanStatus} size="sm" />
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-[11px] text-gray-500">Files can be viewed or downloaded once the virus scan has marked them clean. ZIP files can only be downloaded.</p>
    </DetailCard>
  );
}
