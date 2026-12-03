import crypto from 'node:crypto';
import { Request, Response, NextFunction } from 'express';
import type { Pool } from 'pg';
import {
  CreateAttachmentSchema,
  AssignReviewerSchema,
  DisclosureListItemDto,
  AttachmentItemDto
} from '@ipr/shared';
import { AppError } from '../middleware/error-handler.middleware.js';
import {
  isDatabaseUnavailable,
  isPasswordChangeRequired,
  createPasswordChangeRequiredError
} from '../utils/db-error.util.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getDisclosureHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      // 1. Missing database pool returns HTTP 503
      if (!dbPool) {
        throw new AppError({
          statusCode: 503,
          code: 'DATABASE_UNAVAILABLE',
          title: 'Database Unavailable',
          detail: 'Database connection pool is not configured.'
        });
      }

      // 2. Verified request assertion required
      if (!req.assertion) {
        throw new AppError({
          statusCode: 401,
          code: 'BFF_ASSERTION_MISSING',
          title: 'Missing Request Assertion',
          detail: 'Verified request assertion is required to invoke database gateway.'
        });
      }

      // 3. Malformed UUID is rejected before database access (HTTP 400)
      const disclosureId = req.params.id;
      if (!disclosureId || !UUID_REGEX.test(disclosureId)) {
        throw new AppError({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          title: 'Validation Failed',
          detail: 'Disclosure identifier must be a valid UUID.'
        });
      }

      // 4. Parameterized database gateway invocation
      const result = await dbPool.query<{
        id: string;
        trackingNumber: string | null;
        title: string;
        status: string;
        primaryInventorId: string;
        assignedReviewerId: string | null;
        reviewStatus: string;
        legalClearanceStatus: string;
        pidcsData: Record<string, unknown>;
        submissionTimestamp: string | null;
        createdAt: string;
        updatedAt: string;
      }>(
        `SELECT
          out_id AS id,
          out_tracking_number AS "trackingNumber",
          out_title AS title,
          out_status AS status,
          out_primary_inventor_id AS "primaryInventorId",
          out_assigned_reviewer_id AS "assignedReviewerId",
          out_review_status AS "reviewStatus",
          out_legal_clearance_status AS "legalClearanceStatus",
          out_pidcs_data AS "pidcsData",
          out_submission_timestamp AS "submissionTimestamp",
          out_created_at AS "createdAt",
          out_updated_at AS "updatedAt"
        FROM public.get_disclosure_v1($1::jsonb, $2::uuid)`,
        [JSON.stringify(req.assertion), disclosureId]
      );

      const row = result.rows[0];
      if (!row) {
        throw new AppError({
          statusCode: 404,
          code: 'RESOURCE_NOT_FOUND',
          title: 'Resource Not Found',
          detail: `Disclosure "${disclosureId}" does not exist.`
        });
      }

      res.status(200).json({
        success: true,
        disclosure: row,
        disclosureId: row.id,
        actor: req.actor
      });
    } catch (err: unknown) {
      const errRecord = (typeof err === 'object' && err !== null) ? (err as Record<string, unknown>) : {};
      const errMsg = typeof errRecord.message === 'string' ? errRecord.message : '';

      if (errMsg.includes('NOT_FOUND') || errRecord.code === 'P0002') {
        return next(new AppError({
          statusCode: 404,
          code: 'RESOURCE_NOT_FOUND',
          title: 'Resource Not Found',
          detail: `Disclosure "${req.params.id}" does not exist.`
        }));
      }

      if (isPasswordChangeRequired(err)) {
        return next(createPasswordChangeRequiredError());
      }

      if (errMsg.includes('FORBIDDEN') || errRecord.code === '42501' || errMsg.includes('insufficient_privilege')) {
        return next(new AppError({
          statusCode: 403,
          code: 'DISCLOSURE_ACCESS_DENIED',
          title: 'Forbidden Resource Access',
          detail: 'Actor is not authorized to read this disclosure.'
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

export function listDisclosuresHandler(dbPool?: Pool) {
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
          detail: 'Verified request assertion is required to list disclosures.'
        });
      }

      const { q, search, status, reviewStatus, legalClearanceStatus } = req.query;
      const searchTerm = (typeof q === 'string' && q.trim()) || (typeof search === 'string' && search.trim()) || null;
      const statusFilter = (typeof status === 'string' && status.trim()) || null;
      const reviewFilter = (typeof reviewStatus === 'string' && reviewStatus.trim()) || null;
      const legalFilter = (typeof legalClearanceStatus === 'string' && legalClearanceStatus.trim()) || null;

      if (!searchTerm && !statusFilter && !reviewFilter && !legalFilter) {
        const result = await dbPool.query<DisclosureListItemDto>(
          `SELECT
            out_id AS id,
            out_tracking_number AS "trackingNumber",
            out_title AS title,
            out_status AS status,
            out_primary_inventor_id AS "primaryInventorId",
            out_assigned_reviewer_id AS "assignedReviewerId",
            out_review_status AS "reviewStatus",
            out_legal_clearance_status AS "legalClearanceStatus",
            out_created_at AS "createdAt",
            out_updated_at AS "updatedAt"
          FROM public.list_disclosures_v1($1::jsonb)`,
          [JSON.stringify(req.assertion)]
        );

        res.status(200).json({
          success: true,
          disclosures: result.rows
        });
        return;
      }

      const result = await dbPool.query<DisclosureListItemDto>(
        `SELECT
          out_id AS id,
          out_tracking_number AS "trackingNumber",
          out_title AS title,
          out_status AS status,
          out_primary_inventor_id AS "primaryInventorId",
          out_assigned_reviewer_id AS "assignedReviewerId",
          out_review_status AS "reviewStatus",
          out_legal_clearance_status AS "legalClearanceStatus",
          out_created_at AS "createdAt",
          out_updated_at AS "updatedAt"
        FROM public.list_disclosures_v1($1::jsonb)
        WHERE ($2::text IS NULL OR out_title ILIKE '%' || $2 || '%' OR out_tracking_number ILIKE '%' || $2 || '%')
          AND ($3::text IS NULL OR out_status = $3)
          AND ($4::text IS NULL OR out_review_status = $4)
          AND ($5::text IS NULL OR out_legal_clearance_status = $5)
        ORDER BY out_created_at DESC`,
        [
          JSON.stringify(req.assertion),
          searchTerm,
          statusFilter,
          reviewFilter,
          legalFilter
        ]
      );

      res.status(200).json({
        success: true,
        disclosures: result.rows
      });
    } catch (err: unknown) {
      const errRecord = (typeof err === 'object' && err !== null) ? (err as Record<string, unknown>) : {};
      const errMsg = typeof errRecord.message === 'string' ? errRecord.message : '';

      if (isPasswordChangeRequired(err)) {
        return next(createPasswordChangeRequiredError());
      }

      if (errMsg.includes('FORBIDDEN') || errRecord.code === '42501' || errMsg.includes('insufficient_privilege')) {
        return next(new AppError({
          statusCode: 403,
          code: 'DISCLOSURE_ACCESS_DENIED',
          title: 'Forbidden Resource Access',
          detail: 'Actor is not authorized to list disclosures.'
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

export function getDisclosureAttachmentsHandler(dbPool?: Pool) {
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
          detail: 'Verified request assertion is required to view attachments.'
        });
      }

      const disclosureId = req.params.id;
      if (!disclosureId || !UUID_REGEX.test(disclosureId)) {
        throw new AppError({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          title: 'Validation Failed',
          detail: 'Disclosure identifier must be a valid UUID.'
        });
      }

      const result = await dbPool.query<AttachmentItemDto>(
        `SELECT
          out_id AS id,
          out_disclosure_id AS "disclosureId",
          out_file_name AS "fileName",
          out_file_size_bytes AS "fileSizeBytes",
          out_mime_type AS "mimeType",
          out_sha256_hash AS "sha256Hash",
          out_scan_status AS "scanStatus",
          out_created_at AS "createdAt"
        FROM public.get_disclosure_attachments_v1($1::jsonb, $2::uuid)`,
        [JSON.stringify(req.assertion), disclosureId]
      );

      res.status(200).json({
        success: true,
        attachments: result.rows
      });
    } catch (err: unknown) {
      const errRecord = (typeof err === 'object' && err !== null) ? (err as Record<string, unknown>) : {};
      const errMsg = typeof errRecord.message === 'string' ? errRecord.message : '';

      if (errMsg.includes('NOT_FOUND') || errRecord.code === 'P0002') {
        return next(new AppError({
          statusCode: 404,
          code: 'RESOURCE_NOT_FOUND',
          title: 'Resource Not Found',
          detail: `Disclosure "${req.params.id}" does not exist.`
        }));
      }

      if (isPasswordChangeRequired(err)) {
        return next(createPasswordChangeRequiredError());
      }

      if (errMsg.includes('FORBIDDEN') || errRecord.code === '42501' || errMsg.includes('insufficient_privilege')) {
        return next(new AppError({
          statusCode: 403,
          code: 'DISCLOSURE_ACCESS_DENIED',
          title: 'Forbidden Resource Access',
          detail: 'Actor is not authorized to view attachments for this disclosure.'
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

export function createAttachmentHandler(dbPool?: Pool) {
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
          detail: 'Verified request assertion is required to upload attachments.'
        });
      }

      const parseResult = CreateAttachmentSchema.safeParse(req.body);
      if (!parseResult.success) {
        throw parseResult.error;
      }

      const { disclosureId, fileName, fileSizeBytes, mimeType, sha256Hash } = parseResult.data;
      // The storage key is always chosen by the server; any client-supplied path is ignored.
      const storagePath = `disclosures/${disclosureId}/${crypto.randomUUID()}`;

      const result = await dbPool.query<{
        out_attachment_id: string;
        out_token_id: string;
        out_token_expires_at: string;
      }>(
        `SELECT out_attachment_id, out_token_id, out_token_expires_at
         FROM public.create_attachment_metadata_v1($1::jsonb, $2::uuid, $3::varchar, $4::bigint, $5::varchar, $6::varchar, $7::text)`,
        [
          JSON.stringify(req.assertion),
          disclosureId,
          fileName,
          fileSizeBytes,
          mimeType,
          sha256Hash,
          storagePath
        ]
      );

      const row = result.rows[0];
      if (!row) {
        throw new Error('Database gateway did not return attachment metadata');
      }

      res.status(201).json({
        success: true,
        attachmentId: row.out_attachment_id,
        message: 'Attachment metadata registered successfully in PENDING_SCAN state'
      });
    } catch (err: unknown) {
      const errRecord = (typeof err === 'object' && err !== null) ? (err as Record<string, unknown>) : {};
      const errMsg = typeof errRecord.message === 'string' ? errRecord.message : '';

      if (isPasswordChangeRequired(err)) {
        return next(createPasswordChangeRequiredError());
      }

      if (errMsg.includes('FORBIDDEN') || errRecord.code === '42501' || errMsg.includes('insufficient_privilege')) {
        return next(new AppError({
          statusCode: 403,
          code: 'ATTACHMENT_FORBIDDEN',
          title: 'Forbidden Attachment Action',
          detail: 'Only the primary inventor may upload attachments to this draft disclosure.'
        }));
      }

      if (errMsg.includes('INVALID_STATE')) {
        return next(new AppError({
          statusCode: 422,
          code: 'INVALID_WORKFLOW_STATE',
          title: 'Invalid State',
          detail: 'Attachments can only be uploaded to DRAFT disclosures.'
        }));
      }

      if (errMsg.includes('NOT_FOUND') || errRecord.code === 'P0002') {
        return next(new AppError({
          statusCode: 404,
          code: 'RESOURCE_NOT_FOUND',
          title: 'Resource Not Found',
          detail: 'Target disclosure does not exist.'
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

export function assignDisclosureReviewerHandler(dbPool?: Pool) {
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
          detail: 'Verified request assertion is required to invoke database gateway.'
        });
      }

      const disclosureId = req.params.id;
      if (!disclosureId || !UUID_REGEX.test(disclosureId)) {
        throw new AppError({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          title: 'Validation Failed',
          detail: 'Disclosure identifier must be a valid UUID.'
        });
      }

      const parseResult = AssignReviewerSchema.safeParse(req.body);
      if (!parseResult.success) {
        throw new AppError({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          title: 'Validation Failed',
          detail: parseResult.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(', ')
        });
      }

      const { reviewerId } = parseResult.data;

      await dbPool.query(
        'SELECT public.assign_disclosure_reviewer_v1($1::jsonb, $2::uuid, $3::uuid)',
        [JSON.stringify(req.assertion), disclosureId, reviewerId]
      );

      res.status(200).json({
        success: true,
        message: 'Reviewer successfully assigned to disclosure.',
        disclosureId,
        reviewerId
      });
    } catch (err: unknown) {
      if (isDatabaseUnavailable(err)) {
        return next(new AppError({
          statusCode: 503,
          code: 'DATABASE_UNAVAILABLE',
          title: 'Database Unavailable',
          detail: 'Database connection failed or service is temporarily unavailable.'
        }));
      }

      const errRecord = (typeof err === 'object' && err !== null) ? (err as Record<string, unknown>) : {};
      const errMsg = typeof errRecord.message === 'string' ? errRecord.message : '';

      if (isPasswordChangeRequired(err)) {
        return next(createPasswordChangeRequiredError());
      }

      if (errMsg.includes('FORBIDDEN') || errRecord.code === '42501' || errMsg.includes('insufficient_privilege')) {
        const isTargetReviewer = errMsg.includes('Reviewer') && (errMsg.includes('does not possess') || errMsg.includes('role'));
        return next(new AppError({
          statusCode: 403,
          code: isTargetReviewer ? 'INVALID_REVIEWER_ROLE' : 'ADMIN_FORBIDDEN',
          title: isTargetReviewer ? 'Invalid Reviewer Role' : 'Forbidden Operation',
          detail: isTargetReviewer
            ? 'Target user must possess the Reviewer role and be in ACTIVE status.'
            : 'Only institutional Administrators may assign disclosure reviewers.'
        }));
      }

      if (errMsg.includes('INVALID_STATE')) {
        return next(new AppError({
          statusCode: 422,
          code: 'INVALID_WORKFLOW_STATE',
          title: 'Invalid State',
          detail: errMsg.replace(/^[^:]*:\s*/, '') || 'Reviewers can only be assigned to SUBMITTED or APPROVED disclosures.'
        }));
      }

      if (errMsg.includes('NOT_FOUND') || errRecord.code === 'P0002') {
        return next(new AppError({
          statusCode: 404,
          code: 'RESOURCE_NOT_FOUND',
          title: 'Resource Not Found',
          detail: `Disclosure "${req.params.id}" does not exist.`
        }));
      }

      next(err);
    }
  };
}
