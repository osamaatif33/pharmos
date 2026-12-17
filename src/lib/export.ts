import PDFDocument from 'pdfkit';
import { Response } from 'express';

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

/**
 * Simple tabular PDF. Latin glyphs only in the built-in font: for Arabic output
 * use the print view (the browser shapes Arabic correctly) - documented in the README.
 */
export function sendPdf(res: Response, filename: string, opts: { title: string; subtitle?: string; columns: { key: string; label: string; width?: number }[]; rows: Record<string, any>[]; footer?: string }) {
  const doc = new PDFDocument({ margin: 40, size: 'A4' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  doc.pipe(res);
  doc.fontSize(16).text(opts.title, { align: 'left' });
  if (opts.subtitle) doc.moveDown(0.2).fontSize(9).fillColor('#555').text(opts.subtitle);
  doc.moveDown(0.6).fillColor('#000');
  const startX = 40;
  const widths = opts.columns.map((c) => c.width ?? Math.floor(515 / opts.columns.length));
  const headerY = doc.y;
  doc.fontSize(9).font('Helvetica-Bold');
  let x = startX;
  opts.columns.forEach((c, i) => { doc.text(c.label, x, headerY, { width: widths[i] }); x += widths[i]; });
  doc.font('Helvetica').moveDown(0.6);
  for (const row of opts.rows.slice(0, 500)) {
    const y = doc.y;
    x = startX;
    opts.columns.forEach((c, i) => { doc.text(String(row[c.key] ?? ''), x, y, { width: widths[i] }); x += widths[i]; });
    doc.moveDown(0.4);
    if (doc.y > 760) doc.addPage();
  }
  if (opts.footer) doc.moveDown(1).fontSize(8).fillColor('#777').text(opts.footer);
  doc.end();
}
