import type { Pool } from 'pg';
import type { IQuarantineStorageAdapter } from '@ipr/shared';
import type { AntivirusEngine } from './antivirus/antivirus-engine.js';

export { EICAR_SIGNATURE } from './antivirus/test-signature-engine.js';

export interface ScanResult {
  scanStatus: 'CLEAN' | 'INFECTED' | 'SCAN_FAILED';
  scanDetails: string;
}

export class AntivirusScannerService {
  constructor(
    private readonly scannerPool: Pool | undefined,
    private readonly quarantineStorage: IQuarantineStorageAdapter | undefined,
    private readonly engine: AntivirusEngine
  ) { }

  public get engineName(): string {
    return this.engine.name;
  }

  public ping(): Promise<void> {
    return this.engine.ping();
  }

  /** Inspect bytes that are not an attachment (for example the agent's signature image). Throws ScannerUnavailableError if the engine is down. */
  public scanBytes(content: Buffer): Promise<{ status: 'CLEAN' | 'INFECTED' | 'SCAN_FAILED'; details: string }> {
    return this.engine.scan(content);
  }

  /**
   * Scans an attachment file stored in quarantine and records the result
   * through the institutional database gateway `record_antivirus_scan_result_v5`.
   * Enforces single-use token consumption and promotes verified clean files.
   *
   * If the engine cannot be reached it throws ScannerUnavailableError BEFORE anything is recorded:
   * the attachment stays PENDING_SCAN with its scan token unconsumed, so the upload can be retried.
   */
  public async scanAndRecord(params: {
    tokenId: string;
    attachmentId: string;
    sha256Hash: string;
    storagePath: string;
    fileContent: Buffer;
  }): Promise<ScanResult> {
    const { tokenId, attachmentId, sha256Hash, storagePath, fileContent } = params;

    // 1. Inspect the bytes (throws ScannerUnavailableError when the engine is down).
    const verdict = await this.engine.scan(fileContent);
    const scanStatus = verdict.status;
    const scanDetails = verdict.details;

    // 2. Invoke SECURITY DEFINER routine using scanner role privileges
    if (this.scannerPool) {
      await this.scannerPool.query(
        'SELECT public.record_antivirus_scan_result_v5($1::uuid, $2::uuid, $3::varchar, $4::text, $5::varchar, $6::text)',
        [tokenId, attachmentId, sha256Hash, storagePath, scanStatus, scanDetails]
      );
    }

    // 3. Synchronize quarantine storage adapter state
    if (this.quarantineStorage) {
      if (scanStatus === 'CLEAN') {
        const updatedMeta = await this.quarantineStorage.updateScanStatus(attachmentId, 'SCAN_CLEAN', sha256Hash);
        const promotion = await this.quarantineStorage.promoteObject(attachmentId, updatedMeta.version, sha256Hash);
        if (!promotion.success) {
          throw new Error(`Promotion of clean file failed: ${promotion.reason ?? 'unknown reason'}`);
        }
      } else if (scanStatus === 'INFECTED') {
        await this.quarantineStorage.updateScanStatus(attachmentId, 'SCAN_INFECTED', sha256Hash);
      }
    }

    return { scanStatus, scanDetails };
  }
}
