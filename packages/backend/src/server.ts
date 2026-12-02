
import 'dotenv/config';
import type { Pool } from 'pg';
import { createApp } from './app.js';
import path from 'node:path';
import { getEnv, resolveAppBaseUrl } from './config/env.config.js';
import { logger } from './config/logger.config.js';
import {
  createDatabasePool,
  createScannerDatabasePool,
  createWorkerDatabasePool,
  createListenerClientConfig
} from './db/pool.js';
import { createAntivirusEngine } from './services/antivirus/index.js';
import { FileSystemQuarantineStorage } from './services/storage/filesystem-quarantine-storage.js';
import { RealtimeHub } from './services/realtime.service.js';
import { OutboxWorker } from './services/outbox-worker.js';
import { EmailService } from './services/email.service.js';

async function startServer(): Promise<void> {
  let appPool: Pool | undefined;
  let scannerPool: Pool | undefined;
  let workerPool: Pool | undefined;
  let outboxWorker: OutboxWorker | undefined;
  let realtimeHub: RealtimeHub | undefined;
  let isShuttingDown = false;

  try {
    const env = getEnv();

    // 1. Initialize and verify application PostgreSQL connection (ipr_app)
    appPool = createDatabasePool(env);
    await appPool.query('SELECT 1');
    logger.info('PostgreSQL application pool established successfully');

    // 2. Initialize and verify scanner PostgreSQL connection (ipr_scanner)
    if (!env.SCANNER_DB_PASSWORD || env.SCANNER_DB_PASSWORD.trim().length === 0) {
      throw new Error('FATAL: SCANNER_DB_PASSWORD is required to start backend server with antivirus scanner.');
    }
    scannerPool = createScannerDatabasePool(env);
    await scannerPool.query('SELECT 1');
    logger.info('PostgreSQL scanner pool established successfully');

    // 3. Durable private file storage
    const storageRoot = env.STORAGE_ROOT ?? path.resolve(process.cwd(), 'storage');
    const quarantineStorage = new FileSystemQuarantineStorage(storageRoot);
    logger.info({ storageRoot: quarantineStorage.rootDirectory }, 'Private file storage ready');

    // 4. Antivirus engine (uploads are refused while the scanner is unreachable)
    const antivirusEngine = createAntivirusEngine(env);
    if (!antivirusEngine.isRealScanner) {
      logger.warn({ engine: antivirusEngine.name }, 'WARNING: the configured antivirus engine is NOT a real scanner. Use ClamAV for anything beyond development.');
    }
    try {
      await antivirusEngine.ping();
      logger.info({ engine: antivirusEngine.name }, 'Antivirus engine reachable');
    } catch (err) {
      logger.warn(
        { engine: antivirusEngine.name, err: err instanceof Error ? err.message : String(err) },
        'Antivirus engine is not reachable: file uploads will be refused until it is running'
      );
    }

    // 5. Live updates (server-sent events fed by PostgreSQL LISTEN/NOTIFY)
    realtimeHub = new RealtimeHub();
    await realtimeHub.start(createListenerClientConfig(env));

    const app = createApp(env, {
      dbPool: appPool,
      scannerPool: scannerPool,
      quarantineStorage,
      antivirusEngine,
      realtimeHub
    });

    // 6. Outbox worker: sends the emails queued by the database (dedicated ipr_worker role)
    if (env.WORKER_DB_PASSWORD && env.WORKER_DB_PASSWORD.trim().length > 0) {
      try {
        workerPool = createWorkerDatabasePool(env);
        await workerPool.query('SELECT 1');
        outboxWorker = new OutboxWorker({
          pool: workerPool,
          emailService: new EmailService(env),
          baseUrl: resolveAppBaseUrl(env),
          pollIntervalMs: env.OUTBOX_POLL_INTERVAL_MS
        });
        outboxWorker.start();
      } catch (err) {
        logger.error(
          { err: err instanceof Error ? err.message : String(err) },
          'Outbox worker could not start (check that the ipr_worker role has the password in WORKER_DB_PASSWORD). Emails stay queued.'
        );
        await workerPool?.end().catch(() => undefined);
        workerPool = undefined;
      }
    } else {
      logger.warn('WORKER_DB_PASSWORD is not set: notification emails are queued in the database but not sent.');
    }

    const server = app.listen(env.PORT, () => {
      logger.info(
        { port: env.PORT, env: env.NODE_ENV },
        'Parul University IPR Portal API started'
      );
    });

    const shutdown = (signal: string): void => {
      if (isShuttingDown) {
        return;
      }
      isShuttingDown = true;
      logger.info({ signal }, 'Graceful shutdown initiated');
      // Open live-update streams would otherwise keep the HTTP server from closing.
      void realtimeHub?.stop();

      server.close(async () => {
        try {
          await outboxWorker?.stop();
          await realtimeHub?.stop();
          await Promise.allSettled([
            appPool?.end(),
            scannerPool?.end(),
            workerPool?.end()
          ]);
          logger.info('PostgreSQL application and scanner pools closed');
        } catch (err) {
          logger.error({ err }, 'Error closing PostgreSQL pools during shutdown');
        }
        logger.info('HTTP server and PostgreSQL pools closed');
        process.exit(0);
      });

      setTimeout(() => {
        logger.error('Forced shutdown timeout expired');
        process.exit(1);
      }, 10000).unref();
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  } catch (error) {
    // Gracefully terminate any partially created pools on startup failure
    await outboxWorker?.stop().catch(() => undefined);
    await realtimeHub?.stop().catch(() => undefined);
    await Promise.allSettled([
      appPool?.end().catch(() => undefined),
      scannerPool?.end().catch(() => undefined),
      workerPool?.end().catch(() => undefined)
    ]);
    const errMsg = error instanceof Error ? error.message : String(error);
    logger.fatal({ err: errMsg }, 'Failed to start backend server');
    process.exit(1);
  }
}

if (
  process.argv[1]?.endsWith('server.ts') ||
  process.argv[1]?.endsWith('server.js')
) {
  void startServer();
}
