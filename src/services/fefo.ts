export interface FefoBatch {
  id: string;
  qtyOnHand: number;
  expiryDate: Date;
  receivedAt?: Date;
  batchNo?: string;
}

export interface Allocation { batchId: string; qty: number; expiryDate: Date; }

export function startOfDay(d: Date): Date {
  const c = new Date(d);
  c.setHours(0, 0, 0, 0);
  return c;
}

export function isExpired(expiryDate: Date, now = new Date()): boolean {
  return startOfDay(expiryDate).getTime() < startOfDay(now).getTime();
}

/**
 * First-Expired-First-Out allocation.
 * Expired batches are never allocated, and a shortfall is reported instead of
 * silently overselling stock.
 */
export function allocateFefo(batches: FefoBatch[], qty: number, now = new Date()): { allocations: Allocation[]; shortfall: number; available: number } {
  const usable = batches
    .filter((b) => b.qtyOnHand > 0 && !isExpired(b.expiryDate, now))
    .sort((a, b) => {
      const t = a.expiryDate.getTime() - b.expiryDate.getTime();
      if (t !== 0) return t;
      return (a.receivedAt?.getTime() ?? 0) - (b.receivedAt?.getTime() ?? 0);
    });
  const available = usable.reduce((s, b) => s + b.qtyOnHand, 0);
  let remaining = qty;
  const allocations: Allocation[] = [];
  for (const b of usable) {
    if (remaining <= 0) break;
    const take = Math.min(b.qtyOnHand, remaining);
    allocations.push({ batchId: b.id, qty: take, expiryDate: b.expiryDate });
    remaining -= take;
  }
  return { allocations, shortfall: Math.max(0, remaining), available };
}

export function daysUntil(date: Date, now = new Date()): number {
  return Math.floor((startOfDay(date).getTime() - startOfDay(now).getTime()) / 86_400_000);
}
