import net from 'node:net';
import { ScannerUnavailableError, type AntivirusEngine, type EngineScanResult } from './antivirus-engine.js';

export interface ClamAvEngineOptions {
  readonly host: string;
  readonly port: number;
  /** Overall time allowed for one scan or ping. */
  readonly timeoutMs: number;
  /** Bytes per INSTREAM chunk (clamd accepts up to its StreamMaxLength). */
  readonly chunkSize?: number;
}

/**
 * Real malware scanning through a ClamAV daemon (clamd) over TCP, using the INSTREAM command.
 * Protocol: "zINSTREAM\0", then repeated [4-byte big-endian length][bytes], then a zero length;
 * clamd answers "stream: OK", "stream: <Signature> FOUND" or "<reason> ERROR", NUL-terminated.
 *
 * Operator note: clamd's StreamMaxLength must be larger than the upload limit (25 MB). Set it to 30M.
 */
export class ClamAvEngine implements AntivirusEngine {
  public readonly name: string;
  public readonly isRealScanner = true;
  private readonly chunkSize: number;

  constructor(private readonly options: ClamAvEngineOptions) {
    this.name = `ClamAV (${options.host}:${options.port})`;
    this.chunkSize = options.chunkSize ?? 64 * 1024;
  }

  /** Sends a command (and optional streamed payload) and resolves with clamd's NUL-terminated reply. */
  private exchange(command: string, payload?: Buffer): Promise<string> {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: this.options.host, port: this.options.port });
      const chunks: Buffer[] = [];
      let settled = false;

      const finish = (err: Error | null, reply?: string): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        if (err) reject(err);
        else resolve(reply ?? '');
      };

      const timer = setTimeout(
        () => finish(new ScannerUnavailableError(`ClamAV did not answer within ${this.options.timeoutMs} ms`)),
        this.options.timeoutMs
      );

      const settleFromBuffer = (): boolean => {
        if (chunks.length === 0) return false;
        finish(null, Buffer.concat(chunks).toString('utf8').replace(/\0+$/, '').trim());
        return true;
      };

      socket.on('data', (d) => {
        chunks.push(d);
        if (d.includes(0)) settleFromBuffer();
      });
      socket.on('end', () => {
        if (!settleFromBuffer()) finish(new ScannerUnavailableError('ClamAV closed the connection without answering'));
      });
      socket.on('close', () => {
        if (!settleFromBuffer()) finish(new ScannerUnavailableError('ClamAV connection closed unexpectedly'));
      });
      socket.on('error', (err) => {
        // clamd may reset the connection after replying with an error (for example when the size limit is exceeded).
        if (!settleFromBuffer()) finish(new ScannerUnavailableError(`ClamAV is not reachable: ${err.message}`));
      });

      socket.on('connect', () => {
        socket.write(Buffer.from(`z${command}\0`));
        if (payload) {
          for (let offset = 0; offset < payload.length; offset += this.chunkSize) {
            const part = payload.subarray(offset, offset + this.chunkSize);
            const header = Buffer.alloc(4);
            header.writeUInt32BE(part.length, 0);
            socket.write(header);
            socket.write(part);
          }
          socket.write(Buffer.alloc(4)); // zero-length chunk terminates the stream
        }
      });
    });
  }

  public async ping(): Promise<void> {
    const reply = await this.exchange('PING');
    if (reply !== 'PONG') throw new ScannerUnavailableError(`Unexpected ClamAV PING reply: ${reply}`);
  }

  public async scan(content: Buffer): Promise<EngineScanResult> {
    const reply = await this.exchange('INSTREAM', content);
    return ClamAvEngine.parseReply(reply);
  }

  public static parseReply(reply: string): EngineScanResult {
    const text = reply.replace(/^stream:\s*/i, '').trim();
    if (/\bOK$/.test(text)) return { status: 'CLEAN', details: 'ClamAV: no threats detected' };
    const found = /^(.*)\sFOUND$/.exec(text);
    if (found) return { status: 'INFECTED', details: `ClamAV: ${found[1].trim()} detected` };
    return { status: 'SCAN_FAILED', details: `ClamAV could not scan the file: ${text || 'empty reply'}` };
  }
}
