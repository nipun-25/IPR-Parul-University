import { Request, Response, NextFunction } from 'express';
import type { Pool } from 'pg';
import {
  AdminProvisionUserSchema,
  AdminUpdateUserSchema,
  type AdminUserListItemDto
} from '@ipr/shared';
import { AppError } from '../middleware/error-handler.middleware.js';
import { AuthService } from '../services/auth.service.js';
import {
  isDatabaseUnavailable,
  isPasswordChangeRequired,
  createPasswordChangeRequiredError
} from '../utils/db-error.util.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mapAdminDbError(err: unknown, next: NextFunction): void {
  const errRecord = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : {};
  const errMsg = typeof errRecord.message === 'string' ? errRecord.message : '';

  if (isPasswordChangeRequired(err)) {
    return next(createPasswordChangeRequiredError());
  }

  if (errMsg.includes('EMAIL_ALREADY_EXISTS') || errRecord.code === '23505') {
    return next(
      new AppError({
        statusCode: 409,
        code: 'EMAIL_ALREADY_EXISTS',
        title: 'Account Conflict',
        detail: 'An account with this email address already exists.'
      })
    );
  }

  if (errMsg.includes('NOT_FOUND')) {
    return next(
      new AppError({
        statusCode: 404,
        code: 'RESOURCE_NOT_FOUND',
        title: 'User Not Found',
        detail: 'The requested user account was not found.'
      })
    );
  }

  if (
    errMsg.includes('INVALID_') ||
    errMsg.includes('VALIDATION_FAILED')
  ) {
    return next(
      new AppError({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        title: 'Validation Failed',
        detail: errMsg.replace(/^[^:]*:\s*/, '') || 'Invalid user management request.'
      })
    );
  }

  if (
    errMsg.includes('FORBIDDEN') ||
    errRecord.code === '42501' ||
    errMsg.includes('insufficient_privilege')
  ) {
    return next(
      new AppError({
        statusCode: 403,
        code: 'ADMIN_FORBIDDEN',
        title: 'Forbidden Administrative Action',
        detail: errMsg.replace(/^[^:]*:\s*/, '') || 'Only active Administrators may manage portal users.'
      })
    );
  }

  if (isDatabaseUnavailable(err)) {
    return next(
      new AppError({
        statusCode: 503,
        code: 'DATABASE_UNAVAILABLE',
        title: 'Database Unavailable',
        detail: 'Database connection failed or service is temporarily unavailable.'
      })
    );
  }

  next(err);
}

export function listPortalUsersHandler(dbPool?: Pool) {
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
          detail: 'Verified request assertion is required to list users.'
        });
      }

      const search = typeof req.query.search === 'string' ? req.query.search : null;
      const role = typeof req.query.role === 'string' ? req.query.role : null;
      const status = typeof req.query.status === 'string' ? req.query.status : null;
      const rawClassification =
        typeof req.query.legalClassification === 'string' && req.query.legalClassification.trim() !== ''
          ? req.query.legalClassification.trim().toUpperCase()
          : null;
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : 50;
      const offset = req.query.offset !== undefined ? Number(req.query.offset) : 0;

      if (rawClassification !== null && rawClassification !== 'INTERNAL' && rawClassification !== 'EXTERNAL') {
        throw new AppError({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          title: 'Validation Failed',
          detail: 'legalClassification filter must be INTERNAL or EXTERNAL.'
        });
      }

      if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) {
        throw new AppError({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          title: 'Validation Failed',
          detail: 'limit (1..100) and offset (>=0) must be integers.'
        });
      }

      const result = await dbPool.query<AdminUserListItemDto & { totalCount: string }>(
        `SELECT
          out_id AS id,
          out_email AS email,
          out_full_name AS "fullName",
          out_roles AS roles,
          out_legal_classification AS "legalClassification",
          out_status AS status,
          out_must_change_password AS "mustChangePassword",
          out_created_at AS "createdAt",
          out_updated_at AS "updatedAt",
          out_total_count AS "totalCount"
        FROM auth_internal.list_portal_users_v1($1::jsonb, $2::text, $3::varchar, $4::varchar, $5::integer, $6::integer, $7::varchar)`,
        [JSON.stringify(req.assertion), search, role, status, limit, offset, rawClassification]
      );

      const totalCount = result.rows.length > 0 ? Number(result.rows[0].totalCount) : 0;
      const users: AdminUserListItemDto[] = result.rows.map(({ totalCount: _tc, ...user }) => user);

      res.status(200).json({
        success: true,
        users,
        pagination: {
          limit,
          offset,
          totalCount
        }
      });
    } catch (err: unknown) {
      mapAdminDbError(err, next);
    }
  };
}

export function adminProvisionUserHandler(dbPool?: Pool, authService: AuthService = new AuthService()) {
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
          detail: 'Verified request assertion is required to provision users.'
        });
      }

      const parsed = AdminProvisionUserSchema.safeParse(req.body);
      if (!parsed.success) {
        throw parsed.error;
      }

      const { email, fullName, temporaryPassword, roles, legalClassification } = parsed.data;
      const passwordHash = await authService.hashPassword(temporaryPassword);

      const result = await dbPool.query<{ user_id: string }>(
        `SELECT auth_internal.admin_provision_user_v1(
          $1::jsonb,
          $2::varchar,
          $3::varchar,
          $4::text,
          $5::text[],
          $6::varchar
        ) AS user_id`,
        [
          JSON.stringify(req.assertion),
          email,
          fullName,
          passwordHash,
          roles,
          legalClassification ?? null
        ]
      );

      const userId = result.rows[0]?.user_id;
      if (!userId) {
        throw new Error('Database gateway did not return provisioned user ID');
      }

      res.status(201).json({
        success: true,
        userId,
        mustChangePassword: true,
        message: 'User account provisioned successfully. Temporary password change is required on first login.'
      });
    } catch (err: unknown) {
      mapAdminDbError(err, next);
    }
  };
}

export function adminUpdateUserHandler(dbPool?: Pool) {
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
          detail: 'Verified request assertion is required to update users.'
        });
      }

      const targetUserId = req.params.id;
      if (!targetUserId || !UUID_REGEX.test(targetUserId)) {
        throw new AppError({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          title: 'Validation Failed',
          detail: 'User identifier must be a valid UUID.'
        });
      }

      const parsed = AdminUpdateUserSchema.safeParse(req.body);
      if (!parsed.success) {
        throw parsed.error;
      }

      const { roles, legalClassification, status } = parsed.data;

      const result = await dbPool.query<{
        id: string;
        email: string;
        fullName: string;
        roles: string[];
        legalClassification: string | null;
        status: string;
        updatedAt: string;
      }>(
        `SELECT
          out_id AS id,
          out_email AS email,
          out_full_name AS "fullName",
          out_roles AS roles,
          out_legal_classification AS "legalClassification",
          out_status AS status,
          out_updated_at AS "updatedAt"
        FROM auth_internal.admin_update_user_v1(
          $1::jsonb,
          $2::uuid,
          $3::text[],
          $4::varchar,
          $5::varchar
        )`,
        [
          JSON.stringify(req.assertion),
          targetUserId,
          roles ?? null,
          legalClassification ?? null,
          status ?? null
        ]
      );

      res.status(200).json({
        success: true,
        user: result.rows[0],
        message: 'User account updated successfully.'
      });
    } catch (err: unknown) {
      mapAdminDbError(err, next);
    }
  };
}
