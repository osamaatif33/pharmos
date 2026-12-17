import { prisma } from '../db';
import { startOfDay } from './fefo';

export interface Level { productId: string; onHand: number; expired: number; }

export async function stockLevels(branchId: string, productIds: string[]): Promise<Map<string, Level>> {
  const out = new Map<string, Level>();
  if (productIds.length === 0) return out;
  const batches = await prisma.batch.findMany({
    where: { branchId, productId: { in: productIds }, qtyOnHand: { gt: 0 } },
    select: { productId: true, qtyOnHand: true, expiryDate: true },
  });
  const today = startOfDay(new Date()).getTime();
  for (const id of productIds) out.set(id, { productId: id, onHand: 0, expired: 0 });
  for (const b of batches) {
    const lvl = out.get(b.productId)!;
    if (startOfDay(b.expiryDate).getTime() < today) lvl.expired += b.qtyOnHand;
    else lvl.onHand += b.qtyOnHand;
  }
  return out;
}

export async function availableQty(branchId: string, productId: string): Promise<number> {
  const levels = await stockLevels(branchId, [productId]);
  return levels.get(productId)?.onHand ?? 0;
}

/** Movement ledger is append-only: every quantity change writes a row. */
export async function recordMovement(tx: any, data: {
  branchId: string; productId: string; batchId?: string | null; type: any; qtyDelta: number;
  balanceAfter: number; unitCostMinor?: number | null; reason?: string | null; refType?: string | null;
  refId?: string | null; actorId?: string | null;
}) {
  return tx.stockMovement.create({ data });
}
