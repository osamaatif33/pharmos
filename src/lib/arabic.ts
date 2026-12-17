import path from 'path';
import reshaper from 'arabic-persian-reshaper';

export const ARABIC_FONT_REGULAR = path.resolve(process.cwd(), 'assets/fonts/NotoSansArabic-Regular.ttf');
export const ARABIC_FONT_BOLD = path.resolve(process.cwd(), 'assets/fonts/NotoSansArabic-Bold.ttf');

const ARABIC = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

export function hasArabic(text: string): boolean {
  return ARABIC.test(text ?? '');
}

/**
 * PDF text is drawn glyph by glyph, so Arabic needs the two steps a browser does for us:
 * contextual shaping into presentation forms, then bidi reordering of the visual run.
 */
export function shapeForPdf(text: string): string {
  const value = String(text ?? '');
  if (!hasArabic(value)) return value;
  // pdfkit lays the shaped run out in RTL reading order itself, so the string stays in
  // logical order: only contextual shaping is applied here. Reversing it as well mirrors
  // the words (verified with a rendered PDF).
  return reshaper.ArabicShaper.convertArabic(value);
}
