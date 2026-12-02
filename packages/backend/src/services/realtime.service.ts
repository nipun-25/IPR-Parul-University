import { Client, type ClientConfig } from 'pg';
import type { Response } from 'express';
import { LIVE_EVENT_NOTIFICATION } from '@ipr/shared';
import { logger } from '../config/logger.config.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const REALTIME_CHANNEL = 'ipr_events';
const MAX_STREAMS_PER_USER = 5;
const HEARTBEAT_MS = 25_000;

interface Stream {
  readonly res: Response;
  readonly heartbeat: NodeJS.Timeout;
}

/**
 * Pushes live events to open browser pages over server-sent events.
 *
 * Database triggers call pg_notify('ipr_events', ...) inside the same transaction that creates a
 * notification, so an event is delivered only if the change was committed. The hub keeps one LISTEN
 * connection (re-established automatically) and forwards each event to the recipient's open streams.
 * The payload carries only an id; the page then fetches the notification through the normal
 * authorized API, so no content travels through the channel.
 */
export class RealtimeHub {
  private readonly streams = new Map<string, Set<Stream>>();
  private listener: Client | null = null;
  private config: ClientConfig | null = null;
  private stopped = true;
  private reconnectDelayMs = 1_000;
  private reconnectTimer: NodeJS.Timeout | null = null;

  /** Registers an open SSE response for a user; returns a function that removes it. */
  public addStream(userId: string, res: Response): () => void {
    const set = this.streams.get(userId) ?? new Set<Stream>();
    this.streams.set(userId, set);

    // Limit open pages per user; the oldest stream is closed first.
    while (set.size >= MAX_STREAMS_PER_USER) {
      const oldest = set.values().next().value as Stream | undefined;
      if (!oldest) break;
      this.drop(userId, oldest);
      oldest.res.end();
    }

    const heartbeat = setInterval(() => {
      try { res.write(': keep-alive\n\n'); } catch { /* socket closed; cleanup runs on 'close' */ }
    }, HEARTBEAT_MS);
    heartbeat.unref?.();

    const stream: Stream = { res, heartbeat };
    set.add(stream);
    return () => this.drop(userId, stream);
  }

  private drop(userId: string, stream: Stream): void {
    clearInterval(stream.heartbeat);
    const set = this.streams.get(userId);
    if (!set) return;
    set.delete(stream);
    if (set.size === 0) this.streams.delete(userId);
  }

  public connectionCount(userId?: string): number {
    if (userId) return this.streams.get(userId)?.size ?? 0;
    let total = 0;
    for (const set of this.streams.values()) total += set.size;
    return total;
  }

  /** Sends one event to every open stream of a user. Returns how many streams received it. */
  public publish(userId: string, event: string, data: Record<string, unknown>): number {
    const set = this.streams.get(userId);
    if (!set) return 0;
    let delivered = 0;
    for (const stream of set) {
      try {
        stream.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        delivered += 1;
      } catch {
        this.drop(userId, stream);
      }
    }
    return delivered;
  }

  /** Handles one pg_notify payload. Malformed payloads are ignored. */
  public handleDatabaseEvent(raw: string | undefined): void {
    if (!raw) return;
    let payload: { type?: unknown; recipient?: unknown; id?: unknown };
    try {
      payload = JSON.parse(raw);
    } catch {
      return;
    }
    if (payload.type === 'notification' && typeof payload.recipient === 'string' && typeof payload.id === 'string'
        && UUID_REGEX.test(payload.recipient) && UUID_REGEX.test(payload.id)) {
      this.publish(payload.recipient, LIVE_EVENT_NOTIFICATION, { id: payload.id });
    }
  }

  public async start(config: ClientConfig): Promise<void> {
    this.config = config;
    this.stopped = false;
    await this.connect().catch((err: unknown) => {
      logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'Live updates could not connect to the database; retrying');
      this.scheduleReconnect();
    });
  }

  private async connect(): Promise<void> {
    if (!this.config || this.stopped) return;
    const client = new Client(this.config);
    client.on('notification', (msg) => this.handleDatabaseEvent(msg.payload));
    client.on('error', (err) => {
      logger.warn({ err: err.message }, 'Live-update database connection error');
    });
    client.on('end', () => {
      if (this.listener === client) this.listener = null;
      this.scheduleReconnect();
    });
    await client.connect();
    await client.query(`LISTEN ${REALTIME_CHANNEL}`);
    this.listener = client;
    this.reconnectDelayMs = 1_000;
    logger.info('Live updates listening for database events');
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect().catch((err: unknown) => {
        logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'Live updates reconnect failed');
        this.reconnectDelayMs = Math.min(this.reconnectDelayMs * 2, 30_000);
        this.scheduleReconnect();
      });
    }, this.reconnectDelayMs);
    this.reconnectTimer.unref?.();
  }

  public async stop(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    for (const [userId, set] of this.streams) {
      for (const stream of set) {
        clearInterval(stream.heartbeat);
        try { stream.res.end(); } catch { /* ignore */ }
      }
      this.streams.delete(userId);
    }
    const client = this.listener;
    this.listener = null;
    if (client) await client.end().catch(() => undefined);
  }
}
