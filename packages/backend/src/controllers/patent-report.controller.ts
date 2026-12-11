import { Request, Response, NextFunction } from 'express';
import type { Pool } from 'pg';
import { ExportPatentReportSchema, SetPublicationDetailsSchema, type PatentReportRowDto } from '@ipr/shared';
import { AppError } from '../middleware/error-handler.middleware.js';
import { mapGatewayError } from '../utils/gateway-errors.util.js';
import { renderNaacReport, renderNirfReport, nirfRows } from '../services/reports/patent-report-xlsx.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function ctx(dbPool: Pool | undefined, req: Request): Pool {
  if (!dbPool) throw new AppError({ statusCode: 503, code: 'DATABASE_UNAVAILABLE', title: 'Database Unavailable', detail: 'Database connection pool is not configured.' });
  if (!req.assertion) throw new AppError({ statusCode: 401, code: 'BFF_ASSERTION_MISSING', title: 'Missing Request Assertion', detail: 'Verified request assertion is required.' });
  return dbPool;
}

function idOf(req: Request): string {
  const id = String(req.params.id ?? '');
  if (!UUID_REGEX.test(id)) throw new AppError({ statusCode: 400, code: 'VALIDATION_FAILED', title: 'Validation Failed', detail: 'The case id is not valid.' });
  return id;
}

/** GET /api/v1/reports/patents : every case that has reached Filing (Administrator). */
export function listPatentReportHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = ctx(dbPool, req);
      const result = await pool.query<{ result: PatentReportRowDto[] }>('SELECT public.get_patent_report_v1($1::jsonb) AS result', [JSON.stringify(req.assertion)]);
      res.status(200).json({ success: true, cases: result.rows[0]?.result ?? [] });
    } catch (err) {
      next(mapGatewayError(err, 'report'));
    }
  };
}

/** POST /api/v1/reports/patents/export { format, ids, endYear?, disciplineName?, instituteId? } : the Excel file; audited. */
export function exportPatentReportHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = ctx(dbPool, req);
      const body = ExportPatentReportSchema.safeParse(req.body);
      if (!body.success) throw body.error;
      const { format, ids, disciplineName, instituteId } = body.data;
      const endYear = body.data.endYear ?? new Date().getFullYear() - 1;
      const result = await pool.query<{ result: PatentReportRowDto[] }>(
        'SELECT public.get_patent_report_v1($1::jsonb, $2::uuid[], $3::text) AS result',
        [JSON.stringify(req.assertion), ids, format]
      );
      const rows = result.rows[0]?.result ?? [];
      if (rows.length === 0 || (format === 'NIRF' && nirfRows(rows, endYear).length === 0)) {
        throw new AppError({ statusCode: 422, code: 'NOTHING_TO_REPORT', title: 'Nothing To Report', detail: format === 'NIRF' ? `None of the selected cases is Published or Granted within ${endYear - 2} to ${endYear}.` : 'None of the selected cases can be reported.' });
      }
      const file = format === 'NAAC' ? await renderNaacReport(rows) : await renderNirfReport(rows, { endYear, disciplineName, instituteId });
      const name = format === 'NAAC' ? 'NAAC_3.4.3_Patents.xlsx' : `IPR_Form_NIRF${endYear + 2}.xlsx`;
      res.status(200);
      res.setHeader('Content-Type', XLSX_MIME);
      res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(file);
    } catch (err) {
      next(err instanceof AppError ? err : mapGatewayError(err, 'report'));
    }
  };
}

/** GET /api/v1/patents/:id/publication-details (Administrator or the assigned Legal officer). */
export function getPublicationDetailsHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = ctx(dbPool, req);
      const result = await pool.query<{ result: unknown }>('SELECT public.get_patent_publication_details_v1($1::jsonb, $2::uuid) AS result', [JSON.stringify(req.assertion), idOf(req)]);
      res.status(200).json({ success: true, details: result.rows[0]?.result });
    } catch (err) {
      next(err instanceof AppError ? err : mapGatewayError(err, 'patent case'));
    }
  };
}

/** POST /api/v1/patents/:id/publication-details */
export function setPublicationDetailsHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = ctx(dbPool, req);
      const id = idOf(req);
      const body = SetPublicationDetailsSchema.safeParse(req.body);
      if (!body.success) throw body.error;
      const d = body.data;
      await pool.query(
        'SELECT public.set_patent_publication_details_v1($1::jsonb, $2::uuid, $3::text, $4::date, $5::text, $6::date, $7::text, $8::text, $9::text)',
        [JSON.stringify(req.assertion), id, d.publicationNumber, d.publicationDate || null, d.grantNumber, d.grantDate || null, d.applicantName, d.assigneeName, d.sourceProofUrl]
      );
      res.status(200).json({ success: true });
    } catch (err) {
      next(err instanceof AppError ? err : mapGatewayError(err, 'patent case'));
    }
  };
}
