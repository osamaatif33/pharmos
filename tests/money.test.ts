import { describe, expect, it } from 'vitest';
import { computeLine, computeSale, insuranceSplit, roundHalfUp, formatMoney, toMinor } from '../src/lib/money';

describe('money', () => {
  it('adds tax on top when prices exclude tax', () => {
    const line = computeLine({ qty: 2, unitPriceMinor: 1000, taxPct: 14 }, false);
    expect(line.netMinor).toBe(2000);
    expect(line.taxMinor).toBe(280);
    expect(line.totalMinor).toBe(2280);
  });

  it('extracts tax when prices include tax', () => {
    const line = computeLine({ qty: 3, unitPriceMinor: 2500, taxPct: 14 }, true);
    expect(line.totalMinor).toBe(7500);
    expect(line.taxMinor).toBe(921);
    expect(line.netMinor).toBe(6579);
  });

  it('never discounts more than the line value', () => {
    const line = computeLine({ qty: 1, unitPriceMinor: 500, discountMinor: 900, taxPct: 14 }, false);
    expect(line.discountMinor).toBe(500);
    expect(line.totalMinor).toBe(0);
  });

  it('spreads a cart discount across lines and keeps totals consistent', () => {
    const sale = computeSale([
      { qty: 1, unitPriceMinor: 1000, taxPct: 10 },
      { qty: 1, unitPriceMinor: 3000, taxPct: 10 },
    ], false, 400);
    expect(sale.discountMinor).toBe(400);
    expect(sale.subtotalMinor).toBe(4000);
    expect(sale.totalMinor).toBe(4000 - 400 + sale.taxMinor);
    expect(sale.lines[0].discountMinor).toBe(100);
    expect(sale.lines[1].discountMinor).toBe(300);
  });

  it('rounds half up and handles zero-decimal currencies', () => {
    expect(roundHalfUp(2.5)).toBe(3);
    expect(roundHalfUp(-2.5)).toBe(-3);
    expect(toMinor(12.345, 2)).toBe(1235);
    expect(toMinor(1200, 0)).toBe(1200);
    expect(formatMoney(123456, 2)).toBe('1234.56');
    expect(formatMoney(1200, 0)).toBe('1200');
  });

  it('splits insurance coverage without losing a minor unit', () => {
    const { coveredMinor, copayMinor } = insuranceSplit(1001, 70);
    expect(coveredMinor + copayMinor).toBe(1001);
    expect(coveredMinor).toBe(701);
  });
});
