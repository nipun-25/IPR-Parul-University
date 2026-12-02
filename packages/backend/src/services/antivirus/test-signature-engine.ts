import type { AntivirusEngine, EngineScanResult } from './antivirus-engine.js';

export const EICAR_SIGNATURE = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

/**
 * NOT A REAL ANTIVIRUS. It only recognises two known test strings and calls everything else clean.
 * It exists so automated tests and developers without ClamAV can exercise the upload pipeline.
 * The configuration refuses to use it when NODE_ENV=production.
 */
export class TestSignatureEngine implements AntivirusEngine {
  public readonly name = 'test-signature (NOT a real antivirus; development and tests only)';
  public readonly isRealScanner = false;

  public async ping(): Promise<void> {
    return;
  }

  public async scan(content: Buffer): Promise<EngineScanResult> {
    if (content.includes(Buffer.from(EICAR_SIGNATURE)) || content.includes(Buffer.from('MALWARE_TEST_SIGNATURE'))) {
      return { status: 'INFECTED', details: 'Malware signature detected: EICAR.TestFile' };
    }
    return { status: 'CLEAN', details: 'Test engine: no test signature found (this is not a real scan)' };
  }
}
