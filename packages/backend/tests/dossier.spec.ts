import { describe, it, expect, beforeEach, vi } from 'vitest';
import JSZip from 'jszip';
import request from 'supertest';
import type { Pool } from 'pg';
import { InMemoryNonceStore, InMemoryQuarantineStorage } from '@ipr/shared';
import { createApp } from '../src/app.js';
import { buildDossier, dossierFileName, NOT_PROVIDED, type DossierSource } from '../src/services/dossier/model.js';
import { pdfSafe, renderDossierDocx, renderDossierPdf } from '../src/services/dossier/render.js';
import { signedHeaders, testEnv } from './helpers/bff.js';

const full = (): DossierSource => ({
  trackingNumber: 'IPR-202612001-T1T',
  title: 'Fallback Title',
  status: 'UNDER_REVIEW',
  submittedAt: '2026-11-30T10:00:00Z',
  createdAt: '2026-11-29T10:00:00Z',
  pidcs: {
    title: 'Smart Irrigation Controller',
    modeOfFiling: 'Provisional Patent',
    sourceOfInvention: 'Self',
    fundingAgency: 'Test Agency',
    inventionRelatedTo: 'Agriculture',
    industrialApplication: 'Farms',
    publicDisclosure: 'yes',
    publicLinks: ['https://example.org/paper'],
    objective: 'Save water',
    novelty: 'Soil-adaptive schedule',
    keywords: 'water, soil',
    trlLevel: 'TRL 4',
    background: 'Line one\nLine two',
    results: 'Saved 30%',
    royaltyUsed: 'no',
    priorArt: [{ type: 'Patents', details: 'US 1' }, { type: 'Journals', details: '' }],
    inventors: [
      { isPrimary: false, inventorType: 'external', externalName: 'Zed Outsider', institute: 'Elsewhere Labs', email: 'zed@example.org', mobile: '9999999999', address: '9 Far Road', city: 'Pune', state: 'MH', pincode: '411001', country: 'India', nationality: 'Indian' },
      { isPrimary: true, inventorType: 'internal', firstName: 'Rahul', middleName: 'K', lastName: 'Patel', institute: 'Test Institute (TI)', designation: 'Professor', email: 'rahul@example.org', mobile: '9876543210', address: '1 Home Road', city: 'Vadodara', state: 'Gujarat', pincode: '391760', country: 'India', nationality: 'Indian', activeMou: 'yes' }
    ]
  },
  attachments: [{ fileName: 'design.pdf', fileSizeBytes: 2097152, mimeType: 'application/pdf', scanStatus: 'CLEAN', uploadedAt: '2026-11-29T11:00:00Z' }]
});

const find = (d: ReturnType<typeof buildDossier>, heading: string) => d.sections.find((s) => s.heading === heading)!;
const val = (d: ReturnType<typeof buildDossier>, heading: string, label: string) => find(d, heading).fields.find((f) => f.label === label)?.value;

describe('dossier model', () => {
  it('puts the primary inventor first and shows what the inventor entered', () => {
    const d = buildDossier(full());
    expect(d.title).toBe('Smart Irrigation Controller');
    expect(d.sections.map((s) => s.heading)).toEqual(['Disclosure', 'Inventor 1 (Primary)', 'Inventor 2', 'Basic details', 'Detailed description', 'Prior art', 'Attachments']);
    expect(val(d, 'Inventor 1 (Primary)', 'Name')).toBe('Rahul K Patel');
    expect(val(d, 'Inventor 1 (Primary)', 'Address')).toBe('1 Home Road, Vadodara, Gujarat, 391760');
    expect(val(d, 'Inventor 2', 'Name')).toBe('Zed Outsider');
    expect(val(d, 'Inventor 2', 'Organisation')).toBe('Elsewhere Labs');
    expect(val(d, 'Basic details', 'Public links')).toBe('https://example.org/paper');
    expect(val(d, 'Attachments', 'design.pdf')).toBe('application/pdf · 2.0 MB · scan: clean');
  });

  it('shows missing entries as "Not provided" and invents nothing', () => {
    const d = buildDossier({ ...full(), pidcs: {}, attachments: [], title: 'Only a title' });
    expect(d.title).toBe('Only a title');
    expect(val(d, 'Inventors', 'Inventors')).toBe(NOT_PROVIDED);
    expect(val(d, 'Detailed description', 'Objective')).toBe(NOT_PROVIDED);
    expect(val(d, 'Prior art', 'Prior art')).toBe(NOT_PROVIDED);
    expect(val(d, 'Attachments', 'Attachments')).toBe('None uploaded');
    expect(find(d, 'Basic details').fields.some((f) => f.label === 'Public links')).toBe(false);
  });

  it('names the file after the tracking number', () => {
    expect(dossierFileName(buildDossier(full()), 'pdf')).toBe('Dossier-IPR-202612001-T1T.pdf');
    expect(dossierFileName(buildDossier({ ...full(), trackingNumber: null }), 'docx')).toBe('Dossier-disclosure.docx');
  });
});

describe('dossier files', () => {
  it('writes a Word file with every section and value', async () => {
    const buf = await renderDossierDocx(buildDossier(full()), new Date('2026-12-02T08:00:00Z'));
    expect(buf.subarray(0, 2).toString()).toBe('PK');
    const xml = await (await JSZip.loadAsync(buf)).file('word/document.xml')!.async('string');
    const text = xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    for (const piece of ['Invention Disclosure Dossier', 'Smart Irrigation Controller', 'Rahul K Patel', 'Zed Outsider', 'Soil-adaptive schedule', 'US 1', 'design.pdf', '02 December 2026', NOT_PROVIDED]) {
      expect(text).toContain(piece);
    }
  });

  it('writes a PDF', async () => {
    const buf = await renderDossierPdf(buildDossier(full()), new Date('2026-12-02T08:00:00Z'));
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(2000);
  });

  it('writes a PDF for a long description that runs across pages', async () => {
    const src = full();
    src.pidcs.background = 'A long paragraph about the background. '.repeat(400);
    const buf = await renderDossierPdf(buildDossier(src));
    const pages = (buf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;
    expect(pages).toBeGreaterThan(1);
  });

  it('replaces characters the PDF font cannot draw and says so', async () => {
    expect(pdfSafe('café – “ok”')).toEqual({ text: 'café – “ok”', replaced: 0 });
    expect(pdfSafe('नमस्ते').replaced).toBe(6);
    const src = full();
    src.pidcs.objective = 'नमस्ते';
    const buf = await renderDossierPdf(buildDossier(src));
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
  });
});

describe('dossier API', () => {
  const student = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
  const id = 'b1111111-1111-4111-8111-111111111111';
  let mockPool: { query: ReturnType<typeof vi.fn> };
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    mockPool = { query: vi.fn() };
    app = createApp(testEnv(), { dbPool: mockPool as unknown as Pool, nonceStore: new InMemoryNonceStore(3600), quarantineStorage: new InMemoryQuarantineStorage() });
  });
  const get = (path: string, roles = ['Student'], actorId = student, scope = 'OP_DOWNLOAD_DOSSIER') =>
    request(app).get(path).set(signedHeaders({ path, scope, actorId, roles })).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });

  it('downloads the PDF through the single read-and-audit gateway', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [{ result: full() }] });
    const res = await get(`/api/v1/disclosures/${id}/dossier/pdf`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toContain('Dossier-IPR-202612001-T1T.pdf');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(Buffer.from(res.body).subarray(0, 5).toString()).toBe('%PDF-');
    expect(mockPool.query).toHaveBeenCalledTimes(1);
    const [sql, params] = mockPool.query.mock.calls[0];
    expect(String(sql)).toContain('get_dossier_v1');
    expect(params[1]).toBe(id);
    expect(params[2]).toBe('pdf');
  });

  it('downloads the Word file for each role that can view a disclosure', async () => {
    for (const roles of [['Student'], ['Faculty'], ['Legal'], ['Administrator']]) {
      mockPool.query.mockResolvedValueOnce({ rows: [{ result: full() }] });
      const res = await get(`/api/v1/disclosures/${id}/dossier/docx`, roles);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('wordprocessingml.document');
    }
    expect(mockPool.query.mock.calls[0][1][2]).toBe('docx');
  });

  it('refuses a format that is not offered, before the database', async () => {
    const res = await get(`/api/v1/disclosures/${id}/dossier/txt`);
    expect(res.status).toBe(404);
    expect(mockPool.query).not.toHaveBeenCalled();
  });

  it('rejects a malformed id before the database', async () => {
    expect((await get('/api/v1/disclosures/nope/dossier/pdf')).status).toBe(400);
    expect(mockPool.query).not.toHaveBeenCalled();
  });

  it('maps database refusals', async () => {
    mockPool.query.mockRejectedValueOnce(Object.assign(new Error('FORBIDDEN: Not permitted to download this dossier'), { code: '42501' }));
    expect((await get(`/api/v1/disclosures/${id}/dossier/pdf`)).status).toBe(403);
    mockPool.query.mockRejectedValueOnce(new Error('NOT_FOUND: Disclosure does not exist'));
    expect((await get(`/api/v1/disclosures/${id}/dossier/pdf`)).status).toBe(404);
  });
});
