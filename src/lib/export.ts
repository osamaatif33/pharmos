import PDFDocument from 'pdfkit';
import fs from 'fs';
import { Response } from 'express';
import { ARABIC_FONT_BOLD, ARABIC_FONT_REGULAR, hasArabic, shapeForPdf } from './arabic';

export function toCsv(rows: Record<string, any>[], columns?: string[]): string {
  if (rows.length === 0) return '';
  const cols = columns ?? Object.keys(rows[0]);
  const esc = (v: any) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
}

export function sendCsv(res: Response, filename: string, rows: Record<string, any>[], columns?: string[]) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send('\uFEFF' + toCsv(rows, columns));
}

function registerFonts(doc: PDFKit.PDFDocument) {
  const hasRegular = fs.existsSync(ARABIC_FONT_REGULAR);
  const hasBold = fs.existsSync(ARABIC_FONT_BOLD);
  if (hasRegular) doc.registerFont('arabic', ARABIC_FONT_REGULAR);
  if (hasBold) doc.registerFont('arabic-bold', ARABIC_FONT_BOLD);
  return { hasRegular, hasBold };
}

/**
 * Tabular PDF. Arabic cells are shaped and drawn with a bundled Noto Sans Arabic font,
 * right-aligned; Latin and number cells use the built-in Helvetica.
 */
export function sendPdf(res: Response, filename: string, opts: {
  title: string; subtitle?: string; columns: { key: string; label: string; width?: number }[];
  rows: Record<string, any>[]; footer?: string;
}) {
  const doc = new PDFDocument({ margin: 40, size: 'A4' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  doc.pipe(res);
  const fonts = registerFonts(doc);

  const drawText = (text: string, x: number, y: number, width: number, bold = false) => {
    const shaped = shapeForPdf(text);
    if (hasArabic(text) && fonts.hasRegular) {
      doc.font(bold && fonts.hasBold ? 'arabic-bold' : 'arabic').fontSize(9).text(shaped, x, y, { width, align: 'right' });
    } else {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).text(shaped, x, y, { width, align: 'left' });
    }
  };

  doc.font(fonts.hasBold ? 'arabic-bold' : 'Helvetica-Bold').fontSize(15).fillColor('#0f172a')
    .text(shapeForPdf(opts.title), 40, 40, { align: 'left', width: 515 });
  if (opts.subtitle) doc.moveDown(0.2).font('Helvetica').fontSize(9).fillColor('#555').text(opts.subtitle);
  doc.moveDown(0.8).fillColor('#000');

  const widths = opts.columns.map((c) => c.width ?? Math.floor(515 / opts.columns.length));
  const headerY = doc.y;
  let x = 40;
  opts.columns.forEach((c, i) => { drawText(c.label, x, headerY, widths[i], true); x += widths[i]; });
  doc.moveDown(0.7);

  for (const row of opts.rows.slice(0, 500)) {
    const y = doc.y;
    x = 40;
    opts.columns.forEach((c, i) => { drawText(String(row[c.key] ?? ''), x, y, widths[i]); x += widths[i]; });
    doc.moveDown(0.45);
    if (doc.y > 760) doc.addPage();
  }
  if (opts.footer) doc.moveDown(1).font('Helvetica').fontSize(8).fillColor('#777').text(opts.footer);
  doc.end();
}
