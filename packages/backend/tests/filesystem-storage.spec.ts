import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { FileSystemQuarantineStorage } from '../src/services/storage/filesystem-quarantine-storage.js';

const ID = '5f0c2a9e-1b7d-4c34-8e21-aa00bb11cc22';
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

describe('FileSystemQuarantineStorage (durable private storage)', () => {
  let root: string;
  let storage: FileSystemQuarantineStorage;
  const content = Buffer.from('%PDF-1.4 durable content');

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ipr-storage-'));
    storage = new FileSystemQuarantineStorage(root);
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const promote = async () => {
    const meta = await storage.putQuarantineObject(ID, content, 'spec.pdf', 'application/pdf');
    const clean = await storage.updateScanStatus(ID, 'SCAN_CLEAN', meta.sha256Checksum);
    return storage.promoteObject(ID, clean.version, meta.sha256Checksum);
  };

  it('stores a quarantined object with its checksum and survives a restart', async () => {
    const meta = await storage.putQuarantineObject(ID, content, 'spec.pdf', 'application/pdf');
    expect(meta).toMatchObject({ objectId: ID, state: 'QUARANTINED', version: 1, fileSizeBytes: content.length, sha256Checksum: sha(content) });

    const afterRestart = new FileSystemQuarantineStorage(root);
    const found = await afterRestart.getQuarantineObject(ID);
    expect(found?.content.equals(content)).toBe(true);
    expect(found?.metadata.quarantinedAt).toBeInstanceOf(Date);
  });

  it('rejects a second object with the same id', async () => {
    await storage.putQuarantineObject(ID, content, 'a.pdf', 'application/pdf');
    await expect(storage.putQuarantineObject(ID, content, 'a.pdf', 'application/pdf')).rejects.toThrow('already exists');
  });

  it('only accepts UUID object ids, so a path can never be chosen from outside', async () => {
    for (const bad of ['../../etc/passwd', 'a/b', '..\\x', 'not-a-uuid', '']) {
      await expect(storage.putQuarantineObject(bad, content, 'x', 'application/pdf')).rejects.toThrow();
      await expect(storage.getApprovedObject(bad)).rejects.toThrow();
    }
    expect(fs.readdirSync(path.join(root, 'quarantine'))).toEqual([]);
  });

  it('promotes only a scanned-clean object, at the expected version and checksum', async () => {
    const meta = await storage.putQuarantineObject(ID, content, 'spec.pdf', 'application/pdf');
    expect((await storage.promoteObject(ID, 1, meta.sha256Checksum)).success).toBe(false); // not scanned yet
    const clean = await storage.updateScanStatus(ID, 'SCAN_CLEAN', meta.sha256Checksum);
    expect((await storage.promoteObject(ID, clean.version + 5, meta.sha256Checksum)).reason).toContain('Version mismatch');
    expect((await storage.promoteObject(ID, clean.version, 'f'.repeat(64))).reason).toContain('Checksum verification failed');
    expect((await storage.promoteObject(ID, clean.version, meta.sha256Checksum)).success).toBe(true);
  });

  it('never promotes an infected object', async () => {
    const meta = await storage.putQuarantineObject(ID, content, 'bad.pdf', 'application/pdf');
    const infected = await storage.updateScanStatus(ID, 'SCAN_INFECTED', meta.sha256Checksum);
    const result = await storage.promoteObject(ID, infected.version, meta.sha256Checksum);
    expect(result.success).toBe(false);
    expect(await storage.getApprovedObject(ID)).toBeNull();
  });

  it('moves the bytes on promotion: readable from the approved area only, with integrity checks', async () => {
    expect((await promote()).success).toBe(true);
    expect(await storage.getQuarantineObject(ID)).toBeNull();
    const approved = await new FileSystemQuarantineStorage(root).getApprovedObject(ID);
    expect(approved?.content.equals(content)).toBe(true);
    expect(approved?.metadata.state).toBe('PROMOTED');
    expect(fs.existsSync(path.join(root, 'quarantine', `${ID}.bin`))).toBe(false);
  });

  it('detects tampering with an approved file', async () => {
    await promote();
    fs.writeFileSync(path.join(root, 'approved', `${ID}.bin`), Buffer.from('tampered'));
    await expect(storage.getApprovedObject(ID)).rejects.toThrow('integrity');
  });

  it('refuses a scan update with a wrong checksum and returns null for unknown ids', async () => {
    await storage.putQuarantineObject(ID, content, 'spec.pdf', 'application/pdf');
    await expect(storage.updateScanStatus(ID, 'SCAN_CLEAN', 'a'.repeat(64))).rejects.toThrow('checksum');
    expect(await storage.getApprovedObject('11111111-1111-4111-8111-111111111111')).toBeNull();
    expect(await storage.getQuarantineObject('11111111-1111-4111-8111-111111111111')).toBeNull();
  });

  it('deleteQuarantineObject removes the quarantined copy; deleteObject removes every copy', async () => {
    await storage.putQuarantineObject(ID, content, 'spec.pdf', 'application/pdf');
    await storage.deleteQuarantineObject(ID);
    expect(await storage.getQuarantineObject(ID)).toBeNull();
    // the same upload can be retried afterwards
    await storage.putQuarantineObject(ID, content, 'spec.pdf', 'application/pdf');

    const other = '22222222-2222-4222-8222-222222222222';
    const meta = await storage.putQuarantineObject(other, content, 'x.pdf', 'application/pdf');
    const clean = await storage.updateScanStatus(other, 'SCAN_CLEAN', meta.sha256Checksum);
    await storage.promoteObject(other, clean.version, meta.sha256Checksum);
    await storage.deleteObject(other);
    expect(await storage.getApprovedObject(other)).toBeNull();
    expect(fs.readdirSync(path.join(root, 'approved')).filter((f) => f.startsWith(other))).toEqual([]);
  });

  it('leaves no temporary files behind and creates its folders privately under the root', async () => {
    await promote();
    for (const dir of ['quarantine', 'approved']) {
      expect(fs.readdirSync(path.join(root, dir)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    }
    expect(storage.rootDirectory).toBe(path.resolve(root));
    expect(() => new FileSystemQuarantineStorage('  ')).toThrow('required');
  });
});
