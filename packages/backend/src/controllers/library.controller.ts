import { Request, Response, NextFunction } from 'express';
import type { Pool } from 'pg';
import { SaveLibraryDocumentSchema, LIBRARY_FILE_MAX_BYTES, LIBRARY_FILE_TYPES } from '@ipr/shared';
import { AppError } from '../middleware/error-handler.middleware.js';
import { mapGatewayError } from '../utils/gateway-errors.util.js';
import type { AntivirusScannerService } from '../services/scanner.service.js';
import { ScannerUnavailableError } from '../services/antivirus/antivirus-engine.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function ctx(dbPool: Pool | undefined, req: Request): Pool {
  if (!dbPool) throw new AppError({ statusCode: 503, code: 'DATABASE_UNAVAILABLE', title: 'Database Unavailable', detail: 'Database connection pool is not configured.' });
  if (!req.assertion) throw new AppError({ statusCode: 401, code: 'BFF_ASSERTION_MISSING', title: 'Missing Request Assertion', detail: 'Verified request assertion is required.' });
  return dbPool;
}

function idOf(req: Request): string {
  const id = String(req.params.id ?? '');
  if (!UUID_REGEX.test(id)) throw new AppError({ statusCode: 400, code: 'VALIDATION_FAILED', title: 'Validation Failed', detail: 'The document id is not valid.' });
  return id;
}

/** The first bytes decide the type; the declared Content-Type and the file name are not trusted. */
export function sniffLibraryFile(buf: Buffer): string | null {
  if (buf.length > 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return LIBRARY_FILE_TYPES.pdf;
  if (buf.length > 30 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04 && buf.includes(Buffer.from('word/'))) return LIBRARY_FILE_TYPES.docx;
  return null;
}

/** GET /api/v1/library[?includeUnpublished=true] : published documents (the unpublished ones are for the Administrator only). */
export function listLibraryHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = ctx(dbPool, req);
      const result = await pool.query<{ result: unknown }>('SELECT public.list_library_v1($1::jsonb, $2::boolean) AS result', [JSON.stringify(req.assertion), req.query.includeUnpublished === 'true']);
      res.status(200).json({ success: true, documents: result.rows[0]?.result ?? [] });
    } catch (err) {
      next(mapGatewayError(err, 'document'));
    }
  };
}

/** GET /api/v1/library/:id */
export function getLibraryDocumentHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = ctx(dbPool, req);
      const id = idOf(req);
      const result = await pool.query<{ result: unknown }>('SELECT public.get_library_document_v1($1::jsonb, $2::uuid) AS result', [JSON.stringify(req.assertion), id]);
      res.status(200).json({ success: true, document: result.rows[0]?.result });
    } catch (err) {
      next(mapGatewayError(err, 'document'));
    }
  };
}

/** GET /api/v1/library/:id/file : PDFs open in the browser, Word files download. */
export function getLibraryFileHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = ctx(dbPool, req);
      const id = idOf(req);
      const result = await pool.query<{ out_data: Buffer; out_name: string; out_mime: string }>('SELECT * FROM public.get_library_file_v1($1::jsonb, $2::uuid)', [JSON.stringify(req.assertion), id]);
      const row = result.rows[0];
      if (!row?.out_data) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', title: 'Resource Not Found', detail: 'File does not exist.' });
      const asciiName = row.out_name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '_');
      const inline = row.out_mime === LIBRARY_FILE_TYPES.pdf;
      res.setHeader('Content-Type', row.out_mime);
      res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(row.out_name)}`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.status(200).send(Buffer.from(row.out_data));
    } catch (err) {
      next(err instanceof AppError ? err : mapGatewayError(err, 'document'));
    }
  };
}

/** POST /api/v1/library { id?, category, title, description, kind, linkUrl, bodyText, versionLabel, sortOrder, isPublished } (Administrator) */
export function saveLibraryDocumentHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = ctx(dbPool, req);
      const body = SaveLibraryDocumentSchema.safeParse(req.body);
      if (!body.success) throw body.error;
      const d = body.data;
      const result = await pool.query<{ id: string }>(
        'SELECT public.save_library_document_v1($1::jsonb, $2::uuid, $3::text, $4::text, $5::text, $6::text, $7::text, $8::text, $9::text, $10::int, $11::boolean) AS id',
        [JSON.stringify(req.assertion), d.id ?? null, d.category, d.title, d.description, d.kind, d.linkUrl || null, d.bodyText || null, d.versionLabel, d.sortOrder, d.isPublished]
      );
      res.status(d.id ? 200 : 201).json({ success: true, id: result.rows[0]?.id });
    } catch (err) {
      next(mapGatewayError(err, 'document'));
    }
  };
}

/** A PDF or Word upload (raw body, ?name=): size, real type and virus scan are checked before anything is stored. */
export async function acceptDocumentUpload(req: Request, scanner?: AntivirusScannerService): Promise<{ bytes: Buffer; name: string; mime: string }> {
  const bytes = Buffer.isBuffer(req.body) ? req.body : (req.rawBody ?? Buffer.alloc(0));
  const name = String(req.query.name ?? '').trim();
  if (bytes.length === 0) throw new AppError({ statusCode: 400, code: 'VALIDATION_FAILED', title: 'Validation Failed', detail: 'Choose a PDF or Word file to upload.' });
  if (!name || name.length > 255) throw new AppError({ statusCode: 400, code: 'VALIDATION_FAILED', title: 'Validation Failed', detail: 'The file needs a name of up to 255 characters.' });
  if (bytes.length > LIBRARY_FILE_MAX_BYTES) throw new AppError({ statusCode: 413, code: 'PAYLOAD_TOO_LARGE', title: 'File Too Large', detail: 'The file must be 15 MB or smaller.' });
  const mime = sniffLibraryFile(bytes);
  if (!mime) throw new AppError({ statusCode: 415, code: 'UNSUPPORTED_MEDIA_TYPE', title: 'Unsupported File', detail: 'Only PDF and Word (.docx) files are accepted.' });
  // Never store a file that was not scanned.
  const down = () => new AppError({ statusCode: 503, code: 'SCANNER_UNAVAILABLE', title: 'Antivirus Scanner Unavailable', detail: 'The antivirus scanner is not available right now, so the file was not accepted. Please try again shortly.' });
  if (!scanner) throw down();
  let verdict;
  try {
    verdict = await scanner.scanBytes(bytes);
  } catch (scanErr) {
    throw scanErr instanceof ScannerUnavailableError ? down() : scanErr;
  }
  if (verdict.status !== 'CLEAN') {
    throw new AppError({ statusCode: 422, code: 'FILE_REJECTED', title: 'File Rejected', detail: verdict.status === 'INFECTED' ? 'The file failed the antivirus scan and was not accepted.' : 'The file could not be scanned and was not accepted.' });
  }
  return { bytes, name, mime };
}

/** POST /api/v1/library/:id/file?name=... (raw bytes; type-checked and virus-scanned before it is stored) */
export function uploadLibraryFileHandler(dbPool?: Pool, scanner?: AntivirusScannerService) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = ctx(dbPool, req);
      const id = idOf(req);
      const { bytes, name, mime } = await acceptDocumentUpload(req, scanner);
      await pool.query('SELECT public.set_library_file_v1($1::jsonb, $2::uuid, $3::bytea, $4::text, $5::text)', [JSON.stringify(req.assertion), id, bytes, name, mime]);
      res.status(200).json({ success: true });
    } catch (err) {
      next(err instanceof AppError ? err : mapGatewayError(err, 'document'));
    }
  };
}

/** DELETE /api/v1/library/:id (Administrator; permanent) */
export function deleteLibraryDocumentHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = ctx(dbPool, req);
      const id = idOf(req);
      await pool.query('SELECT public.delete_library_document_v1($1::jsonb, $2::uuid)', [JSON.stringify(req.assertion), id]);
      res.status(200).json({ success: true });
    } catch (err) {
      next(mapGatewayError(err, 'document'));
    }
  };
}
