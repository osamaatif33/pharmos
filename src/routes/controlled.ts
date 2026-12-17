import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { asyncHandler } from '../lib/errors';
import { authenticate, AuthedRequest, requirePermission } from '../middleware/auth';

/**
 * Controlled-substance register. Entries are written only by the sale/receipt
 * flows and are never updated or deleted: the register is append-only.
 */
export const controlledRouter = Router();
controlledRouter.use(authenticate);

controlledRouter.get('/register', requirePermission('controlled.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const q = z.object({ productId: z.string().optional(), from: z.string().optional(), to: z.string().optional(), page: z.coerce.number().default(1), pageSize: z.coerce.number().max(200).default(100) }).parse(req.query);
  const where: any = { branchId: req.user!.branchId ?? '' };
  if (q.productId) where.productId = q.productId;
  if (q.from || q.to) where.createdAt = { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) };
  const [total, items] = await Promise.all([
    prisma.controlledRegisterEntry.count({ where }),
    prisma.controlledRegisterEntry.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { product: { select: { nameEn: true, nameAr: true, controlledSchedule: true } } } }),
  ]);
  res.json({ total, items });
}));

controlledRouter.get('/balances', requirePermission('controlled.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const products = await prisma.product.findMany({ where: { branchId: req.user!.branchId ?? '', isControlled: true } });
  const balances = [];
  for (const p of products) {
    const last = await prisma.controlledRegisterEntry.findFirst({ where: { branchId: req.user!.branchId ?? '', productId: p.id }, orderBy: { createdAt: 'desc' } });
    const onHand = await prisma.batch.aggregate({ where: { branchId: req.user!.branchId ?? '', productId: p.id }, _sum: { qtyOnHand: true } });
    balances.push({ productId: p.id, nameEn: p.nameEn, nameAr: p.nameAr, schedule: p.controlledSchedule, registerBalance: last?.balanceAfter ?? 0, physicalStock: onHand._sum.qtyOnHand ?? 0 });
  }
  res.json({ items: balances });
}));
