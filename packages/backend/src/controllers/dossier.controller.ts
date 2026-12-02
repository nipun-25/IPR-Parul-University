import { Request, Response, NextFunction } from 'express';
import type { Pool } from 'pg';
import { AppError } from '../middleware/error-handler.middleware.js';
import { mapGatewayError } from '../utils/gateway-errors.util.js';
import { buildDossier, dossierFileName, type DossierSource } from '../services/dossier/model.js';
import { renderDossierDocx, renderDossierPdf } from '../services/dossier/render.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** GET /api/v1/disclosures/:id/dossier/:format : the full disclosure as a PDF or Word file; the download is audited. */
export function downloadDossierHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!dbPool) throw new AppError({ statusCode: 503, code: 'DATABASE_UNAVAILABLE', title: 'Database Unavailable', detail: 'Database connection pool is not configured.' });
      if (!req.assertion) throw new AppError({ statusCode: 401, code: 'BFF_ASSERTION_MISSING', title: 'Missing Request Assertion', detail: 'Verified request assertion is required.' });
      const id = req.params.id;
      if (!id || !UUID_REGEX.test(id)) throw new AppError({ statusCode: 400, code: 'VALIDATION_FAILED', title: 'Validation Failed', detail: 'Disclosure identifier must be a valid UUID.' });
      const format = req.params.format;
      if (format !== 'pdf' && format !== 'docx') throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', title: 'Resource Not Found', detail: 'The dossier is available as pdf or docx.' });

      const result = await dbPool.query<{ result: DossierSource }>(
        'SELECT public.get_dossier_v1($1::jsonb, $2::uuid, $3::text) AS result',
        [JSON.stringify(req.assertion), id, format]
      );
      const source = result.rows[0]?.result;
      if (!source) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', title: 'Resource Not Found', detail: 'The requested disclosure does not exist.' });

      const dossier = buildDossier(source);
      const file = format === 'pdf' ? await renderDossierPdf(dossier) : await renderDossierDocx(dossier);
      res.status(200);
      res.setHeader('Content-Type', format === 'pdf' ? 'application/pdf' : DOCX_MIME);
      res.setHeader('Content-Disposition', `attachment; filename="${dossierFileName(dossier, format)}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(file);
    } catch (err) {
      next(mapGatewayError(err, 'disclosure'));
    }
  };
}
