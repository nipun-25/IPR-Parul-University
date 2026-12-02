
import { Pool, type ClientConfig } from 'pg';
import fs from 'node:fs';
import type { BackendEnv } from '../config/env.config.js';
import { logger } from '../config/logger.config.js';

export function createDatabasePool(env: BackendEnv): Pool {
    const pool = new Pool({
        host: env.DB_HOST,
        port: env.DB_PORT,
        database: env.DB_NAME,
        user: env.DB_USER,
        password: env.DB_PASSWORD,
        ssl: env.DB_SSL
            ? {
                ca: fs.readFileSync(env.DB_SSL_CA_PATH!, 'utf8'),
                rejectUnauthorized: true
            }
            : false,
        max: 10,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 5_000
    });

    pool.on('error', (error) => {
        logger.error({ err: error.message, code: (error as { code?: string }).code }, 'Unexpected PostgreSQL application pool error');
    });

    return pool;
}

export function createScannerDatabasePool(env: BackendEnv): Pool {
    if (!env.SCANNER_DB_PASSWORD || env.SCANNER_DB_PASSWORD.trim().length === 0) {
        throw new Error('Cannot create scanner database pool: SCANNER_DB_PASSWORD is not configured.');
    }

    const pool = new Pool({
        host: env.DB_HOST,
        port: env.DB_PORT,
        database: env.DB_NAME,
        user: env.SCANNER_DB_USER || 'ipr_scanner',
        password: env.SCANNER_DB_PASSWORD,
        ssl: env.DB_SSL
            ? {
                ca: fs.readFileSync(env.DB_SSL_CA_PATH!, 'utf8'),
                rejectUnauthorized: true
            }
            : false,
        max: 5,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 5_000
    });

    pool.on('error', (error) => {
        logger.error({ err: error.message, code: (error as { code?: string }).code }, 'Unexpected PostgreSQL scanner pool error');
    });

    return pool;
}

export function createWorkerDatabasePool(env: BackendEnv): Pool {
    if (!env.WORKER_DB_PASSWORD || env.WORKER_DB_PASSWORD.trim().length === 0) {
        throw new Error('Cannot create worker database pool: WORKER_DB_PASSWORD is not configured.');
    }

    const pool = new Pool({
        host: env.DB_HOST,
        port: env.DB_PORT,
        database: env.DB_NAME,
        user: env.WORKER_DB_USER || 'ipr_worker',
        password: env.WORKER_DB_PASSWORD,
        ssl: env.DB_SSL
            ? {
                ca: fs.readFileSync(env.DB_SSL_CA_PATH!, 'utf8'),
                rejectUnauthorized: true
            }
            : false,
        max: 3,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 5_000
    });

    pool.on('error', (error) => {
        logger.error({ err: error.message, code: (error as { code?: string }).code }, 'Unexpected PostgreSQL worker pool error');
    });

    return pool;
}

/** Connection settings for a dedicated LISTEN client (live notifications), same role as the application pool. */
export function createListenerClientConfig(env: BackendEnv): ClientConfig {
    return {
        host: env.DB_HOST,
        port: env.DB_PORT,
        database: env.DB_NAME,
        user: env.DB_USER,
        password: env.DB_PASSWORD,
        ssl: env.DB_SSL
            ? {
                ca: fs.readFileSync(env.DB_SSL_CA_PATH!, 'utf8'),
                rejectUnauthorized: true
            }
            : false,
        keepAlive: true
    };
}
