import { Request, Response, NextFunction } from 'express';
import type { Pool } from 'pg';
import { SendSupportMessageSchema, ReplySupportMessageSchema, SaveAnnouncementSchema, SaveFaqItemSchema, LIBRARY_FILE_TYPES } from '@ipr/shared';
import { AppError } from '../middleware/error-handler.middleware.js';
import { mapGatewayError } from '../utils/gateway-errors.util.js';
import type { AntivirusScannerService } from '../services/scanner.service.js';
import { acceptDocumentUpload } from './library.controller.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function pool(dbPool: Pool | undefined, req: Request): Pool {
  if (!dbPool) throw new AppError({ statusCode: 503, code: 'DATABASE_UNAVAILABLE', title: 'Database Unavailable', detail: 'Database connection pool is not configured.' });
  if (!req.assertion) throw new AppError({ statusCode: 401, code: 'BFF_ASSERTION_MISSING', title: 'Missing Request Assertion', detail: 'Verified request assertion is required.' });
  return dbPool;
}

/** GET /api/v1/support : the FAQ, announcements for my role and my own messages (every signed-in role). */
export function supportContentHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const p = pool(dbPool, req);
      const result = await p.query<{ result: unknown }>('SELECT public.get_support_content_v1($1::jsonb) AS result', [JSON.stringify(req.assertion)]);
      res.status(200).json({ success: true, support: result.rows[0]?.result });
    } catch (err) {
      next(mapGatewayError(err, 'support'));
    }
  };
}

/** POST /api/v1/support/messages { topic, message, trackingNumber? } : the sender is the signed-in account. */
export function sendSupportMessageHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const p = pool(dbPool, req);
      const body = SendSupportMessageSchema.safeParse(req.body);
      if (!body.success) throw body.error;
      const d = body.data;
      const result = await p.query<{ id: string }>(
        'SELECT public.submit_support_message_v1($1::jsonb, $2::text, $3::text, $4::text) AS id',
        [JSON.stringify(req.assertion), d.topic, d.message, d.trackingNumber || null]
      );
      res.status(201).json({ success: true, id: result.rows[0]?.id });
    } catch (err) {
      next(mapGatewayError(err, 'support message'));
    }
  };
}

/** GET /api/v1/support/admin (Administrator) */
export function supportAdminHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const p = pool(dbPool, req);
      const result = await p.query<{ result: unknown }>('SELECT public.get_support_admin_v1($1::jsonb) AS result', [JSON.stringify(req.assertion)]);
      res.status(200).json({ success: true, support: result.rows[0]?.result });
    } catch (err) {
      next(mapGatewayError(err, 'support'));
    }
  };
}

/** POST /api/v1/support/messages/:id/reply { reply } (Administrator) */
export function replySupportMessageHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const p = pool(dbPool, req);
      const id = String(req.params.id ?? '');
      if (!UUID_REGEX.test(id)) throw new AppError({ statusCode: 400, code: 'VALIDATION_FAILED', title: 'Validation Failed', detail: 'The message id is not valid.' });
      const body = ReplySupportMessageSchema.safeParse(req.body);
      if (!body.success) throw body.error;
      await p.query('SELECT public.reply_support_message_v1($1::jsonb, $2::uuid, $3::text)', [JSON.stringify(req.assertion), id, body.data.reply]);
      res.status(200).json({ success: true });
    } catch (err) {
      next(mapGatewayError(err, 'support message'));
    }
  };
}

/** POST /api/v1/support/announcements { id?, title, body, audience, expiresAt?, isActive } (Administrator) */
export function saveAnnouncementHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const p = pool(dbPool, req);
      const body = SaveAnnouncementSchema.safeParse(req.body);
      if (!body.success) throw body.error;
      const d = body.data;
      const result = await p.query<{ id: string }>(
        'SELECT public.save_announcement_v1($1::jsonb, $2::uuid, $3::text, $4::text, $5::text[], $6::timestamptz, $7::boolean) AS id',
        [JSON.stringify(req.assertion), d.id ?? null, d.title, d.body, d.audience, d.expiresAt ?? null, d.isActive]
      );
      res.status(d.id ? 200 : 201).json({ success: true, id: result.rows[0]?.id });
    } catch (err) {
      next(mapGatewayError(err, 'announcement'));
    }
  };
}

/** POST /api/v1/support/faq { id?, category, question, answer, sortOrder, isActive } (Administrator) */
export function saveFaqItemHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const p = pool(dbPool, req);
      const body = SaveFaqItemSchema.safeParse(req.body);
      if (!body.success) throw body.error;
      const d = body.data;
      const result = await p.query<{ id: string }>(
        'SELECT public.save_faq_item_v1($1::jsonb, $2::uuid, $3::text, $4::text, $5::text, $6::int, $7::boolean) AS id',
        [JSON.stringify(req.assertion), d.id ?? null, d.category, d.question, d.answer, d.sortOrder, d.isActive]
      );
      res.status(d.id ? 200 : 201).json({ success: true, id: result.rows[0]?.id });
    } catch (err) {
      next(mapGatewayError(err, 'FAQ entry'));
    }
  };
}

/** POST /api/v1/support/announcements/:id/file?name=... (Administrator; PDF or Word, virus scanned before it is stored) */
export function uploadAnnouncementFileHandler(dbPool?: Pool, scanner?: AntivirusScannerService) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const p = pool(dbPool, req);
      const id = String(req.params.id ?? '');
      if (!UUID_REGEX.test(id)) throw new AppError({ statusCode: 400, code: 'VALIDATION_FAILED', title: 'Validation Failed', detail: 'The announcement id is not valid.' });
      const { bytes, name, mime } = await acceptDocumentUpload(req, scanner);
      await p.query('SELECT public.set_announcement_file_v1($1::jsonb, $2::uuid, $3::bytea, $4::text, $5::text)', [JSON.stringify(req.assertion), id, bytes, name, mime]);
      res.status(200).json({ success: true });
    } catch (err) {
      next(err instanceof AppError ? err : mapGatewayError(err, 'announcement'));
    }
  };
}

/** GET /api/v1/support/announcements/:id/file : PDFs open in the browser, Word files download. */
export function getAnnouncementFileHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const p = pool(dbPool, req);
      const id = String(req.params.id ?? '');
      if (!UUID_REGEX.test(id)) throw new AppError({ statusCode: 400, code: 'VALIDATION_FAILED', title: 'Validation Failed', detail: 'The announcement id is not valid.' });
      const result = await p.query<{ out_data: Buffer; out_name: string; out_mime: string }>('SELECT * FROM public.get_announcement_file_v1($1::jsonb, $2::uuid)', [JSON.stringify(req.assertion), id]);
      const row = result.rows[0];
      if (!row?.out_data) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', title: 'Resource Not Found', detail: 'File does not exist.' });
      const asciiName = row.out_name.replace(/[^ -~]/g, '_').replace(/"/g, '_');
      const inline = row.out_mime === LIBRARY_FILE_TYPES.pdf;
      res.setHeader('Content-Type', row.out_mime);
      res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(row.out_name)}`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.status(200).send(Buffer.from(row.out_data));
    } catch (err) {
      next(err instanceof AppError ? err : mapGatewayError(err, 'announcement'));
    }
  };
}
