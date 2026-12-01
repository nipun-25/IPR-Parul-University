import { Request, Response, NextFunction } from 'express';
import type { Pool } from 'pg';
import { isPatentStage, type MyPatentTrackingItemDto, type PatentStage } from '@ipr/shared';
import { AppError } from '../middleware/error-handler.middleware.js';
import {
  isDatabaseUnavailable,
  isPasswordChangeRequired,
  createPasswordChangeRequiredError
} from '../utils/db-error.util.js';

interface TrackingRow {
  out_disclosure_id: string;
  out_tracking_number: string | null;
  out_title: string;
  out_disclosure_status: string;
  out_submitted_at: Date | string | null;
  out_patent_application_id: string | null;
  out_current_stage: string | null;
  out_stage_updated_at: Date | string | null;
  out_handler_assigned: boolean;
  out_stage_history: Array<{ stage: string; at: string }> | null;
}

const iso = (v: Date | string | null): string | null => (v === null ? null : v instanceof Date ? v.toISOString() : v);

export function toTrackingItem(row: TrackingRow): MyPatentTrackingItemDto {
  return {
    disclosureId: row.out_disclosure_id,
    trackingNumber: row.out_tracking_number,
    title: row.out_title,
    disclosureStatus: row.out_disclosure_status,
    submittedAt: iso(row.out_submitted_at),
    patentApplicationId: row.out_patent_application_id,
    currentStage: isPatentStage(row.out_current_stage) ? row.out_current_stage : null,
    stageUpdatedAt: row.out_patent_application_id ? iso(row.out_stage_updated_at) : null,
    handlerAssigned: row.out_handler_assigned === true,
    stageHistory: (row.out_stage_history ?? [])
      .filter((h): h is { stage: PatentStage; at: string } => isPatentStage(h.stage))
      .map((h) => ({ stage: h.stage, at: h.at }))
  };
}

/**
 * GET /api/v1/tracking/mine
 * The signed-in Student/Faculty submitter's own disclosures with their current
 * patent stage. Scope: OP_VIEW_DISCLOSURE. Visibility is enforced in
 * public.list_my_patent_tracking_v1 (primary inventor only, no drafts).
 */
export function listMyPatentTrackingHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!dbPool) {
        throw new AppError({
          statusCode: 503,
          code: 'DATABASE_UNAVAILABLE',
          title: 'Database Unavailable',
          detail: 'Database connection pool is not configured.'
        });
      }

      if (!req.assertion) {
        throw new AppError({
          statusCode: 401,
          code: 'BFF_ASSERTION_MISSING',
          title: 'Missing Request Assertion',
          detail: 'Verified request assertion is required to view tracking.'
        });
      }

      const result = await dbPool.query<TrackingRow>(
        'SELECT * FROM public.list_my_patent_tracking_v1($1::jsonb)',
        [JSON.stringify(req.assertion)]
      );

      res.status(200).json({ success: true, items: result.rows.map(toTrackingItem) });
    } catch (err: unknown) {
      const errRecord = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : {};
      const errMsg = typeof errRecord.message === 'string' ? errRecord.message : '';

      if (isPasswordChangeRequired(err)) {
        return next(createPasswordChangeRequiredError());
      }

      if (errMsg.includes('FORBIDDEN') || errMsg.includes('BFF_SCOPE_AUTHORIZATION_DENIED') || errRecord.code === '42501') {
        return next(new AppError({
          statusCode: 403,
          code: 'TRACKING_ACCESS_DENIED',
          title: 'Forbidden Resource Access',
          detail: 'Only Student and Faculty submitters can view their own tracking.'
        }));
      }

      if (errMsg.includes('BFF_SIGNATURE_INVALID') || errMsg.includes('BFF_ASSERTION') || errMsg.includes('UNAUTHORIZED')) {
        return next(new AppError({
          statusCode: 401,
          code: 'BFF_ASSERTION_INVALID',
          title: 'Invalid Request Assertion',
          detail: 'Request assertion could not be verified.'
        }));
      }

      if (isDatabaseUnavailable(err)) {
        return next(new AppError({
          statusCode: 503,
          code: 'DATABASE_UNAVAILABLE',
          title: 'Database Unavailable',
          detail: 'Database connection failed or service is temporarily unavailable.'
        }));
      }
      next(err);
    }
  };
}
