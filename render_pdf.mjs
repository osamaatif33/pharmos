import fs from 'node:fs';
import puppeteer from 'puppeteer';

const md = fs.readFileSync('docs/test-checklist-ar.md', 'utf8');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (s) => esc(s)
  .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  .replace(/`(.+?)`/g, '<code>$1</code>');

let html = '';
let inList = false;
for (const raw of md.split('\n')) {
  const line = raw.trimEnd();
  if (/^---+$/.test(line)) { if (inList) { html += '</ul>'; inList = false; } html += '<hr/>'; continue; }
  if (line.startsWith('## ')) { if (inList) { html += '</ul>'; inList = false; } html += `<h2>${inline(line.slice(3))}</h2>`; continue; }
  if (line.startsWith('# ')) { if (inList) { html += '</ul>'; inList = false; } html += `<h1>${inline(line.slice(2))}</h1>`; continue; }
  if (line.startsWith('- ')) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${inline(line.slice(2))}</li>`; continue; }
  if (inList) { html += '</ul>'; inList = false; }
  if (!line.trim()) continue;
  html += `<p>${inline(line)}</p>`;
}
if (inList) html += '</ul>';

const fontRegular = 'assets/fonts/NotoSansArabic-Regular.ttf';
const fontBold = 'assets/fonts/NotoSansArabic-Bold.ttf';
const hasRegular = fs.existsSync(fontRegular);
const hasBold = fs.existsSync(fontBold);
const fontFaces = `${hasRegular ? `@font-face{font-family:'NotoAr';src:url('file://${process.cwd()}/${fontRegular}');font-weight:400;}` : ''}
${hasBold ? `@font-face{font-family:'NotoAr';src:url('file://${process.cwd()}/${fontBold}');font-weight:700;}` : ''}`;

const page = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"/>
<style>
${fontFaces}
@page { size: A4; margin: 16mm 14mm; }
body { font-family: ${hasRegular ? "'NotoAr'," : ''} 'DejaVu Sans', sans-serif; font-size: 11.5pt; line-height: 1.65; color: #111; }
h1 { font-size: 19pt; margin: 0 0 10pt; color: #0f3b33; border-bottom: 2px solid #0f766e; padding-bottom: 6pt; }
h2 { font-size: 13.5pt; margin: 16pt 0 6pt; color: #0f3b33; background: #eef6f4; padding: 5pt 8pt; border-radius: 4pt; page-break-after: avoid; }
p { margin: 4pt 0; }
code { font-family: 'DejaVu Sans Mono', monospace; font-size: 9.5pt; background: #f3f4f6; padding: 1pt 3pt; border-radius: 3pt; direction: ltr; unicode-bidi: embed; }
hr { border: 0; border-top: 1px solid #d1d5db; margin: 12pt 0; }
ul { margin: 4pt 0; padding-inline-start: 16pt; }
strong { color: #0f3b33; }
</style></head><body>${html}</body></html>`;

fs.writeFileSync('/tmp/checklist.html', page);
const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const p = await browser.newPage();
await p.goto('file:///tmp/checklist.html', { waitUntil: 'load' });
await new Promise((r) => setTimeout(r, 600));
await p.pdf({ path: '/downloads/pharmos-test-checklist-ar.pdf', format: 'A4', printBackground: true });
await browser.close();
console.log('pdf written');
