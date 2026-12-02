import { Request, Response, NextFunction } from 'express';
import type { Pool } from 'pg';
import { AuditLogQuerySchema, type AuditLogItemDto } from '@ipr/shared';
import { AppError } from '../middleware/error-handler.middleware.js';
import { logger } from '../config/logger.config.js';
import { mapGatewayError } from '../utils/gateway-errors.util.js';

interface AuditRow {
  out_id: string;
  out_occurred_at: Date | string;
  out_actor_id: string | null;
  out_actor_email: string | null;
  out_actor_roles: string[] | null;
  out_action: string;
  out_entity_type: string | null;
  out_entity_id: string | null;
  out_details: Record<string, unknown> | null;
  out_ip_address: string | null;
  out_total_count: string | number;
}

export function toAuditItem(row: AuditRow): AuditLogItemDto {
  return {
    id: row.out_id,
    occurredAt: row.out_occurred_at instanceof Date ? row.out_occurred_at.toISOString() : row.out_occurred_at,
    actorId: row.out_actor_id,
    actorEmail: row.out_actor_email,
    actorRoles: row.out_actor_roles,
    action: row.out_action,
    entityType: row.out_entity_type,
    entityId: row.out_entity_id,
    details: row.out_details ?? {},
    ipAddress: row.out_ip_address
  };
}

/** GET /api/v1/audit-log — Administrator only (enforced in the database). */
export function listAuditLogHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!dbPool) {
        throw new AppError({ statusCode: 503, code: 'DATABASE_UNAVAILABLE', title: 'Database Unavailable', detail: 'Database connection pool is not configured.' });
      }
      if (!req.assertion) {
        throw new AppError({ statusCode: 401, code: 'BFF_ASSERTION_MISSING', title: 'Missing Request Assertion', detail: 'Verified request assertion is required.' });
      }
      const q = AuditLogQuerySchema.safeParse(req.query);
      if (!q.success) throw q.error;

      const result = await dbPool.query<AuditRow>(
        `SELECT * FROM public.list_audit_log_v1($1::jsonb, $2::varchar, $3::varchar, $4::varchar, $5::timestamptz, $6::timestamptz, $7::integer, $8::integer)`,
        [JSON.stringify(req.assertion), q.data.action ?? null, q.data.actorEmail ?? null, q.data.entityType ?? null, q.data.from ?? null, q.data.to ?? null, q.data.limit, q.data.offset]
      );
      res.status(200).json({
        success: true,
        items: result.rows.map(toAuditItem),
        totalCount: result.rows[0] ? Number(result.rows[0].out_total_count) : 0
      });
    } catch (err) {
      next(mapGatewayError(err, 'audit log'));
    }
  };
}

export type AuthAuditEvent = 'AUTH_LOGIN_SUCCESS' | 'AUTH_LOGIN_FAILED' | 'AUTH_LOGOUT' | 'AUTH_PASSWORD_CHANGED';

/**
 * Records an authentication event. Best effort by design: a problem with the audit write must never
 * block a sign-in or a password change, but it is logged (without personal data).
 */
export async function recordAuthEvent(
  dbPool: Pool | undefined,
  event: AuthAuditEvent,
  email: string,
  userId: string | null,
  ip: string | undefined
): Promise<void> {
  if (!dbPool) return;
  try {
    await dbPool.query(
      'SELECT public.record_auth_event_v1($1::varchar, $2::varchar, $3::uuid, $4::varchar)',
      [event, email.slice(0, 255), userId, ip ?? null]
    );
  } catch (err) {
    logger.warn({ event, err: err instanceof Error ? err.message : String(err) }, 'Could not record authentication audit event');
  }
}
