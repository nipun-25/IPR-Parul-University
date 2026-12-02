import type { BackendEnv } from '../../config/env.config.js';
import type { AntivirusEngine } from './antivirus-engine.js';
import { ClamAvEngine } from './clamav-engine.js';
import { TestSignatureEngine } from './test-signature-engine.js';

export * from './antivirus-engine.js';
export { ClamAvEngine } from './clamav-engine.js';
export { TestSignatureEngine, EICAR_SIGNATURE } from './test-signature-engine.js';

/** Chooses the scanning engine from configuration. The test engine is never allowed in production. */
export function createAntivirusEngine(env: BackendEnv): AntivirusEngine {
  const engine = env.ANTIVIRUS_ENGINE ?? 'clamav';
  if (engine === 'test-signature') {
    if (env.NODE_ENV === 'production') {
      throw new Error('ANTIVIRUS_ENGINE=test-signature is not a real antivirus and is not allowed in production.');
    }
    return new TestSignatureEngine();
  }
  return new ClamAvEngine({
    host: env.CLAMAV_HOST ?? '127.0.0.1',
    port: env.CLAMAV_PORT ?? 3310,
    timeoutMs: env.CLAMAV_TIMEOUT_MS ?? 60_000
  });
}
