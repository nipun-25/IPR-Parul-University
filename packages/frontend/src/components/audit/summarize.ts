import type { AuditLogItemDto } from '@ipr/shared';
import { PATENT_STAGE_LABELS, isPatentStage } from '@ipr/shared/stages';

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  AUTH_LOGIN_SUCCESS: 'Signed in',
  AUTH_LOGIN_FAILED: 'Failed sign-in',
  AUTH_LOGOUT: 'Signed out',
  AUTH_PASSWORD_CHANGED: 'Password changed',
  USER_CREATED: 'Account created',
  USER_UPDATED: 'Account changed',
  DISCLOSURE_SUBMITTED: 'Disclosure submitted',
  LEGAL_ASSIGNED: 'Legal assigned',
  ADMIN_LEGAL_TAKEOVER: 'Administrator took over',
  PATENT_STAGE_CHANGED: 'Patent stage changed',
  ATTACHMENT_REGISTERED: 'File registered',
  ATTACHMENT_SCANNED: 'File scanned',
  ATTACHMENT_DOWNLOADED: 'File downloaded',
  CELL_REVIEW_DECIDED: 'Cell Review decision',
  INSTITUTE_CREATED: 'Institute added',
  INSTITUTE_UPDATED: 'Institute changed',
  AGENT_PROFILE_UPDATED: 'Patent agent details changed',
  AGENT_SIGNATURE_SET: 'Agent signature uploaded',
  AGENT_SIGNATURE_REMOVED: 'Agent signature removed',
  FILING_DETAILS_SET: 'Filing details recorded',
  FORMS_GENERATED: 'Patent form downloaded',
  DOSSIER_DOWNLOADED: 'Disclosure dossier downloaded',
  SUPPORT_MESSAGE_SENT: 'Support message sent',
  SUPPORT_MESSAGE_REPLIED: 'Support message answered',
  ANNOUNCEMENT_SAVED: 'Announcement saved',
  FAQ_SAVED: 'FAQ entry saved',
  LIBRARY_DOCUMENT_SAVED: 'Library document saved',
  LIBRARY_FILE_SET: 'Library file uploaded',
  LIBRARY_DOCUMENT_DELETED: 'Library document deleted',
  DRAFT_DELETED: 'Draft deleted',
  DISCLOSURE_WITHDRAWN: 'Disclosure withdrawn by the inventor',
  DISCLOSURE_RESUBMITTED: 'Revised disclosure resubmitted',
  HEARING_DATE_SET: 'Hearing date set'
};

const DECISION_TEXT: Record<string, string> = { ACCEPTED: 'Accepted', REVISION_REQUESTED: 'Revision requested', REJECTED: 'Rejected' };

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const stage = (v: unknown): string => (isPatentStage(text(v)) ? PATENT_STAGE_LABELS[text(v) as keyof typeof PATENT_STAGE_LABELS] : text(v));
const list = (v: unknown): string => (Array.isArray(v) ? v.join(', ') : text(v));

/** One readable line for an audit row; the full details stay available as JSON. */
export function summarizeAudit(item: Pick<AuditLogItemDto, 'action' | 'details'>): string {
  const d = item.details ?? {};
  switch (item.action) {
    case 'PATENT_STAGE_CHANGED': {
      const move = d.from_stage ? `${stage(d.from_stage)} → ${stage(d.to_stage)}` : `Started at ${stage(d.to_stage)}`;
      return [text(d.tracking_number), move, text(d.note) ? `Note: ${text(d.note)}` : ''].filter(Boolean).join(' · ');
    }
    case 'DISCLOSURE_SUBMITTED':
      return [text(d.tracking_number), text(d.title)].filter(Boolean).join(' · ');
    case 'LEGAL_ASSIGNED':
      return [text(d.tracking_number), text(d.assignment_type) === 'EXTERNAL_LEGAL' ? 'External Legal' : 'Internal Legal'].filter(Boolean).join(' · ');
    case 'ADMIN_LEGAL_TAKEOVER':
      return text(d.tracking_number);
    case 'CELL_REVIEW_DECIDED':
      return [text(d.tracking_number), DECISION_TEXT[text(d.decision)] ?? text(d.decision), text(d.remark) ? `Remark: ${text(d.remark)}` : ''].filter(Boolean).join(' · ');
    case 'DISCLOSURE_RESUBMITTED':
      return [text(d.tracking_number), text(d.title), d.revision ? `Revision ${String(d.revision)}` : ''].filter(Boolean).join(' · ');
    case 'HEARING_DATE_SET': {
      const at = new Date(text(d.hearing_at));
      return [text(d.tracking_number), Number.isNaN(at.getTime()) ? '' : at.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · ');
    }
    case 'INSTITUTE_CREATED':
    case 'INSTITUTE_UPDATED':
      return [text(d.name), d.isActive === false ? 'Inactive' : ''].filter(Boolean).join(' · ');
    case 'SUPPORT_MESSAGE_SENT':
      return [text(d.topic), text(d.tracking_number)].filter(Boolean).join(' · ');
    case 'SUPPORT_MESSAGE_REPLIED':
      return text(d.topic);
    case 'ANNOUNCEMENT_SAVED':
      return [text(d.title), d.is_active === false ? 'Hidden' : ''].filter(Boolean).join(' · ');
    case 'LIBRARY_DOCUMENT_SAVED':
      return [text(d.title), text(d.category) === 'POLICY' ? 'Policy' : 'Resource', d.is_published === false ? 'Not published' : ''].filter(Boolean).join(' · ');
    case 'LIBRARY_FILE_SET':
      return [text(d.title), text(d.file_name)].filter(Boolean).join(' · ');
    case 'LIBRARY_DOCUMENT_DELETED':
      return text(d.title);
    case 'DRAFT_DELETED':
      return text(d.title);
    case 'DISCLOSURE_WITHDRAWN':
      return [text(d.tracking_number), text(d.title), text(d.reason) ? `Reason: ${text(d.reason)}` : ''].filter(Boolean).join(' · ');
    case 'FAQ_SAVED':
      return [text(d.question), d.is_active === false ? 'Hidden' : ''].filter(Boolean).join(' · ');
    case 'DOSSIER_DOWNLOADED':
      return [text(d.tracking_number), text(d.format).toUpperCase()].filter(Boolean).join(' · ');
    case 'FORMS_GENERATED':
      return [text(d.tracking_number), list(d.forms)].filter(Boolean).join(' · ');
    case 'FILING_DETAILS_SET':
      return [text(d.applicationNumber), text(d.filingDate)].filter(Boolean).join(' · ');
    case 'USER_CREATED':
      return [text(d.email), list(d.roles), text(d.legal_classification)].filter(Boolean).join(' · ');
    case 'USER_UPDATED': {
      const o = (d.old ?? {}) as Record<string, unknown>;
      const n = (d.new ?? {}) as Record<string, unknown>;
      const changes = (['roles', 'status', 'legal_classification'] as const)
        .filter((k) => JSON.stringify(o[k]) !== JSON.stringify(n[k]))
        .map((k) => `${k.replace('_', ' ')}: ${list(o[k]) || '—'} → ${list(n[k]) || '—'}`);
      return [text(d.email), ...changes].filter(Boolean).join(' · ');
    }
    case 'AUTH_LOGIN_FAILED':
    case 'AUTH_LOGIN_SUCCESS':
    case 'AUTH_LOGOUT':
    case 'AUTH_PASSWORD_CHANGED':
      return text(d.email);
    case 'ATTACHMENT_REGISTERED':
    case 'ATTACHMENT_DOWNLOADED':
      return text(d.file_name);
    case 'ATTACHMENT_SCANNED':
      return `${text(d.file_name)} · ${text(d.from_status)} → ${text(d.to_status)}`;
    default:
      return '';
  }
}
