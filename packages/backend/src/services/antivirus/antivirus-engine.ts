export type EngineScanStatus = 'CLEAN' | 'INFECTED' | 'SCAN_FAILED';

export interface EngineScanResult {
  readonly status: EngineScanStatus;
  readonly details: string;
}

/** Raised when the scanner cannot be reached. The file must NOT be treated as clean or failed; upload is retried. */
export class ScannerUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScannerUnavailableError';
  }
}

export interface AntivirusEngine {
  /** Human-readable engine name, logged at startup. */
  readonly name: string;
  /** True only for engines that really inspect file content with a malware database. */
  readonly isRealScanner: boolean;
  scan(content: Buffer): Promise<EngineScanResult>;
  /** Throws ScannerUnavailableError when the engine cannot be reached. */
  ping(): Promise<void>;
}
