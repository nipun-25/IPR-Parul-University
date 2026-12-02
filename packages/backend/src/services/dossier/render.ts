import PDFDocument from 'pdfkit';
import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, ShadingType, TextRun, WidthType, Table, TableRow, TableCell, BorderStyle } from 'docx';
import type { Dossier } from './model.js';

const FONT = 'Calibri';

export async function renderDossierDocx(d: Dossier, generatedOn: Date = new Date()): Promise<Buffer> {
  const run = (text: string, o: { bold?: boolean; size?: number; color?: string } = {}) => new TextRun({ text, font: FONT, size: o.size ?? 21, bold: o.bold, color: o.color });
  const lines = (text: string, o: { bold?: boolean } = {}) => text.split('\n').map((l) => new Paragraph({ spacing: { after: 40 }, children: [run(l, o)] }));
  const none = { style: BorderStyle.SINGLE, size: 4, color: 'D0D0D0' } as const;
  const borders = { top: none, bottom: none, left: none, right: none };

  const children: Array<Paragraph | Table> = [
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 60 }, children: [run('Parul University', { bold: true, size: 26 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 60 }, children: [run('Intellectual Property Rights Cell', { size: 22 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 240 }, children: [run('Invention Disclosure Dossier', { bold: true, size: 32 })] })
  ];

  for (const s of d.sections) {
    children.push(new Paragraph({
      heading: HeadingLevel.HEADING_2, spacing: { before: 280, after: 100 },
      shading: { type: ShadingType.CLEAR, fill: 'E8EEF7', color: 'auto' },
      children: [run(s.heading, { bold: true, size: 24, color: '1F3A6E' })]
    }));
    children.push(new Table({
      width: { size: 9638, type: WidthType.DXA },
      columnWidths: [3000, 6638],
      rows: s.fields.map((f) => new TableRow({
        cantSplit: !f.long,
        children: [
          new TableCell({ width: { size: 3000, type: WidthType.DXA }, borders, margins: { top: 60, bottom: 60, left: 100, right: 100 }, shading: { type: ShadingType.CLEAR, fill: 'F5F5F5', color: 'auto' }, children: lines(f.label, { bold: true }) }),
          new TableCell({ width: { size: 6638, type: WidthType.DXA }, borders, margins: { top: 60, bottom: 60, left: 100, right: 100 }, children: lines(f.value) })
        ]
      }))
    }));
  }

  children.push(new Paragraph({
    spacing: { before: 300 },
    children: [run(`Generated on ${new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(generatedOn)} from the IPR Portal. Confidential.`, { size: 18, color: '666666' })]
  }));

  const doc = new Document({
    title: `Dossier ${d.trackingNumber}`,
    creator: 'IPR Portal',
    sections: [{ properties: { page: { margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } }, children }]
  });
  return Buffer.from(await Packer.toBuffer(doc));
}

/** PDFKit's built-in fonts cover Latin-1 (and a few punctuation marks). Anything else cannot be drawn. */
const WIN_ANSI_EXTRA = new Set([0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2026, 0x20ac, 0x2122]);
export function pdfSafe(text: string): { text: string; replaced: number } {
  let replaced = 0;
  let out = '';
  for (const ch of text.replace(/\r/g, '')) {
    const c = ch.codePointAt(0)!;
    if (c === 0x0a || (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || WIN_ANSI_EXTRA.has(c)) out += ch;
    else if (c === 0x09) out += '    ';
    else { out += '?'; replaced += 1; }
  }
  return { text: out, replaced };
}

export function renderDossierPdf(d: Dossier, generatedOn: Date = new Date()): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margins: { top: 56, bottom: 64, left: 56, right: 56 }, bufferPages: true, info: { Title: `Dossier ${d.trackingNumber}`, Creator: 'IPR Portal' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    let replaced = 0;
    const t = (s: string) => { const r = pdfSafe(s); replaced += r.replaced; return r.text; };
    const left = doc.page.margins.left;
    const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const labelW = 150;
    const room = (h: number) => { if (doc.y + h > doc.page.height - doc.page.margins.bottom) doc.addPage(); };

    doc.font('Helvetica-Bold').fontSize(15).fillColor('#000').text('Parul University', { align: 'center' });
    doc.font('Helvetica').fontSize(11).text('Intellectual Property Rights Cell', { align: 'center' });
    doc.moveDown(0.6).font('Helvetica-Bold').fontSize(18).text('Invention Disclosure Dossier', { align: 'center' });
    doc.moveDown(1);

    for (const s of d.sections) {
      room(60);
      const y = doc.y;
      doc.rect(left, y, width, 20).fill('#E8EEF7');
      doc.fillColor('#1F3A6E').font('Helvetica-Bold').fontSize(12).text(t(s.heading), left + 8, y + 5, { width: width - 16 });
      doc.fillColor('#000');
      doc.y = y + 26;
      for (const f of s.fields) {
        const label = t(f.label);
        const value = t(f.value);
        doc.font('Helvetica-Bold').fontSize(10);
        const hl = doc.heightOfString(label, { width: labelW });
        doc.font('Helvetica').fontSize(10);
        const hv = doc.heightOfString(value, { width: width - labelW - 10 });
        // A long field may flow across pages; a short one stays together.
        room(f.long ? Math.min(hv, 60) : Math.max(hl, hv));
        const top = doc.y;
        doc.font('Helvetica-Bold').fontSize(10).text(label, left, top, { width: labelW });
        const afterLabel = doc.y;
        doc.font('Helvetica').fontSize(10).text(value, left + labelW + 10, top, { width: width - labelW - 10 });
        doc.y = Math.max(afterLabel, doc.y) + 6;
        doc.moveTo(left, doc.y - 3).lineTo(left + width, doc.y - 3).strokeColor('#E2E2E2').lineWidth(0.5).stroke();
      }
      doc.moveDown(0.6);
    }

    const stamp = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(generatedOn);
    if (replaced > 0) {
      room(50);
      doc.font('Helvetica-Oblique').fontSize(9).fillColor('#9A3412').text(
        `Note: ${replaced} character(s) outside the Latin alphabet are shown as "?" in this PDF. The Word version of the dossier shows them as entered.`, left, doc.y, { width });
    }

    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(8).fillColor('#666').text(
        t(`${d.trackingNumber}  ·  Generated ${stamp} from the IPR Portal  ·  Confidential  ·  Page ${i + 1} of ${range.count}`),
        left, doc.page.height - 40, { width, align: 'center', lineBreak: false });
    }
    doc.end();
  });
}
