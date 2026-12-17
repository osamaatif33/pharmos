/** Mirror of the server's money rules so the cart preview matches the receipt. */
export function roundHalfUp(n: number) { return n >= 0 ? Math.floor(n + 0.5) : -Math.floor(-n + 0.5); }

export interface CartLine { productId: string; name: string; qty: number; unitPriceMinor: number; discountMinor: number; taxPct: number; stock: number; }

export function lineTotals(line: CartLine, taxInclusive: boolean) {
  const gross = line.qty * line.unitPriceMinor;
  const discount = Math.min(line.discountMinor || 0, gross);
  const after = gross - discount;
  const rate = line.taxPct / 100;
  if (taxInclusive) {
    const tax = roundHalfUp(after - after / (1 + rate));
    return { gross, discount, net: after - tax, tax, total: after };
  }
  const tax = roundHalfUp(after * rate);
  return { gross, discount, net: after, tax, total: after + tax };
}

export function cartTotals(lines: CartLine[], taxInclusive: boolean, cartDiscountMinor = 0) {
  const base = lines.map((l) => lineTotals(l, taxInclusive));
  const netSum = base.reduce((s, l) => s + (l.gross - l.discount), 0);
  const cartDiscount = Math.max(0, Math.min(cartDiscountMinor, netSum));
  const adjusted = lines.map((l, i) => {
    if (!cartDiscount || !netSum) return l;
    const share = i === lines.length - 1
      ? cartDiscount - lines.slice(0, -1).reduce((s, x, j) => s + roundHalfUp(((base[j].gross - base[j].discount) / netSum) * cartDiscount), 0)
      : roundHalfUp(((base[i].gross - base[i].discount) / netSum) * cartDiscount);
    return { ...l, discountMinor: (l.discountMinor || 0) + Math.max(0, share) };
  });
  const results = adjusted.map((l) => lineTotals(l, taxInclusive));
  return {
    subtotal: results.reduce((s, r) => s + r.gross, 0),
    discount: results.reduce((s, r) => s + r.discount, 0),
    tax: results.reduce((s, r) => s + r.tax, 0),
    total: results.reduce((s, r) => s + r.total, 0),
    lines: adjusted,
    results,
  };
}
