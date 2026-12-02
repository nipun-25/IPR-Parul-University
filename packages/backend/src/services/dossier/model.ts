/**
 * The disclosure dossier as a neutral document: titled sections of label/value fields. The Word and the PDF
 * renderers both draw this same structure, so the two files always say the same thing. Anything the inventor
 * left empty is shown as "Not provided"; nothing is filled in on their behalf.
 */

export interface DossierSource {
  trackingNumber: string | null;
  title: string | null;
  status: string | null;
  submittedAt: string | null;
  createdAt: string | null;
  pidcs: Record<string, unknown>;
  attachments: Array<{ fileName: string; fileSizeBytes: number | string; mimeType: string; scanStatus: string; uploadedAt: string }>;
}

export interface DossierField { label: string; value: string; long?: boolean }
export interface DossierSection { heading: string; fields: DossierField[] }
export interface Dossier { title: string; trackingNumber: string; sections: DossierSection[] }

export const NOT_PROVIDED = 'Not provided';

const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const orNone = (s: string): string => (s ? s : NOT_PROVIDED);
const yesNo = (v: unknown): string => (v === 'yes' ? 'Yes' : v === 'no' ? 'No' : NOT_PROVIDED);

function date(iso: string | null): string {
  if (!iso) return NOT_PROVIDED;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return NOT_PROVIDED;
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(d);
}

function size(bytes: number | string): string {
  const n = Number(bytes);
  if (!Number.isFinite(n)) return '';
  return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

export function inventorName(i: Record<string, unknown>): string {
  const external = str(i.externalName);
  if (str(i.inventorType) === 'external' && external) return external;
  return [str(i.firstName), str(i.middleName), str(i.lastName)].filter(Boolean).join(' ') || external;
}

export function buildDossier(src: DossierSource): Dossier {
  const p = src.pidcs;
  const title = str(p.title) || str(src.title) || 'Untitled disclosure';
  const sections: DossierSection[] = [];

  sections.push({
    heading: 'Disclosure',
    fields: [
      { label: 'Tracking number', value: orNone(str(src.trackingNumber)) },
      { label: 'Title of the invention', value: title },
      { label: 'Status', value: orNone(str(src.status).replace(/_/g, ' ')) },
      { label: 'Submitted on', value: date(src.submittedAt) },
      { label: 'Mode of filing', value: orNone(str(p.modeOfFiling)) }
    ]
  });

  const inventors = Array.isArray(p.inventors) ? p.inventors.map(rec) : [];
  if (inventors.length === 0) {
    sections.push({ heading: 'Inventors', fields: [{ label: 'Inventors', value: NOT_PROVIDED }] });
  }
  const ordered = [...inventors].sort((a, b) => Number(b.isPrimary === true) - Number(a.isPrimary === true));
  ordered.forEach((i, idx) => {
    const external = str(i.inventorType) === 'external';
    sections.push({
      heading: `Inventor ${idx + 1}${i.isPrimary === true ? ' (Primary)' : ''}`,
      fields: [
        { label: 'Name', value: orNone(inventorName(i)) },
        { label: 'Type', value: external ? 'External' : 'Internal' },
        { label: external ? 'Organisation' : 'Institute', value: orNone(str(i.institute)) },
        ...(external ? [] : [
          { label: 'MIS ID', value: orNone(str(i.misId)) },
          { label: 'Department', value: orNone(str(i.department)) }
        ]),
        { label: 'Designation', value: orNone(str(i.designation)) },
        { label: 'E-mail', value: orNone(str(i.email)) },
        { label: 'Mobile', value: orNone(str(i.mobile)) },
        { label: 'Address', value: orNone([str(i.address), str(i.city), str(i.state), str(i.pincode)].filter(Boolean).join(', ')) },
        { label: 'Country of residence', value: orNone(str(i.country)) },
        { label: 'Nationality', value: orNone(str(i.nationality)) },
        { label: 'Active MOU', value: yesNo(i.activeMou) }
      ]
    });
  });

  const links = Array.isArray(p.publicLinks) ? p.publicLinks.map(str).filter(Boolean) : [];
  sections.push({
    heading: 'Basic details',
    fields: [
      { label: 'Source of the invention', value: orNone(str(p.sourceOfInvention)) },
      { label: 'Funding agency', value: orNone(str(p.fundingAgency)) },
      { label: 'Invention related to', value: orNone(str(p.inventionRelatedTo)) },
      { label: 'Industrial application', value: orNone(str(p.industrialApplication)), long: true },
      { label: 'Publicly disclosed', value: yesNo(p.publicDisclosure) },
      ...(p.publicDisclosure === 'yes' ? [{ label: 'Public links', value: links.length ? links.join('\n') : NOT_PROVIDED, long: true }] : []),
      { label: 'Keywords', value: orNone(str(p.keywords)) },
      { label: 'Technology readiness level', value: orNone(str(p.trlLevel)) },
      { label: 'Collaborating institute', value: p.collaboratingInstitute === 'yes' ? orNone(str(p.collaboratingInstituteName)) : yesNo(p.collaboratingInstitute) },
      ...(p.collaboratingInstitute === 'yes' ? [{ label: 'MOU proof', value: orNone(str(rec(p.mouProof).fileName)) }] : []),
      { label: 'Royalty / revenue sharing', value: yesNo(p.royaltyUsed) },
      ...(p.royaltyUsed === 'yes' ? [{ label: 'Royalty details', value: orNone(str(p.royaltyDetails)), long: true }] : [])
    ]
  });

  sections.push({
    heading: 'Detailed description',
    fields: [
      { label: 'Objective', value: orNone(str(p.objective)), long: true },
      { label: 'Problem addressed', value: orNone(str(p.problemAddressed)), long: true },
      { label: 'Research gap', value: orNone(str(p.researchGap)), long: true },
      { label: 'Novelty', value: orNone(str(p.novelty)), long: true },
      { label: 'Background', value: orNone(str(p.background)), long: true },
      { label: 'Results', value: orNone(str(p.results)), long: true }
    ]
  });

  const prior = Array.isArray(p.priorArt) ? p.priorArt.map(rec).filter((x) => str(x.type)) : [];
  sections.push({
    heading: 'Prior art',
    fields: prior.length
      ? prior.map((x) => ({ label: str(x.type), value: orNone(str(x.details)), long: true }))
      : [{ label: 'Prior art', value: NOT_PROVIDED }]
  });

  sections.push({
    heading: 'Attachments',
    fields: src.attachments.length
      ? src.attachments.map((a) => ({ label: a.fileName, value: [a.mimeType, size(a.fileSizeBytes), `scan: ${String(a.scanStatus).toLowerCase()}`].filter(Boolean).join(' · ') }))
      : [{ label: 'Attachments', value: 'None uploaded' }]
  });

  return { title, trackingNumber: str(src.trackingNumber), sections };
}

export function dossierFileName(d: Dossier, ext: 'pdf' | 'docx'): string {
  const base = (d.trackingNumber || 'disclosure').replace(/[^A-Za-z0-9._-]+/g, '-');
  return `Dossier-${base}.${ext}`;
}
