/**
 * Patent lifecycle approved by the owner (2026-12-01) and enforced by migration 018
 * (`chk_patent_applications_stage` and `patent_stage_allowed_transitions`).
 * Keep this file in step with the database.
 *
 * Strict order, the same for Internal and External Legal:
 *   CELL_REVIEW -> DRAFTING -> FILING -> PUBLISHING -> FER -> HEARING -> GRANTED
 * Any non-terminal case may also be closed as REJECTED or ABANDONED.
 */
export const PATENT_WORKFLOW_STAGES = [
  'CELL_REVIEW',
  'DRAFTING',
  'FILING',
  'PUBLISHING',
  'FER',
  'HEARING',
  'GRANTED'
] as const;

export const PATENT_STAGES = [...PATENT_WORKFLOW_STAGES, 'REJECTED', 'ABANDONED'] as const;

export type PatentStage = (typeof PATENT_STAGES)[number];

export const INITIAL_PATENT_STAGE: PatentStage = 'CELL_REVIEW';

export const TERMINAL_PATENT_STAGES: readonly PatentStage[] = [
  'GRANTED',
  'REJECTED',
  'ABANDONED'
] as const;

export const ALLOWED_STAGE_TRANSITIONS: Record<PatentStage, readonly PatentStage[]> = {
  CELL_REVIEW: ['DRAFTING', 'REJECTED', 'ABANDONED'],
  DRAFTING: ['FILING', 'REJECTED', 'ABANDONED'],
  FILING: ['PUBLISHING', 'REJECTED', 'ABANDONED'],
  PUBLISHING: ['FER', 'REJECTED', 'ABANDONED'],
  FER: ['HEARING', 'GRANTED', 'REJECTED', 'ABANDONED'],
  HEARING: ['GRANTED', 'REJECTED', 'ABANDONED'],
  GRANTED: [],
  REJECTED: [],
  ABANDONED: []
};

export const PATENT_STAGE_LABELS: Record<PatentStage, string> = {
  CELL_REVIEW: 'Cell Review',
  DRAFTING: 'Drafting',
  FILING: 'Filing',
  PUBLISHING: 'Publishing',
  FER: 'FER (First Examination Report)',
  HEARING: 'Hearing',
  GRANTED: 'Granted',
  REJECTED: 'Rejected',
  ABANDONED: 'Abandoned'
};

export const isPatentStage = (value: unknown): value is PatentStage =>
  typeof value === 'string' && (PATENT_STAGES as readonly string[]).includes(value);

/** The single forward stage after `stage`, or null at the end of the workflow / for closed cases. */
export function nextPatentStage(stage: PatentStage): PatentStage | null {
  const i = (PATENT_WORKFLOW_STAGES as readonly PatentStage[]).indexOf(stage);
  return i >= 0 && i < PATENT_WORKFLOW_STAGES.length - 1 ? PATENT_WORKFLOW_STAGES[i + 1] : null;
}

export const DISCLOSURE_WORKFLOW_STATUSES = [
  'SUBMITTED',
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
  'PATENT_PENDING'
] as const;

export type DisclosureWorkflowStatus = (typeof DISCLOSURE_WORKFLOW_STATUSES)[number];

export const CONSENT_STATUSES = [
  'PENDING',
  'VERIFIED',
  'REVOKED'
] as const;

export type ConsentStatus = (typeof CONSENT_STATUSES)[number];

export const AV_SCAN_STATUSES = [
  'QUARANTINED',
  'SCANNED_INFECTED',
  'SCANNED_REJECTED',
  'PROMOTION_PENDING',
  'CLEAN'
] as const;

export type AvScanStatus = (typeof AV_SCAN_STATUSES)[number];
