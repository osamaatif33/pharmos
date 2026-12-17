export function money(minor: number | null | undefined, cfg?: { currencyExponent?: number; currencySymbol?: string; currency?: string } | null): string {
  const exp = cfg?.currencyExponent ?? 2;
  const v = (minor ?? 0) / Math.pow(10, exp);
  const fixed = v.toFixed(exp);
  return `${fixed} ${cfg?.currencySymbol ?? cfg?.currency ?? ''}`.trim();
}

export function dateShort(iso: string | Date | null | undefined, lang = 'en'): string {
  if (!iso) return '-';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function dateTime(iso: string | Date | null | undefined, lang = 'en'): string {
  if (!iso) return '-';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return d.toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function daysUntil(iso: string): number {
  const d = new Date(iso);
  return Math.floor((d.getTime() - Date.now()) / 86_400_000);
}

export function todayISO() { return new Date().toISOString().slice(0, 10); }
export function daysAgoISO(n: number) { return new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10); }

/** Product label for display: the pharmacy's own language first, falling back to the other name. */
export function productName(p: any, lang: string): string {
  if (!p) return '';
  return lang === 'ar' && p.nameAr ? p.nameAr : (p.nameEn ?? p.nameAr ?? '');
}
