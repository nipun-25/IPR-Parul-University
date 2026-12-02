import { Request, Response, NextFunction } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { IQuarantineStorageAdapter } from '@ipr/shared';
import { AppError } from '../middleware/error-handler.middleware.js';
import { mapGatewayError } from '../utils/gateway-errors.util.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const WithdrawSchema = z.object({ reason: z.string().max(1000).optional() }).strict();

function ctx(dbPool: Pool | undefined, req: Request): Pool {
  if (!dbPool) throw new AppError({ statusCode: 503, code: 'DATABASE_UNAVAILABLE', title: 'Database Unavailable', detail: 'Database connection pool is not configured.' });
  if (!req.assertion) throw new AppError({ statusCode: 401, code: 'BFF_ASSERTION_MISSING', title: 'Missing Request Assertion', detail: 'Verified request assertion is required.' });
  return dbPool;
}

function idOf(req: Request): string {
  const id = String(req.params.id ?? '');
  if (!UUID_REGEX.test(id)) throw new AppError({ statusCode: 400, code: 'VALIDATION_FAILED', title: 'Validation Failed', detail: 'The disclosure id is not valid.' });
  return id;
}

/**
 * DELETE /api/v1/drafts/:id
 * Removes a draft that was never submitted, together with its uploaded files. The database decides whether the caller
 * may do it and returns the attachment ids; the stored bytes are then removed (a failure there is not fatal: the
 * database rows are already gone and nothing refers to the leftover file).
 */
export function deleteDraftHandler(dbPool?: Pool, storage?: IQuarantineStorageAdapter) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = ctx(dbPool, req);
      const id = idOf(req);
      const result = await pool.query<{ ids: string[] | null }>('SELECT public.delete_draft_disclosure_v1($1::jsonb, $2::uuid) AS ids', [JSON.stringify(req.assertion), id]);
      const ids = result.rows[0]?.ids ?? [];
      // deleteObject removes the quarantined and the approved copy; fall back to the quarantine copy only.
      const remove = storage?.deleteObject?.bind(storage) ?? storage?.deleteQuarantineObject?.bind(storage);
      if (remove) {
        for (const attachmentId of ids) await remove(attachmentId).catch(() => undefined);
      }
      res.status(200).json({ success: true, deleted: true, disclosureId: id, filesRemoved: ids.length });
    } catch (err) {
      next(mapGatewayError(err, 'draft'));
    }
  };
}

/** POST /api/v1/disclosures/:id/withdraw  { reason? } : closes a pending disclosure; the record is kept. */
export function withdrawDisclosureHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = ctx(dbPool, req);
      const id = idOf(req);
      const body = WithdrawSchema.safeParse(req.body ?? {});
      if (!body.success) throw new AppError({ statusCode: 400, code: 'SCHEMA_VALIDATION_FAILED', title: 'Validation Failed', detail: 'The reason must be text of at most 1000 characters.' });
      await pool.query('SELECT public.withdraw_disclosure_v1($1::jsonb, $2::uuid, $3::text)', [JSON.stringify(req.assertion), id, body.data.reason ?? null]);
      res.status(200).json({ success: true, withdrawn: true, disclosureId: id });
    } catch (err) {
      next(mapGatewayError(err, 'disclosure'));
    }
  };
}
