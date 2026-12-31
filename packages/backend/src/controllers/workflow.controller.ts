import crypto from 'node:crypto';
import { Request, Response, NextFunction } from 'express';
import type { Pool } from 'pg';
import {
  CellReviewDecisionSchema,
  SetHearingSchema,
  ChatAttachmentRegistrationSchema,
  PostChatMessageSchema,
  CaseOverviewQuerySchema,
  BulkAssignLegalSchema,
  type OpenRevisionDto,
  type CaseOverviewDto,
  type BulkAssignResultDto
} from '@ipr/shared';
import { AppError } from '../middleware/error-handler.middleware.js';
import { mapGatewayError } from '../utils/gateway-errors.util.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireContext(dbPool: Pool | undefined, req: Request): Pool {
  if (!dbPool) {
    throw new AppError({ statusCode: 503, code: 'DATABASE_UNAVAILABLE', title: 'Database Unavailable', detail: 'Database connection pool is not configured.' });
  }
  if (!req.assertion) {
    throw new AppError({ statusCode: 401, code: 'BFF_ASSERTION_MISSING', title: 'Missing Request Assertion', detail: 'Verified request assertion is required.' });
  }
  return dbPool;
}

function requireId(req: Request, label: string): string {
  const id = req.params.id;
  if (!id || !UUID_REGEX.test(id)) {
    throw new AppError({ statusCode: 400, code: 'VALIDATION_FAILED', title: 'Validation Failed', detail: `${label} identifier must be a valid UUID.` });
  }
  return id;
}

/** Chat refusals carry a human reason ("This case is closed...") that the person needs to see. */
function chatError(err: unknown): unknown {
  const msg = typeof err === 'object' && err !== null && typeof (err as { message?: unknown }).message === 'string' ? (err as { message: string }).message : '';
  const m = /FORBIDDEN:\s*(.+)$/s.exec(msg);
  if (m && m[1] && !/Not permitted to (use|view)/.test(m[1])) {
    return new AppError({ statusCode: 403, code: 'CHAT_NOT_ALLOWED', title: 'Chat Not Available', detail: m[1].trim() });
  }
  return mapGatewayError(err, 'chat');
}

/** POST /api/v1/patents/:id/cell-review  { decision, remark? } */
export function decideCellReviewHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = requireContext(dbPool, req);
      const patentId = requireId(req, 'Patent');
      const body = CellReviewDecisionSchema.safeParse(req.body);
      if (!body.success) throw body.error;
      const actorId = req.assertion?.actor_id;
      if (actorId) {
        const clsRes = await pool.query<{ legal_classification: string | null }>(
          'SELECT legal_classification FROM public.portal_users WHERE id = $1::uuid',
          [actorId]
        );
        if (clsRes.rows[0]?.legal_classification === 'INTERN') {
          throw new AppError({
            statusCode: 403,
            code: 'ACCESS_DENIED',
            title: 'Permission Denied',
            detail: 'Staff / Intern accounts cannot Accept, Request Revision, or Reject in Cell Review.'
          });
        }
      }
      const result = await pool.query<{ decide_cell_review_v1: string }>(
        'SELECT public.decide_cell_review_v1($1::jsonb, $2::uuid, $3::varchar, $4::text)',
        [JSON.stringify(req.assertion), patentId, body.data.decision, body.data.remark ?? null]
      );
      res.status(201).json({ success: true, decisionId: result.rows[0]?.decide_cell_review_v1 });
    } catch (err) {
      next(mapGatewayError(err, 'case'));
    }
  };
}

/** POST /api/v1/patents/:id/hearing  { hearingAt, notes? } */
export function setPatentHearingHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = requireContext(dbPool, req);
      const patentId = requireId(req, 'Patent');
      const body = SetHearingSchema.safeParse(req.body);
      if (!body.success) throw body.error;
      await pool.query(
        'SELECT public.set_patent_hearing_v1($1::jsonb, $2::uuid, $3::timestamptz, $4::text)',
        [JSON.stringify(req.assertion), patentId, body.data.hearingAt, body.data.notes ?? null]
      );
      res.status(200).json({ success: true });
    } catch (err) {
      next(mapGatewayError(err, 'case'));
    }
  };
}

/** GET /api/v1/patents/:id/workflow */
export function getPatentWorkflowHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = requireContext(dbPool, req);
      const patentId = requireId(req, 'Patent');
      const result = await pool.query<{ result: unknown }>(
        'SELECT public.get_patent_workflow_v1($1::jsonb, $2::uuid) AS result',
        [JSON.stringify(req.assertion), patentId]
      );
      res.status(200).json({ success: true, workflow: result.rows[0]?.result ?? null });
    } catch (err) {
      next(mapGatewayError(err, 'case'));
    }
  };
}

interface OpenRevisionRow {
  out_disclosure_id: string;
  out_tracking_number: string | null;
  out_title: string;
  out_requested_at: Date | string;
  out_remark: string;
  out_revision_count: number;
}

/** GET /api/v1/revisions/mine — the filer's disclosures that are waiting for their revision */
export function listMyOpenRevisionsHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = requireContext(dbPool, req);
      const result = await pool.query<OpenRevisionRow>('SELECT * FROM public.list_my_open_revisions_v1($1::jsonb)', [JSON.stringify(req.assertion)]);
      const revisions: OpenRevisionDto[] = result.rows.map((r) => ({
        disclosureId: r.out_disclosure_id,
        trackingNumber: r.out_tracking_number,
        title: r.out_title,
        requestedAt: r.out_requested_at instanceof Date ? r.out_requested_at.toISOString() : r.out_requested_at,
        remark: r.out_remark,
        revisionCount: Number(r.out_revision_count)
      }));
      res.status(200).json({ success: true, revisions });
    } catch (err) {
      next(mapGatewayError(err, 'revisions'));
    }
  };
}

/** GET /api/v1/disclosures/:id/chat */
export function listChatHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = requireContext(dbPool, req);
      const disclosureId = requireId(req, 'Disclosure');
      const result = await pool.query<{ result: unknown }>(
        'SELECT public.list_patent_messages_v1($1::jsonb, $2::uuid) AS result',
        [JSON.stringify(req.assertion), disclosureId]
      );
      res.status(200).json({ success: true, thread: result.rows[0]?.result ?? null });
    } catch (err) {
      next(chatError(err));
    }
  };
}

/** POST /api/v1/disclosures/:id/chat  { body, attachmentIds } */
export function postChatHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = requireContext(dbPool, req);
      const disclosureId = requireId(req, 'Disclosure');
      const body = PostChatMessageSchema.safeParse(req.body);
      if (!body.success) throw body.error;
      const result = await pool.query<{ post_patent_message_v1: string }>(
        'SELECT public.post_patent_message_v1($1::jsonb, $2::uuid, $3::text, $4::uuid[])',
        [JSON.stringify(req.assertion), disclosureId, body.data.body, body.data.attachmentIds]
      );
      res.status(201).json({ success: true, messageId: result.rows[0]?.post_patent_message_v1 });
    } catch (err) {
      next(chatError(err));
    }
  };
}

/** POST /api/v1/disclosures/:id/chat/attachments  { fileName, fileSizeBytes, mimeType, sha256Hash } */
export function registerChatAttachmentHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = requireContext(dbPool, req);
      const disclosureId = requireId(req, 'Disclosure');
      const body = ChatAttachmentRegistrationSchema.safeParse(req.body);
      if (!body.success) throw body.error;
      // The storage key is always chosen by the server.
      const storagePath = `chat/${disclosureId}/${crypto.randomUUID()}`;
      const result = await pool.query<{ out_attachment_id: string }>(
        `SELECT out_attachment_id
         FROM public.register_chat_attachment_v1($1::jsonb, $2::uuid, $3::varchar, $4::bigint, $5::varchar, $6::varchar, $7::text)`,
        [JSON.stringify(req.assertion), disclosureId, body.data.fileName, body.data.fileSizeBytes, body.data.mimeType, body.data.sha256Hash, storagePath]
      );
      const row = result.rows[0];
      if (!row) throw new Error('Database gateway did not return attachment metadata');
      res.status(201).json({ success: true, attachmentId: row.out_attachment_id });
    } catch (err) {
      next(chatError(err));
    }
  };
}

/** GET /api/v1/case-overview?stage&handlerId&q&from&to&limit&offset — Administrator (all) or Legal (own cases). */
export function listCaseOverviewHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = requireContext(dbPool, req);
      const query = CaseOverviewQuerySchema.safeParse(req.query);
      if (!query.success) throw query.error;
      const { stage, handlerId, q, from, to, limit, offset } = query.data;
      // "to" is a whole day: the database compares with an exclusive upper bound.
      const toExclusive = to ? new Date(Date.parse(`${to}T00:00:00Z`) + 86400000).toISOString() : null;
      const result = await pool.query<{ overview: CaseOverviewDto }>(
        'SELECT public.list_case_overview_v1($1::jsonb, $2::varchar, $3::uuid, $4::text, $5::timestamptz, $6::timestamptz, $7::int, $8::int) AS overview',
        [JSON.stringify(req.assertion), stage || null, handlerId ?? null, q || null, from ? `${from}T00:00:00Z` : null, toExclusive, limit, offset]
      );
      res.status(200).json({ success: true, overview: result.rows[0]?.overview ?? { total: 0, stageCounts: {}, items: [] } });
    } catch (err) {
      next(mapGatewayError(err, 'case'));
    }
  };
}

/** POST /api/v1/disclosures/bulk-legal-assignment — Administrator assigns one officer to many disclosures. */
export function bulkAssignLegalHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = requireContext(dbPool, req);
      const body = BulkAssignLegalSchema.safeParse(req.body);
      if (!body.success) throw body.error;
      const result = await pool.query<{ outcome: BulkAssignResultDto }>(
        'SELECT public.bulk_assign_disclosure_legal_v1($1::jsonb, $2::uuid[], $3::uuid, $4::varchar, $5::text) AS outcome',
        [JSON.stringify(req.assertion), body.data.disclosureIds, body.data.assignedUserId, body.data.assignmentType, body.data.notes ?? null]
      );
      res.status(200).json({ success: true, ...(result.rows[0]?.outcome ?? { assigned: [], failed: [] }) });
    } catch (err) {
      next(mapGatewayError(err, 'disclosure'));
    }
  };
}
