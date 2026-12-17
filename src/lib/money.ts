/**
 * All money is integer minor units (e.g. piasters/cents). Never floats.
 * Currency exponent comes from settings (2 for EGP/USD, 0 for JPY, 3 for KWD).
 */
export function roundHalfUp(n: number): number {
  return n >= 0 ? Math.floor(n + 0.5) : -Math.floor(-n + 0.5);
}

export interface LineInput {
  qty: number;
  unitPriceMinor: number;
  discountMinor?: number;
  taxPct: number;
}

export interface LineResult {
  grossMinor: number;
  discountMinor: number;
  netMinor: number;
  taxMinor: number;
  totalMinor: number;
}

/** Single line: discount applies before tax. taxInclusive means unit price already contains tax. */
export function computeLine(line: LineInput, taxInclusive = false): LineResult {
  const rate = (line.taxPct ?? 0) / 100;
  const gross = line.qty * line.unitPriceMinor;
  const discount = Math.max(0, Math.min(line.discountMinor ?? 0, gross));
  const afterDiscount = gross - discount;
  if (taxInclusive) {
    const tax = roundHalfUp(afterDiscount - afterDiscount / (1 + rate));
    return { grossMinor: gross, discountMinor: discount, netMinor: afterDiscount - tax, taxMinor: tax, totalMinor: afterDiscount };
  }
  const tax = roundHalfUp(afterDiscount * rate);
  return { grossMinor: gross, discountMinor: discount, netMinor: afterDiscount, taxMinor: tax, totalMinor: afterDiscount + tax };
}

export interface SaleTotals {
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  lines: LineResult[];
}

/**
 * Whole sale: optional cart-level discount is spread across lines in proportion to
 * their value, before tax, so per-line tax stays correct.
 */
export function computeSale(lines: LineInput[], taxInclusive = false, saleDiscountMinor = 0): SaleTotals {
  const base = lines.map((l) => computeLine({ ...l, discountMinor: l.discountMinor ?? 0 }, taxInclusive));
  const netSum = base.reduce((s, l) => s + (l.grossMinor - l.discountMinor), 0);
  const cartDiscount = Math.max(0, Math.min(saleDiscountMinor, netSum));
  const out: LineResult[] = base.map((l, i) => {
    if (cartDiscount === 0 || netSum === 0) return l;
    const share = i === base.length - 1
      ? cartDiscount - base.slice(0, -1).reduce((s, x, j) => s + roundHalfUp(((x.grossMinor - x.discountMinor) / netSum) * cartDiscount), 0)
      : roundHalfUp(((l.grossMinor - l.discountMinor) / netSum) * cartDiscount);
    const extra = Math.max(0, share);
    return computeLine({ ...lines[i], discountMinor: (lines[i].discountMinor ?? 0) + extra }, taxInclusive);
  });
  return {
    subtotalMinor: out.reduce((s, l) => s + l.grossMinor, 0),
    discountMinor: out.reduce((s, l) => s + l.discountMinor, 0),
    taxMinor: out.reduce((s, l) => s + l.taxMinor, 0),
    totalMinor: out.reduce((s, l) => s + l.totalMinor, 0),
    lines: out,
  };
}

/** Insurance split: coverage percent of the sale total. */
export function insuranceSplit(totalMinor: number, coveragePct: number) {
  const pct = Math.max(0, Math.min(100, coveragePct));
  const covered = roundHalfUp((totalMinor * pct) / 100);
  return { coveredMinor: covered, copayMinor: totalMinor - covered };
}

export function formatMoney(minor: number, exponent = 2): string {
  const neg = minor < 0;
  const abs = Math.abs(minor);
  const factor = Math.pow(10, exponent);
  const whole = Math.floor(abs / factor);
  const frac = abs % factor;
  const fracStr = exponent > 0 ? '.' + String(frac).padStart(exponent, '0') : '';
  return `${neg ? '-' : ''}${whole}${fracStr}`;
}

export function toMinor(amount: number, exponent = 2): number {
  return roundHalfUp(amount * Math.pow(10, exponent));
}
