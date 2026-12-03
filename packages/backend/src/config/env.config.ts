import { z } from 'zod';
import fs from 'node:fs';

/** Development-only fallback; production start-up rejects it. */
const DB_PASSWORD_PLACEHOLDER = 'placeholder_secret';

export const BackendEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().url().default('http://localhost:3000'),

  // Logging
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  // Inter-Service BFF Security
  BFF_SHARED_SECRET: z.string().min(64, 'BFF_SHARED_SECRET must be at least 64 characters long'),

  // CSRF Secret for pre-authentication synchronizer tokens
  CSRF_SECRET: z.string().min(32, 'CSRF_SECRET must be at least 32 characters long').optional(),

  // Proxy Trust Configuration
  // undefined / 'false' (default): direct connection (local dev). Express ignores X-Forwarded-* headers.
  // Can be set to an IP, CIDR subnet, preconfigured subnet ('loopback', 'linklocal', 'uniquelocal'),
  // or a comma-separated list of trusted proxy IPs/subnets (e.g. '127.0.0.1, 10.0.0.0/8').
  // Blind 'true' is rejected in production to prevent IP spoofing vulnerabilities.
  TRUST_PROXY: z.string().optional(),

  // PostgreSQL Connection & TLS configuration
  DB_HOST: z.string().default('localhost'),
  DB_PORT: z.coerce.number().int().positive().default(5432),
  DB_NAME: z.string().default('ipr_db'),
  DB_USER: z.string().default('ipr_app'),
  DB_PASSWORD: z.string().default(DB_PASSWORD_PLACEHOLDER),
  DB_SSL: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  DB_SSL_CA_PATH: z.string().optional(),

  // Dedicated Antivirus Scanner Role Configuration
  SCANNER_DB_USER: z.string().default('ipr_scanner'),
  SCANNER_DB_PASSWORD: z.string().optional(),

  // Durable private file storage (folder on the server; may be a mounted University share).
  // Required in production; in development it defaults to ./storage next to the backend.
  STORAGE_ROOT: z.string().min(1).optional(),

  // Antivirus. 'clamav' talks to a clamd daemon; 'test-signature' is NOT a real scanner (development and tests only).
  ANTIVIRUS_ENGINE: z.enum(['clamav', 'test-signature']).optional(),
  CLAMAV_HOST: z.string().min(1).optional(),
  CLAMAV_PORT: z.coerce.number().int().positive().optional(),
  CLAMAV_TIMEOUT_MS: z.coerce.number().int().min(1000).optional(),

  // Outbox worker (sends queued emails). Uses the dedicated ipr_worker database role.
  WORKER_DB_USER: z.string().optional(),
  WORKER_DB_PASSWORD: z.string().optional(),
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(500).optional(),

  // Public address of the portal, used for links inside emails. Defaults to the first CORS_ORIGIN.
  APP_BASE_URL: z.string().url().optional(),

  // Email / SMTP Configuration
  SMTP_HOST: z.string().default('smtp.gmail.com'),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().email('SMTP_USER must be a valid email address'),
  SMTP_PASSWORD: z.string().min(1, 'SMTP_PASSWORD is required'),
}).superRefine((data, ctx) => {
  // Credential separation: Scanner password must never reuse DB_PASSWORD
  if (data.SCANNER_DB_PASSWORD && data.SCANNER_DB_PASSWORD.trim().length > 0) {
    if (data.SCANNER_DB_PASSWORD.trim() === data.DB_PASSWORD.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'SCANNER_DB_PASSWORD must not reuse DB_PASSWORD (role and credential separation required).',
        path: ['SCANNER_DB_PASSWORD']
      });
    }
  }

  if (data.WORKER_DB_PASSWORD && data.WORKER_DB_PASSWORD.trim().length > 0) {
    if (data.WORKER_DB_PASSWORD.trim() === data.DB_PASSWORD.trim() ||
        (data.SCANNER_DB_PASSWORD && data.WORKER_DB_PASSWORD.trim() === data.SCANNER_DB_PASSWORD.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'WORKER_DB_PASSWORD must be different from DB_PASSWORD and SCANNER_DB_PASSWORD (role and credential separation required).',
        path: ['WORKER_DB_PASSWORD']
      });
    }
  }

  if (data.NODE_ENV === 'production') {
    if (data.ANTIVIRUS_ENGINE === 'test-signature') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'ANTIVIRUS_ENGINE=test-signature is not a real antivirus and is not allowed in production.',
        path: ['ANTIVIRUS_ENGINE']
      });
    }
    if (data.DB_PASSWORD.trim() === '' || data.DB_PASSWORD === DB_PASSWORD_PLACEHOLDER) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'In production, DB_PASSWORD must be set to the real password of the application database role.',
        path: ['DB_PASSWORD']
      });
    }
    if (!data.STORAGE_ROOT || data.STORAGE_ROOT.trim() === '') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'In production, STORAGE_ROOT must point to the private file storage folder.',
        path: ['STORAGE_ROOT']
      });
    }
    if (!data.WORKER_DB_PASSWORD || data.WORKER_DB_PASSWORD.trim().length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'In production, WORKER_DB_PASSWORD must be provided so queued emails are delivered.',
        path: ['WORKER_DB_PASSWORD']
      });
    }
    if (!data.SCANNER_DB_PASSWORD || data.SCANNER_DB_PASSWORD.trim().length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'In production, SCANNER_DB_PASSWORD must be provided for dedicated scanner database operations.',
        path: ['SCANNER_DB_PASSWORD']
      });
    }
    if (!data.CSRF_SECRET || data.CSRF_SECRET.trim().length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'In production, a dedicated CSRF_SECRET must be provided.',
        path: ['CSRF_SECRET']
      });
    } else {
      if (data.CSRF_SECRET.trim().length < 32) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'In production, CSRF_SECRET must be at least 32 characters long.',
          path: ['CSRF_SECRET']
        });
      }
      if (data.CSRF_SECRET.trim() === data.BFF_SHARED_SECRET.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'In production, CSRF_SECRET must not reuse BFF_SHARED_SECRET (secret separation required).',
          path: ['CSRF_SECRET']
        });
      }
    }

    if (data.TRUST_PROXY && data.TRUST_PROXY.trim().toLowerCase() === 'true') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'In production, TRUST_PROXY must not be set to blind "true". Specify explicit trusted proxy IPs, CIDR ranges, or subnets (e.g., "loopback", "10.0.0.0/8").',
        path: ['TRUST_PROXY']
      });
    }
    if (!data.DB_SSL) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'In production, DB_SSL must be enabled (true).',
        path: ['DB_SSL']
      });
    }
    if (!data.DB_SSL_CA_PATH || data.DB_SSL_CA_PATH.trim() === '') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'In production, DB_SSL_CA_PATH must be provided.',
        path: ['DB_SSL_CA_PATH']
      });
    } else if (!fs.existsSync(data.DB_SSL_CA_PATH)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `DB_SSL_CA_PATH file does not exist at: ${data.DB_SSL_CA_PATH}`,
        path: ['DB_SSL_CA_PATH']
      });
    }
  }
});

export type BackendEnv = Omit<z.infer<typeof BackendEnvSchema>, 'SCANNER_DB_USER'> & {
  SCANNER_DB_USER?: string;
};

/** First configured portal origin, without a trailing slash; used for links inside emails. */
export function resolveAppBaseUrl(env: Pick<BackendEnv, 'APP_BASE_URL' | 'CORS_ORIGIN'>): string {
  return (env.APP_BASE_URL ?? env.CORS_ORIGIN.split(',')[0]).trim().replace(/\/+$/, '');
}

export function parseEnv(rawEnv: Record<string, string | undefined> = process.env): BackendEnv {
  const result = BackendEnvSchema.safeParse(rawEnv);
  if (!result.success) {
    const errorDetails = result.error.issues
      .map((i) => `  - [${i.path.join('.') || 'root'}]: ${i.message}`)
      .join('\n');
    throw new Error(`FATAL: Environment validation failed:\n${errorDetails}`);
  }
  return result.data;
}

// Lazy/cached env singleton for runtime
let cachedEnv: BackendEnv | null = null;

export function getEnv(): BackendEnv {
  if (!cachedEnv) {
    cachedEnv = parseEnv(process.env);
  }
  return cachedEnv;
}
