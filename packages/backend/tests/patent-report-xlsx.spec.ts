import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import type { PatentReportRowDto } from '@ipr/shared';
import { renderNaacReport, renderNirfReport, nirfRows } from '../src/services/reports/patent-report-xlsx.js';

const row = (over: Partial<PatentReportRowDto>): PatentReportRowDto => ({
  id: 'a', trackingNumber: 'P-1', title: 'Test device', currentStage: 'PUBLISHING', applicationNumber: '202521000001', filingDate: '2025-01-10',
  publicationNumber: '202521000001A', publicationDate: '2025-02-14', grantNumber: null, grantDate: null, applicantName: null, assigneeName: null,
  sourceProofUrl: null, inventors: ['Asha Shah', 'Ravi Patel'], institutes: ['Parul Institute of Pharmacy'], filedStageOn: null, publishedStageOn: null, ...over
});
const part = async (file: Buffer, name: string) => (await JSZip.loadAsync(file)).file(name)!.async('string');

describe('NAAC and NIRF workbooks', () => {
  it('NAAC: the 3.4.3 columns, with the published number and date', async () => {
    const sheet = await part(await renderNaacReport([row({ title: '=HYPERLINK("x") & <b>' })]), 'xl/worksheets/sheet1.xml');
    for (const heading of ['Sr.No', 'Patent/Copyright Number', 'Year patent was awarded/published', 'Patent/Copyright/Industrial Design']) expect(sheet).toContain(heading);
    expect(sheet).toContain('Asha Shah, Ravi Patel, Parul Institute of Pharmacy');
    expect(sheet).toContain('202521000001A');
    expect(sheet).toContain('<v>45702</v>'); // 14-Feb-2025
    // A title that looks like a formula stays text.
    expect(sheet).toContain('=HYPERLINK(&quot;x&quot;) &amp; &lt;b&gt;');
    expect(sheet).not.toContain('<f>');
  });

  it('NIRF: leaves out filed cases and other years, counts by year and keeps the three sheets', async () => {
    const rows = [
      row({ id: '1', sourceProofUrl: 'https://example.org/proof?a=1&b=2' }),
      row({ id: '2', currentStage: 'GRANTED', grantNumber: '555555', grantDate: '2024-06-01' }),
      row({ id: '3', currentStage: 'FILING', title: 'Only filed' }),
      row({ id: '4', publicationDate: '2022-12-31', title: 'Too old' })
    ];
    expect(nirfRows(rows, 2025).map((r) => r.id)).toEqual(['1', '2']);
    const file = await renderNirfReport(rows, { endYear: 2025, disciplineName: 'IR_OVERALL', instituteId: 'U-0814' });
    const book = await part(file, 'xl/workbook.xml');
    for (const name of ['Patent Details NIRF2027', 'Granted_2023_2025_Only', 'How to Fill']) expect(book).toContain(name);
    const main = await part(file, 'xl/worksheets/sheet1.xml');
    expect(main).toContain('IR_OVERALL');
    expect(main).toContain('U-0814');
    expect(main).not.toContain('Only filed');
    expect(main).not.toContain('Too old');
    expect(main).toMatch(/<c r="C7"[^>]*><f>COUNTIFS[^<]*<\/f><v>1<\/v>/); // Published 2025
    expect(main).toMatch(/<c r="E7"[^>]*><f>COUNTIFS[^<]*<\/f><v>1<\/v>/); // Granted 2024
    expect(await part(file, 'xl/worksheets/_rels/sheet1.xml.rels')).toContain('https://example.org/proof?a=1&amp;b=2');
  });
});
