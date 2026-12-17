import { PharmacyConfig, taxRateFor } from '../lib/settings';
import { computeSale, LineInput } from '../lib/money';

export interface PricedLine extends LineInput { productId: string; nameSnapshot: string; taxPct: number; unitCostMinor: number; }

export function priceCart(lines: PricedLine[], cfg: PharmacyConfig, cartDiscountMinor = 0, taxInclusive?: boolean) {
  const inclusive = taxInclusive ?? cfg.taxInclusive;
  const totals = computeSale(lines.map((l) => ({ qty: l.qty, unitPriceMinor: l.unitPriceMinor, discountMinor: l.discountMinor ?? 0, taxPct: l.taxPct })), inclusive, cartDiscountMinor);
  return {
    ...totals,
    inclusive,
    costMinor: lines.reduce((s, l) => s + l.unitCostMinor * l.qty, 0),
    items: lines.map((l, i) => ({ ...l, ...totals.lines[i] })),
  };
}

export function taxPctFor(cfg: PharmacyConfig, product: { taxRatePct: number | null }) {
  return taxRateFor(cfg, product.taxRatePct);
}
