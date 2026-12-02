import net from 'node:net';
import { describe, it, expect, afterEach } from 'vitest';
import { ClamAvEngine } from '../src/services/antivirus/clamav-engine.js';
import { ScannerUnavailableError } from '../src/services/antivirus/antivirus-engine.js';
import { createAntivirusEngine } from '../src/services/antivirus/index.js';
import { TestSignatureEngine, EICAR_SIGNATURE } from '../src/services/antivirus/test-signature-engine.js';
import { testEnv } from './helpers/bff.js';

/** A small clamd stand-in that speaks the INSTREAM protocol and records what it received. */
function startFakeClamd(reply: (received: Buffer) => string | null) {
  const received: Buffer[] = [];
  const commands: string[] = [];
  const server = net.createServer((socket) => {
    let buffer = Buffer.alloc(0);
    let command: string | null = null;
    let offset = 0;
    const body: Buffer[] = [];
    socket.on('data', (d) => {
      buffer = Buffer.concat([buffer, d]);
      if (command === null) {
        const end = buffer.indexOf(0);
        if (end < 0) return;
        command = buffer.subarray(0, end).toString();
        commands.push(command);
        offset = end + 1;
        if (command === 'zPING') {
          socket.end('PONG\0');
          return;
        }
      }
      while (command === 'zINSTREAM' && buffer.length - offset >= 4) {
        const len = buffer.readUInt32BE(offset);
        if (len === 0) {
          const full = Buffer.concat(body);
          received.push(full);
          const out = reply(full);
          if (out === null) return; // simulate a hung scanner
          socket.end(`${out}\0`);
          return;
        }
        if (buffer.length - offset - 4 < len) return;
        body.push(buffer.subarray(offset + 4, offset + 4 + len));
        offset += 4 + len;
      }
    });
  });
  return new Promise<{ port: number; received: Buffer[]; commands: string[]; close: () => Promise<void> }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as net.AddressInfo).port;
      resolve({ port, received, commands, close: () => new Promise((r) => { server.close(() => r()); (server as net.Server & { closeAllConnections?: () => void }).closeAllConnections?.(); }) });
    });
  });
}

describe('ClamAvEngine (clamd INSTREAM client)', () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => { while (closers.length) await closers.pop()!(); });

  it('reports CLEAN for "stream: OK" and sends the file in length-prefixed chunks', async () => {
    const fake = await startFakeClamd(() => 'stream: OK');
    closers.push(fake.close);
    const engine = new ClamAvEngine({ host: '127.0.0.1', port: fake.port, timeoutMs: 5000, chunkSize: 1024 });
    const file = Buffer.alloc(10_000, 7); // forces several chunks
    const verdict = await engine.scan(file);
    expect(verdict.status).toBe('CLEAN');
    expect(fake.commands).toEqual(['zINSTREAM']);
    expect(fake.received[0].equals(file)).toBe(true);
  });

  it('reports INFECTED with the signature name', async () => {
    const fake = await startFakeClamd((b) => (b.includes(Buffer.from('EICAR')) ? 'stream: Win.Test.EICAR_HDB-1 FOUND' : 'stream: OK'));
    closers.push(fake.close);
    const engine = new ClamAvEngine({ host: '127.0.0.1', port: fake.port, timeoutMs: 5000 });
    const verdict = await engine.scan(Buffer.from(`%PDF ${EICAR_SIGNATURE}`));
    expect(verdict).toEqual({ status: 'INFECTED', details: 'ClamAV: Win.Test.EICAR_HDB-1 detected' });
  });

  it('reports SCAN_FAILED (not clean) when clamd answers with an error', async () => {
    const fake = await startFakeClamd(() => 'INSTREAM size limit exceeded. ERROR');
    closers.push(fake.close);
    const engine = new ClamAvEngine({ host: '127.0.0.1', port: fake.port, timeoutMs: 5000 });
    const verdict = await engine.scan(Buffer.from('x'));
    expect(verdict.status).toBe('SCAN_FAILED');
    expect(verdict.details).toContain('size limit exceeded');
  });

  it('answers PING with PONG', async () => {
    const fake = await startFakeClamd(() => 'stream: OK');
    closers.push(fake.close);
    await expect(new ClamAvEngine({ host: '127.0.0.1', port: fake.port, timeoutMs: 3000 }).ping()).resolves.toBeUndefined();
  });

  it('throws ScannerUnavailableError when nothing is listening, so the file is never called clean', async () => {
    const closed = net.createServer();
    await new Promise<void>((r) => closed.listen(0, '127.0.0.1', () => r()));
    const port = (closed.address() as net.AddressInfo).port;
    await new Promise<void>((r) => closed.close(() => r()));
    const engine = new ClamAvEngine({ host: '127.0.0.1', port, timeoutMs: 2000 });
    await expect(engine.scan(Buffer.from('x'))).rejects.toBeInstanceOf(ScannerUnavailableError);
    await expect(engine.ping()).rejects.toBeInstanceOf(ScannerUnavailableError);
  });

  it('throws ScannerUnavailableError when clamd stops answering', async () => {
    const fake = await startFakeClamd(() => null);
    closers.push(fake.close);
    const engine = new ClamAvEngine({ host: '127.0.0.1', port: fake.port, timeoutMs: 1000 });
    await expect(engine.scan(Buffer.from('x'))).rejects.toBeInstanceOf(ScannerUnavailableError);
  });

  it('parses every reply form', () => {
    expect(ClamAvEngine.parseReply('stream: OK').status).toBe('CLEAN');
    expect(ClamAvEngine.parseReply('stream: Eicar-Signature FOUND').details).toContain('Eicar-Signature');
    expect(ClamAvEngine.parseReply('Some failure ERROR').status).toBe('SCAN_FAILED');
    expect(ClamAvEngine.parseReply('').status).toBe('SCAN_FAILED');
  });
});

describe('antivirus engine selection', () => {
  it('defaults to ClamAV and reads host/port from configuration', () => {
    const engine = createAntivirusEngine(testEnv({ CLAMAV_HOST: 'av.internal', CLAMAV_PORT: 3311 }));
    expect(engine.isRealScanner).toBe(true);
    expect(engine.name).toContain('av.internal:3311');
  });

  it('allows the test engine outside production, clearly labelled as not real', () => {
    const engine = createAntivirusEngine(testEnv({ ANTIVIRUS_ENGINE: 'test-signature' }));
    expect(engine.isRealScanner).toBe(false);
    expect(engine.name).toContain('NOT a real antivirus');
  });

  it('refuses the test engine in production', () => {
    expect(() => createAntivirusEngine(testEnv({ NODE_ENV: 'production', ANTIVIRUS_ENGINE: 'test-signature' }))).toThrow('not allowed in production');
  });

  it('the test engine only recognises its two test strings', async () => {
    const engine = new TestSignatureEngine();
    expect((await engine.scan(Buffer.from('hello'))).status).toBe('CLEAN');
    expect((await engine.scan(Buffer.from(EICAR_SIGNATURE))).status).toBe('INFECTED');
  });
});
