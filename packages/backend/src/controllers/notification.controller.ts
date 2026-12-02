import { Request, Response, NextFunction } from 'express';
import type { Pool } from 'pg';
import { NotificationListQuerySchema, LIVE_EVENT_NOTIFICATION, type NotificationItemDto } from '@ipr/shared';
import { AppError } from '../middleware/error-handler.middleware.js';
import { mapGatewayError } from '../utils/gateway-errors.util.js';
import type { RealtimeHub } from '../services/realtime.service.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface NotificationRow {
  out_id: string;
  out_kind: string;
  out_title: string;
  out_body: string;
  out_link: string | null;
  out_disclosure_id: string | null;
  out_read_at: Date | string | null;
  out_created_at: Date | string;
  out_total_count: string | number;
  out_unread_count: string | number;
}

const iso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : v);

/** Links are created by the database as relative portal paths; anything else is dropped. */
const safeLink = (link: string | null): string | null => (link && link.startsWith('/') && !link.startsWith('//') ? link : null);

export function toNotificationItem(row: NotificationRow): NotificationItemDto {
  return {
    id: row.out_id,
    kind: row.out_kind,
    title: row.out_title,
    body: row.out_body,
    link: safeLink(row.out_link),
    disclosureId: row.out_disclosure_id,
    readAt: row.out_read_at === null ? null : iso(row.out_read_at),
    createdAt: iso(row.out_created_at)
  };
}

function requireContext(dbPool: Pool | undefined, req: Request): Pool {
  if (!dbPool) {
    throw new AppError({ statusCode: 503, code: 'DATABASE_UNAVAILABLE', title: 'Database Unavailable', detail: 'Database connection pool is not configured.' });
  }
  if (!req.assertion) {
    throw new AppError({ statusCode: 401, code: 'BFF_ASSERTION_MISSING', title: 'Missing Request Assertion', detail: 'Verified request assertion is required.' });
  }
  return dbPool;
}

function requireId(req: Request): string {
  const id = req.params.id;
  if (!id || !UUID_REGEX.test(id)) {
    throw new AppError({ statusCode: 400, code: 'VALIDATION_FAILED', title: 'Validation Failed', detail: 'Notification identifier must be a valid UUID.' });
  }
  return id;
}

/** GET /api/v1/notifications?limit=&offset=&unreadOnly= */
export function listNotificationsHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = requireContext(dbPool, req);
      const query = NotificationListQuerySchema.safeParse(req.query);
      if (!query.success) throw query.error;

      const result = await pool.query<NotificationRow>(
        'SELECT * FROM public.list_my_notifications_v1($1::jsonb, $2::integer, $3::integer, $4::boolean)',
        [JSON.stringify(req.assertion), query.data.limit, query.data.offset, query.data.unreadOnly]
      );
      const first = result.rows[0];
      res.status(200).json({
        success: true,
        items: result.rows.map(toNotificationItem),
        totalCount: first ? Number(first.out_total_count) : 0,
        unreadCount: first ? Number(first.out_unread_count) : 0
      });
    } catch (err) {
      next(mapGatewayError(err, 'notifications'));
    }
  };
}

/** POST /api/v1/notifications/:id/read */
export function markNotificationReadHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = requireContext(dbPool, req);
      await pool.query('SELECT public.mark_notification_read_v1($1::jsonb, $2::uuid)', [JSON.stringify(req.assertion), requireId(req)]);
      res.status(200).json({ success: true });
    } catch (err) {
      next(mapGatewayError(err, 'notification'));
    }
  };
}

/** POST /api/v1/notifications/read-all */
export function markAllNotificationsReadHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = requireContext(dbPool, req);
      const result = await pool.query<{ mark_all_notifications_read_v1: number }>(
        'SELECT public.mark_all_notifications_read_v1($1::jsonb)',
        [JSON.stringify(req.assertion)]
      );
      res.status(200).json({ success: true, updated: Number(result.rows[0]?.mark_all_notifications_read_v1 ?? 0) });
    } catch (err) {
      next(mapGatewayError(err, 'notifications'));
    }
  };
}

/** DELETE /api/v1/notifications/:id */
export function deleteNotificationHandler(dbPool?: Pool) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const pool = requireContext(dbPool, req);
      await pool.query('SELECT public.delete_notification_v1($1::jsonb, $2::uuid)', [JSON.stringify(req.assertion), requireId(req)]);
      res.status(200).json({ success: true });
    } catch (err) {
      next(mapGatewayError(err, 'notification'));
    }
  };
}

/**
 * GET /api/v1/notifications/stream — server-sent events.
 * The signed BFF assertion has already been verified by the middleware (actor and scope), so the
 * stream carries events only for that actor. Events contain just the notification id.
 */
export function notificationStreamHandler(hub: RealtimeHub) {
  return (req: Request, res: Response, next: NextFunction): void => {
    try {
      const actorId = req.actor?.actorId;
      if (!actorId) {
        throw new AppError({ statusCode: 401, code: 'BFF_ASSERTION_MISSING', title: 'Missing Request Assertion', detail: 'Verified request assertion is required.' });
      }
      // No database gateway checks the scope for a stream, so the route enforces it itself.
      if (req.actor?.operationScope !== 'OP_VIEW_NOTIFICATIONS') {
        throw new AppError({ statusCode: 403, code: 'BFF_SCOPE_AUTHORIZATION_DENIED', title: 'Scope Authorization Denied', detail: 'Assertion operation scope is not authorized for this route.' });
      }

      req.socket.setTimeout(0);
      req.socket.setNoDelay(true);
      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();
      res.write('retry: 5000\n\n');
      res.write(`event: ready\ndata: {}\n\n`);

      const remove = hub.addStream(actorId, res);
      const cleanup = (): void => remove();
      req.on('close', cleanup);
      res.on('close', cleanup);
    } catch (err) {
      next(err);
    }
  };
}

export { LIVE_EVENT_NOTIFICATION };
