import crypto from 'node:crypto';
import { Request, Response, NextFunction } from 'express';
import type { Pool } from 'pg';
import type { IQuarantineStorageAdapter } from '@ipr/shared';
import { AppError } from '../middleware/error-handler.middleware.js';
import { mapGatewayError } from '../utils/gateway-errors.util.js';
import { buildFormDocx, formFileName, readinessForAll } from '../services/forms/builders.js';
import { FORM_NUMBERS, isFormNumber, type CaseFormData } from '../services/forms/model.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function context(dbPool: Pool | undefined, req: Request): { pool: Pool; patentId: string } {
  if (!dbPool) {
    throw new AppError({ statusCode: 503, code: 'DATABASE_UNAVAILABLE', title: 'Database Unavailable', detail: 'Database connection pool is not configured.' });
  }
  if (!req.assertion) {
    throw new AppError({ statusCode: 401, code: 'BFF_ASSERTION_MISSING', title: 'Missing Request Assertion', detail: 'Verified request assertion is required.' });
  }
  const id = req.params.id;
  if (!id || !UUID_REGEX.test(id)) {
    throw new AppError({ statusCode: 400, code: 'VALIDATION_FAILED', title: 'Validation Failed', detail: 'Patent identifier must be a valid UUID.' });
  }
  return { pool: dbPool, patentId: id };
}

async function loadFormData(pool: Pool, req: Request, patentId: string, forms: string[] | null): Promise<CaseFormData> {
  const result = await pool.query<{ result: CaseFormData }>(
    'SELECT public.get_case_form_data_v1($1::jsonb, $2::uuid, $3::text[]) AS result',
    [JSON.stringify(req.assertion), patentId, forms]
  );
  const data = result.rows[0]?.result;
  if (!data) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', title: 'Resource Not Found', detail: 'The requested case does not exist.' });
  return data;
}

/**
 * Reads each inventor's uploaded signature from private storage for Form 1. The database only names a clean PNG/JPEG of
 * this disclosure; a file that is missing from storage or whose checksum differs is left out (the inventor signs by hand).
 */
async function attachInventorSignatures(data: CaseFormData, storage?: IQuarantineStorageAdapter): Promise<void> {
  for (const inv of data.inventors) {
    // Signatures uploaded via CasePartiesModal are already embedded from patent_party_signatures.
    if (inv.signatureImage?.dataBase64) continue;
    inv.signatureImage = null;
    if (!storage || !inv.signatureAttachmentId || !inv.signatureSha256) continue;
    const stored = await storage.getApprovedObject(inv.signatureAttachmentId).catch(() => null);
    if (!stored) continue;
    if (crypto.createHash('sha256').update(stored.content).digest('hex') !== inv.signatureSha256.toLowerCase()) continue;
    const mime = stored.content.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ? 'image/png' : 'image/jpeg';
    inv.signatureImage = { mimeType: mime, dataBase64: stored.content.toString('base64') };
  }
}

/** GET /api/v1/patents/:id/forms : what each form still lacks, so Legal can fix it before downloading. */
export function listCaseFormsHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { pool, patentId } = context(dbPool, req);
      const data = await loadFormData(pool, req, patentId, null);
      res.status(200).json({
        success: true,
        canEditForm2: Boolean(data.form2?.canEdit),
        modeOfFiling: data.modeOfFiling ?? null,
        case: {
          trackingNumber: data.trackingNumber,
          title: data.title,
          applicationNumber: data.applicationNumber,
          filingDate: data.filingDate
        },
        forms: readinessForAll(data)
      });
    } catch (err) {
      next(mapGatewayError(err, 'case'));
    }
  };
}

/** GET /api/v1/patents/:id/forms/:form/download : the generated Word file. */
export function downloadCaseFormHandler(dbPool?: Pool, storage?: IQuarantineStorageAdapter) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { pool, patentId } = context(dbPool, req);
      const n = Number(req.params.form);
      if (!isFormNumber(n)) {
        throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', title: 'Resource Not Found', detail: `Form ${req.params.form} is not available. Available forms: ${FORM_NUMBERS.join(', ')}.` });
      }
      const data = await loadFormData(pool, req, patentId, [`Form ${n}`]);
      if (n === 1) await attachInventorSignatures(data, storage);
      const file = await buildFormDocx(n, data);
      res.status(200);
      res.setHeader('Content-Type', DOCX_MIME);
      res.setHeader('Content-Disposition', `attachment; filename="${formFileName(n, data)}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(file);
    } catch (err) {
      next(mapGatewayError(err, 'case'));
    }
  };
}
