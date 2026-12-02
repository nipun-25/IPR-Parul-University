import { Request, Response, NextFunction } from 'express';
import type { Pool } from 'pg';
import { AppError } from '../middleware/error-handler.middleware.js';
import { mapGatewayError } from '../utils/gateway-errors.util.js';

const STAGE_TABS = ['TOTAL', 'FILING', 'PUBLICATION', 'FER', 'GRANT'];

function pool(dbPool: Pool | undefined, req: Request): Pool {
  if (!dbPool) throw new AppError({ statusCode: 503, code: 'DATABASE_UNAVAILABLE', title: 'Database Unavailable', detail: 'Database connection pool is not configured.' });
  if (!req.assertion) throw new AppError({ statusCode: 401, code: 'BFF_ASSERTION_MISSING', title: 'Missing Request Assertion', detail: 'Verified request assertion is required.' });
  return dbPool;
}

function yearOf(req: Request): number | null {
  const raw = req.query.year;
  if (raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 2000 || n > 2100) {
    throw new AppError({ statusCode: 400, code: 'VALIDATION_FAILED', title: 'Validation Failed', detail: 'The year must be a whole year between 2000 and 2100.' });
  }
  return n;
}

/** GET /api/v1/leaderboard?stage=TOTAL|FILING|PUBLICATION|FER|GRANT&year=YYYY : ranked inventors, visible to every signed-in user. */
export function leaderboardHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const p = pool(dbPool, req);
      const stage = String(req.query.stage ?? 'TOTAL').toUpperCase();
      if (!STAGE_TABS.includes(stage)) {
        throw new AppError({ statusCode: 400, code: 'VALIDATION_FAILED', title: 'Validation Failed', detail: `The stage must be one of ${STAGE_TABS.join(', ')}.` });
      }
      const result = await p.query<{ result: unknown }>('SELECT public.get_leaderboard_v1($1::jsonb, $2::text, $3::int) AS result', [JSON.stringify(req.assertion), stage, yearOf(req)]);
      res.status(200).json({ success: true, leaderboard: result.rows[0]?.result });
    } catch (err) {
      next(mapGatewayError(err, 'leaderboard'));
    }
  };
}

/** GET /api/v1/analytics?year=YYYY : monthly filings, stage totals, rankings and the yearly tracker (Administrator). */
export function analyticsHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const p = pool(dbPool, req);
      const result = await p.query<{ result: unknown }>('SELECT public.get_analytics_v1($1::jsonb, $2::int) AS result', [JSON.stringify(req.assertion), yearOf(req)]);
      res.status(200).json({ success: true, analytics: result.rows[0]?.result });
    } catch (err) {
      next(mapGatewayError(err, 'analytics'));
    }
  };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** GET /api/v1/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD : real dated events (submissions, stage changes, hearings) the caller may see. */
export function calendarHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const p = pool(dbPool, req);
      const from = String(req.query.from ?? '');
      const to = String(req.query.to ?? '');
      const valid = (s: string) => DATE_RE.test(s) && !Number.isNaN(new Date(`${s}T00:00:00Z`).getTime());
      if (!valid(from) || !valid(to)) {
        throw new AppError({ statusCode: 400, code: 'VALIDATION_FAILED', title: 'Validation Failed', detail: 'Give from and to as YYYY-MM-DD dates.' });
      }
      const result = await p.query<{ result: unknown }>('SELECT public.get_calendar_events_v1($1::jsonb, $2::date, $3::date) AS result', [JSON.stringify(req.assertion), from, to]);
      res.status(200).json({ success: true, events: result.rows[0]?.result ?? [] });
    } catch (err) {
      next(mapGatewayError(err, 'calendar'));
    }
  };
}
