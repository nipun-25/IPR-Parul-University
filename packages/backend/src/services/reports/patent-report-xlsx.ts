/**
 * Writes the NAAC (criterion 3.4.3) and NIRF patent sheets as .xlsx, following the layout, wording, column widths
 * and colours of the university's own workbooks. A fact the portal does not have is left as an empty cell.
 */
import JSZip from 'jszip';
import type { PatentReportRowDto } from '@ipr/shared';

interface Font { size: number; name?: string; color?: string; bold?: boolean; italic?: boolean; underline?: boolean }
interface Style { font: Font; fill?: string; border?: 'thin' | 'medium'; h?: 'left' | 'center'; wrap?: boolean; numFmt?: number }
type Value = string | number | null | { date: string | null } | { formula: string; value: number } | { link: string };
interface Cell { v: Value; s: Style }
interface Sheet { name: string; widths: number[]; rows: { height?: number; cells: Cell[] }[]; merges: string[]; frozenRows?: number }

// Control characters are not allowed in XML, so they are removed.
// eslint-disable-next-line no-control-regex
const xml = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const column = (i: number) => String.fromCharCode(65 + i);
/** Excel's day number for a YYYY-MM-DD date. */
const serial = (iso: string) => Math.round((Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86400000);

async function workbook(sheets: Sheet[]): Promise<Buffer> {
  const fonts = ['<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>'];
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
  const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  const index = (list: string[], item: string) => { const at = list.indexOf(item); return at >= 0 ? at : list.push(item) - 1; };
  const styleId = ({ font, fill, border, h = 'center', wrap = true, numFmt = 0 }: Style) => {
    const f = index(fonts, `<font>${font.bold ? '<b/>' : ''}${font.italic ? '<i/>' : ''}${font.underline ? '<u/>' : ''}<sz val="${font.size}"/><color rgb="FF${font.color ?? '000000'}"/><name val="${font.name ?? 'Calibri'}"/></font>`);
    const p = fill ? index(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const b = border ? index(borders, `<border><left style="${border}"/><right style="${border}"/><top style="${border}"/><bottom style="${border}"/><diagonal/></border>`) : 0;
    return index(xfs, `<xf numFmtId="${numFmt}" fontId="${f}" fillId="${p}" borderId="${b}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${h}" vertical="center"${wrap ? ' wrapText="1"' : ''}/></xf>`);
  };

  const zip = new JSZip();
  sheets.forEach((sheet, n) => {
    const links: { ref: string; url: string }[] = [];
    const rows = sheet.rows.map((row, r) => {
      const cells = row.cells.map((cell, c) => {
        const ref = `${column(c)}${r + 1}`;
        const s = styleId(cell.s);
        const v = cell.v;
        // Text is always written as a text cell, so it can never be read as a formula.
        const text = (t: string) => `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xml(t)}</t></is></c>`;
        if (v === null || v === '') return `<c r="${ref}" s="${s}"/>`;
        if (typeof v === 'number') return `<c r="${ref}" s="${s}"><v>${v}</v></c>`;
        if (typeof v === 'string') return text(v);
        if ('date' in v) return v.date ? `<c r="${ref}" s="${s}"><v>${serial(v.date)}</v></c>` : `<c r="${ref}" s="${s}"/>`;
        if ('formula' in v) return `<c r="${ref}" s="${s}"><f>${xml(v.formula)}</f><v>${v.value}</v></c>`;
        links.push({ ref, url: v.link });
        return text(v.link);
      }).join('');
      return `<row r="${r + 1}"${row.height ? ` ht="${row.height}" customHeight="1"` : ''}>${cells}</row>`;
    }).join('');
    const pane = sheet.frozenRows ? `<pane ySplit="${sheet.frozenRows}" topLeftCell="A${sheet.frozenRows + 1}" activePane="bottomLeft" state="frozen"/>` : '';
    zip.file(`xl/worksheets/sheet${n + 1}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="14.5"/>` +
      `<cols>${sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` +
      `<sheetData>${rows}</sheetData>` +
      (sheet.merges.length ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '') +
      (links.length ? `<hyperlinks>${links.map((l, i) => `<hyperlink ref="${l.ref}" r:id="rId${i + 1}"/>`).join('')}</hyperlinks>` : '') +
      `<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/></worksheet>`);
    if (links.length) {
      zip.file(`xl/worksheets/_rels/sheet${n + 1}.xml.rels`,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        links.map((l, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xml(l.url)}" TargetMode="External"/>`).join('') + `</Relationships>`);
    }
  });

  zip.file('[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + `</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>` +
    sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + `</sheets><calcPr fullCalcOnLoad="1"/></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
    `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  // styles.xml last: the sheets above have collected every style they use.
  zip.file('xl/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<numFmts count="2"><numFmt numFmtId="164" formatCode="d\\-mmm\\-yyyy"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/></numFmts>` +
    `<fonts count="${fonts.length}">${fonts.join('')}</fonts><fills count="${fills.length}">${fills.join('')}</fills><borders count="${borders.length}">${borders.join('')}</borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export type ReportStatus = 'Filed' | 'Published' | 'Granted';
export const reportStatus = (row: PatentReportRowDto): ReportStatus =>
  row.currentStage === 'GRANTED' ? 'Granted' : row.currentStage === 'FILING' ? 'Filed' : 'Published';
/** The date that goes with the status, as entered on the case. */
const statusDate = (row: PatentReportRowDto): string | null =>
  ({ Filed: row.filingDate, Published: row.publicationDate, Granted: row.grantDate })[reportStatus(row)];
const officialNumber = (row: PatentReportRowDto): string | null =>
  ({ Filed: row.applicationNumber, Published: row.publicationNumber, Granted: row.grantNumber })[reportStatus(row)];

export async function renderNaacReport(rows: PatentReportRowDto[]): Promise<Buffer> {
  const body: Style = { font: { size: 11 } };
  const head: Style = { font: { size: 12, name: 'Times New Roman', bold: true }, fill: 'FFFFFF', border: 'medium' };
  const title: Style = { font: { size: 11, bold: true }, fill: 'FFFFFF' };
  const cell = (v: Value, s: Style = body): Cell => ({ v, s });
  return workbook([{
    name: '3.4.3',
    widths: [8.73, 32.91, 19.09, 39.45, 18.45, 17.63, 19.82],
    merges: ['B1:G1', 'B2:G2'],
    rows: [
      { cells: [cell('3.4.3', title), cell('Number of  Patents/ Copyrights published/awarded/technology-transferred during the year ', title), ...Array.from({ length: 5 }, () => cell(null, title))] },
      { height: 15, cells: [] },
      { height: 45.5, cells: ['Sr.No', 'Name of the Patenter/ Copyright awardee ', 'Patent/Copyright Number', 'Title of the patent/Copyright', 'Year patent was awarded/published', 'Granted/ Published', 'Patent/Copyright/Industrial Design'].map((t) => cell(t, head)) },
      ...rows.map((row, i) => ({
        cells: [
          cell(i + 1),
          cell(row.applicantName || [...row.inventors, ...row.institutes].join(', ')),
          cell(officialNumber(row)),
          cell(row.title),
          cell({ date: statusDate(row) }, { ...body, numFmt: 164 }),
          cell(reportStatus(row)),
          cell('PATENT')
        ]
      }))
    ]
  }]);
}

export interface NirfOptions { endYear: number; disciplineName: string; instituteId: string }

/** NIRF counts only Published and Granted patents of the three calendar years of the ranking. */
export function nirfRows(rows: PatentReportRowDto[], endYear: number): PatentReportRowDto[] {
  return rows.filter((row) => {
    if (reportStatus(row) === 'Filed') return false;
    const date = statusDate(row);
    return !date || (Number(date.slice(0, 4)) >= endYear - 2 && Number(date.slice(0, 4)) <= endYear);
  });
}

export async function renderNirfReport(allRows: PatentReportRowDto[], { endYear, disciplineName, instituteId }: NirfOptions): Promise<Buffer> {
  const rows = nirfRows(allRows, endYear);
  const years = [endYear - 2, endYear - 1, endYear];
  const ranking = `NIRF${endYear + 2}`;
  const span = `${years[0]}–${endYear}`;

  const arial = (size: number, extra: Partial<Font> = {}): Font => ({ size, name: 'Arial', ...extra });
  const banner: Style = { font: arial(14, { bold: true, color: 'FFFFFF' }), fill: '1F3864', border: 'medium' };
  const section: Style = { font: arial(10, { bold: true, color: 'FFFFFF' }), fill: '2F5597', border: 'medium' };
  const note: Style = { font: arial(9), fill: 'FFF9E6', border: 'thin', h: 'left' };
  const hint: Style = { font: arial(9, { italic: true, color: '5C4000' }), fill: 'FFF9E6', border: 'thin', h: 'left' };
  const label: Style = { font: arial(9, { bold: true }), fill: 'D6E4F7', border: 'thin', h: 'left' };
  const filled: Style = { font: arial(9, { italic: true, color: '808080' }), fill: 'FFF2CC', border: 'thin', h: 'left' };
  const countHead: Style = { font: arial(9, { bold: true }), fill: 'D6E4F7', border: 'thin' };
  const count: Style = { font: arial(10), fill: 'FFF2CC', border: 'thin' };
  const tableHead: Style = { font: arial(9, { bold: true, color: 'FFFFFF' }), fill: '1F3864', border: 'thin' };
  const footer: Style = { font: { size: 9, italic: true, color: '595959' }, fill: 'F2F2F2', h: 'left' };

  const row = (height: number, cells: [Value, Style][]) => ({ height, cells: cells.map(([v, s]) => ({ v, s })) });
  const wide = (v: Value, s: Style, height: number) => row(height, Array.from({ length: 11 }, (_, i): [Value, Style] => [i === 0 ? v : null, s]));

  const sheet = (name: string, list: PatentReportRowDto[]): Sheet => {
    const last = Math.max(10, 9 + list.length);
    const count_ = (status: ReportStatus, year: number) => ({
      formula: `COUNTIFS($C$10:$C$${last},"${status}",$H$10:$H$${last},">="&DATE(${year},1,1),$H$10:$H$${last},"<="&DATE(${year},12,31))`,
      value: list.filter((r) => reportStatus(r) === status && statusDate(r)?.startsWith(String(year))).length
    });
    const published = years.map((y) => count_('Published', y));
    const granted = years.map((y) => count_('Granted', y));
    const total = (parts: { value: number }[]) => parts.reduce((sum, p) => sum + p.value, 0);
    const yellow = (align: 'left' | 'center', band: string, extra: Partial<Style> = {}): Style => ({ font: arial(10), fill: band, border: 'thin', h: align, ...extra });
    const foot = 11 + Math.max(list.length, 1);
    return {
      name,
      widths: [8, 22, 16, 36, 48, 36, 18, 18, 22, 36, 32],
      frozenRows: 9,
      merges: ['A1:K1', 'A2:K2', 'A3:C3', 'D3:F3', 'G3:H3', 'I3:K3', 'A4:K4', 'A5:K5', 'G6:I6', 'J6:K6', 'G7:I7', 'J7:K7', 'A8:K8', `A${foot}:K${foot}`, `A${foot + 1}:K${foot + 1}`, `A${foot + 2}:K${foot + 2}`],
      rows: [
        wide(`Patent Details for Verification — ${ranking}`, banner, 36),
        wide(`Note: Provide your Institution's Patent details (Only Utility Patents) Discipline-wise as applied for NIRF Ranking, each in a Separate List/Table (Only Published & Granted during ${span} year-wise) strictly in this provided format, and clearly write/mention the Discipline & Institute ID above the List/Table. Design, Trademark, Copyright and Filed-only patents must NOT be entered. Submit patent details with source proofs — screenshots/PDF/URL from InPASS, WIPO, USPTO, Espacenet, Derwent Innovation, etc.`, note, 60),
        row(21.75, [[`Discipline Name (${ranking} Ranking):`, label], [null, label], [null, label], [disciplineName, filled], [null, filled], [null, filled], ['Institute ID:', label], [null, label], [instituteId, filled], [null, filled], [null, filled]]),
        wide(`★ Yellow cells = fields for you to fill in   |   Date format: DD/MM/YYYY   |   Only Published/Granted patents between 01-Jan-${years[0]} and 31-Dec-${endYear} are eligible`, hint, 15.75),
        wide(`Year-wise Count of Submitted Patent Data (${years[0]} to ${endYear}) for ${ranking}`, section, 19.5),
        row(36, [...years.map((y): [Value, Style] => [`Published\n${y}`, countHead]), ...years.map((y): [Value, Style] => [`Granted\n${y}`, countHead]), [`Total Published\n(${span})`, countHead], [null, countHead], [null, countHead], [`Total Granted\n(${span})`, countHead], [null, countHead]]),
        row(19.5, [...[...published, ...granted].map((f): [Value, Style] => [f, count]), [{ formula: 'SUM(A7:C7)', value: total(published) }, count], [null, count], [null, count], [{ formula: 'SUM(D7:F7)', value: total(granted) }, count], [null, count]]),
        wide('Patent Details with Proofs  (Attach screenshots, PDF, image files, etc.)', section, 19.5),
        row(42, ['Sl.\nNo.', 'Patent Application No.', 'Status\n(Published / Granted)', 'Inventor/s Name', 'Title of the Patent', 'Applicant/s Name', 'Patent Filed Date\n(DD/MM/YYYY)', 'Published / Granted Date\n(DD/MM/YYYY)', 'Publication Number /\nGrant Number', 'Assignee/s Name\n(Institute Affiliation\nat time of Application)', 'Source Proof\n(URL / Screenshot /\nWebsite Link)'].map((t): [Value, Style] => [t, tableHead])),
        ...(list.length ? list : [null]).map((r, i) => {
          const band = i % 2 === 0 ? 'FFF2CC' : 'D6E4F7';
          const text = yellow('left', 'FFF2CC');
          const date = yellow('left', 'FFF2CC', { numFmt: 165 });
          const link = yellow('left', 'FFF2CC', { font: arial(10, { underline: true, color: '0563C1' }) });
          return row(36, [
            [r ? i + 1 : null, yellow('center', band === 'FFF2CC' ? 'FFFFFF' : band)],
            [r?.applicationNumber ?? null, text], [r ? reportStatus(r) : null, text], [r ? r.inventors.join('; ') : null, text],
            [r?.title ?? null, text], [r?.applicantName ?? null, text],
            [{ date: r?.filingDate ?? null }, date], [{ date: r ? statusDate(r) : null }, date],
            [r ? officialNumber(r) : null, text], [r?.assigneeName ?? null, text],
            r?.sourceProofUrl ? [{ link: r.sourceProofUrl }, link] : [null, text]
          ]);
        }),
        { cells: [] },
        wide('Instructions: Fill one patent per row.', footer, 19.95),
        wide("Status: Enter 'Published' or 'Granted' only. Patents with 'Filed' status must NOT be entered.", footer, 19.95),
        wide(`Eligible period: Published/Granted date must fall between 01-Jan-${years[0]} and 31-Dec-${endYear} for ${ranking}.`, footer, 19.95)
      ]
    };
  };

  const guide: [string, string][] = [
    ['Discipline Name', 'Enter NIRF discipline code: IR_OVERALL / IR_ENGINEERING / IR_PHARMACY / IR_DENTAL / IR_MEDICAL / etc.'],
    ['Institute ID', 'Your NIRF Institute ID as allotted — e.g. C-XXXXX or U-XXXXX'],
    ['Year-wise Count (row 7)', `Enter count of patents Published or Granted each year (${years.join(', ')}) in separate cells`],
    ['Patent Application No.', 'Full application number exactly as on the patent certificate'],
    ['Status', "'Published' or 'Granted' only. Filed patents are NOT counted for NIRF ranking."],
    ['Inventor/s Name', 'Name(s) of inventor(s) as on the patent document'],
    ['Title of the Patent', 'Full title as on the patent document — do not abbreviate'],
    ['Applicant/s Name', 'Name of applying institution or individual as on the patent'],
    ['Patent Filed Date', 'Date in DD/MM/YYYY format'],
    ['Published / Granted Date', `Must fall between 01-Jan-${years[0]} and 31-Dec-${endYear} for ${ranking} eligibility (DD/MM/YYYY)`],
    ['Publication / Grant Number', 'The official publication or grant number from the patent office'],
    ['Assignee/s Name', 'Institute affiliation at the time of application'],
    ['Source Proof (Column 11)', 'Paste direct Google Drive URL or link from InPASS / WIPO / USPTO / Espacenet / Derwent Innovation']
  ];
  const warnings: [string, string][] = [
    ['⚠ NOT eligible', 'Design patents, Trademarks, Copyrights, and Filed-only patents — do NOT enter these'],
    ['⚠ Year range', `Only ${span} (Published/Granted date) qualifies for ${ranking}`],
    ['⚠ Discipline scope', 'Submit a separate form for each NIRF discipline if your institution applies for multiple categories']
  ];
  const guideCell = (band: string, color = '000000'): Style => ({ font: arial(10, { color }), fill: band, border: 'thin', h: 'left' });
  const howTo: Sheet = {
    name: 'How to Fill',
    widths: [40.89, 75],
    merges: ['A1:B1'],
    rows: [
      row(49.2, [[`${ranking} — IPR Patent Filing Form — Instructions`, { ...banner, h: 'left' }], [null, banner]]),
      row(21.75, [['Field', { ...section, h: 'left' }], ['Guidance', { ...section, h: 'left' }]]),
      ...guide.map(([a, b], i) => row(21.75, [[a, guideCell(i % 2 ? 'D6E4F7' : 'FFFFFF')], [b, guideCell(i % 2 ? 'D6E4F7' : 'FFFFFF')]])),
      { cells: [] },
      ...warnings.map(([a, b]) => row(30, [[a, guideCell('FFEBEB', 'CC0000')], [b, guideCell('FFEBEB', 'CC0000')]]))
    ]
  };

  return workbook([
    sheet(`Patent Details ${ranking}`, rows),
    sheet(`Granted_${years[0]}_${endYear}_Only`, rows.filter((r) => reportStatus(r) === 'Granted')),
    howTo
  ]);
}
