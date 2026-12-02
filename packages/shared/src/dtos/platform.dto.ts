import { z } from 'zod';

/** One in-app notification (public.notifications) as returned by list_my_notifications_v1. */
export interface NotificationItemDto {
  id: string;
  kind: string;
  title: string;
  body: string;
  /** Relative portal path (always starts with "/"), or null. */
  link: string | null;
  disclosureId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationListDto {
  success: true;
  items: NotificationItemDto[];
  totalCount: number;
  unreadCount: number;
}

export const NotificationListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  unreadOnly: z.enum(['true', 'false']).default('false').transform((v) => v === 'true')
}).strict();

/** Events pushed on GET /notifications/stream (server-sent events). */
export const LIVE_EVENT_NOTIFICATION = 'notification' as const;

/** Audit actions written by the database (see migration 019). */
export const AUDIT_ACTIONS = [
  'AUTH_LOGIN_SUCCESS',
  'AUTH_LOGIN_FAILED',
  'AUTH_LOGOUT',
  'AUTH_PASSWORD_CHANGED',
  'USER_CREATED',
  'USER_UPDATED',
  'DISCLOSURE_SUBMITTED',
  'LEGAL_ASSIGNED',
  'ADMIN_LEGAL_TAKEOVER',
  'PATENT_STAGE_CHANGED',
  'ATTACHMENT_REGISTERED',
  'ATTACHMENT_SCANNED',
  'ATTACHMENT_DOWNLOADED',
  'CELL_REVIEW_DECIDED',
  'DISCLOSURE_RESUBMITTED',
  'HEARING_DATE_SET',
  'INSTITUTE_CREATED',
  'INSTITUTE_UPDATED',
  'AGENT_PROFILE_UPDATED',
  'AGENT_SIGNATURE_SET',
  'AGENT_SIGNATURE_REMOVED',
  'FILING_DETAILS_SET',
  'FORMS_GENERATED',
  'DOSSIER_DOWNLOADED',
  'SUPPORT_MESSAGE_SENT',
  'SUPPORT_MESSAGE_REPLIED',
  'ANNOUNCEMENT_SAVED',
  'FAQ_SAVED',
  'LIBRARY_DOCUMENT_SAVED',
  'LIBRARY_FILE_SET',
  'LIBRARY_DOCUMENT_DELETED',
  'DRAFT_DELETED',
  'DISCLOSURE_WITHDRAWN'
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export interface AuditLogItemDto {
  id: string;
  occurredAt: string;
  actorId: string | null;
  actorEmail: string | null;
  actorRoles: string[] | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  details: Record<string, unknown>;
  ipAddress: string | null;
}

export const AuditLogQuerySchema = z.object({
  action: z.enum(AUDIT_ACTIONS).optional(),
  actorEmail: z.string().trim().min(1).max(255).optional(),
  entityType: z.string().trim().min(1).max(64).optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0)
}).strict();

export type AuditLogQuery = z.infer<typeof AuditLogQuerySchema>;
