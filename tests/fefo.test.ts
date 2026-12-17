import { describe, expect, it } from 'vitest';
import { allocateFefo, daysUntil, isExpired } from '../src/services/fefo';

const day = 86_400_000;
const now = new Date('2026-12-17T10:00:00Z');
const batch = (id: string, qtyOnHand: number, daysFromNow: number) => ({ id, qtyOnHand, expiryDate: new Date(now.getTime() + daysFromNow * day) });

describe('FEFO allocation', () => {
  it('takes from the earliest expiry first', () => {
    const { allocations, shortfall } = allocateFefo([batch('late', 50, 300), batch('soon', 5, 10)], 8, now);
    expect(allocations).toEqual([
      { batchId: 'soon', qty: 5, expiryDate: new Date(now.getTime() + 10 * day) },
      { batchId: 'late', qty: 3, expiryDate: new Date(now.getTime() + 300 * day) },
    ]);
    expect(shortfall).toBe(0);
  });

  it('never allocates an expired batch', () => {
    const { allocations, shortfall, available } = allocateFefo([batch('expired', 100, -1), batch('valid', 4, 30)], 6, now);
    expect(allocations.map((a) => a.batchId)).toEqual(['valid']);
    expect(available).toBe(4);
    expect(shortfall).toBe(2);
  });

  it('reports a shortfall instead of overselling', () => {
    const { shortfall } = allocateFefo([batch('a', 2, 30)], 10, now);
    expect(shortfall).toBe(8);
  });

  it('treats a batch expiring today as still sellable', () => {
    expect(isExpired(new Date('2026-12-17T00:00:00Z'), now)).toBe(false);
    expect(daysUntil(new Date('2026-12-20T00:00:00Z'), now)).toBe(3);
  });
});
