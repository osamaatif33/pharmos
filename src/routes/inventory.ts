import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { asyncHandler, badRequest, notFound } from '../lib/errors';
import { authenticate, AuthedRequest, requirePermission, auditCtx } from '../middleware/auth';
import { audit } from '../lib/audit';
import { getConfig } from '../lib/settings';
import { daysUntil, isExpired } from '../services/fefo';
import { recordMovement, stockLevels } from '../services/stock';

export const inventoryRouter = Router();
inventoryRouter.use(authenticate);

inventoryRouter.get('/batches', requirePermission('inventory.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const q = z.object({ productId: z.string().optional(), expiringInDays: z.coerce.number().optional(), includeExpired: z.coerce.boolean().default(true), page: z.coerce.number().default(1), pageSize: z.coerce.number().max(200).default(50) }).parse(req.query);
  const where: any = { branchId: req.user!.branchId ?? '', qtyOnHand: { gt: 0 } };
  if (q.productId) where.productId = q.productId;
  if (q.expiringInDays) {
    where.expiryDate = { lte: new Date(Date.now() + q.expiringInDays * 86_400_000) };
  }
  const batches = await prisma.batch.findMany({
    where, include: { product: { select: { id: true, nameEn: true, nameAr: true, sku: true, barcode: true } } },
    orderBy: { expiryDate: 'asc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize,
  });
  res.json({ items: batches.map((b) => ({ ...b, daysToExpiry: daysUntil(b.expiryDate), expired: isExpired(b.expiryDate) })) });
}));

inventoryRouter.post('/receive', requirePermission('inventory.write'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({
    productId: z.string(), batchNo: z.string().min(1), expiryDate: z.coerce.date(), qty: z.number().int().positive(),
    costMinor: z.number().int().min(0), supplierId: z.string().optional().nullable(), note: z.string().optional(),
  }).parse(req.body);
  const branchId = req.user!.branchId!;
  const product = await prisma.product.findUnique({ where: { id: body.productId } });
  if (!product) throw notFound('Product not found');
  if (isExpired(body.expiryDate)) throw badRequest('Cannot receive a batch that is already expired');
  const result = await prisma.$transaction(async (tx) => {
    const batch = await tx.batch.upsert({
      where: { branchId_productId_batchNo_expiryDate: { branchId, productId: body.productId, batchNo: body.batchNo, expiryDate: body.expiryDate } },
      create: { branchId, productId: body.productId, batchNo: body.batchNo, expiryDate: body.expiryDate, qtyOnHand: body.qty, costMinor: body.costMinor, supplierId: body.supplierId ?? null },
      update: { qtyOnHand: { increment: body.qty }, costMinor: body.costMinor },
    });
    await recordMovement(tx, {
      branchId, productId: body.productId, batchId: batch.id, type: 'RECEIPT', qtyDelta: body.qty,
      balanceAfter: batch.qtyOnHand, unitCostMinor: body.costMinor, reason: body.note ?? 'Manual receipt', actorId: req.user!.id,
    });
    if (product.isControlled) {
      const last = await tx.controlledRegisterEntry.findFirst({ where: { branchId, productId: product.id }, orderBy: { createdAt: 'desc' } });
      await tx.controlledRegisterEntry.create({
        data: { branchId, productId: product.id, entryType: 'RECEIPT', qtyIn: body.qty, balanceAfter: (last?.balanceAfter ?? 0) + body.qty, actorId: req.user!.id, notes: `Batch ${body.batchNo}` },
      });
    }
    return batch;
  });
  await audit(auditCtx(req), { action: 'inventory.receive', entityType: 'Batch', entityId: result.id, after: { productId: body.productId, qty: body.qty, expiryDate: body.expiryDate } });
  res.status(201).json(result);
}));

inventoryRouter.post('/adjust', requirePermission('inventory.adjust'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({
    batchId: z.string(), qtyDelta: z.number().int().refine((v) => v !== 0, 'Quantity change cannot be zero'),
    reason: z.enum(['COUNT_CORRECTION', 'DAMAGE', 'EXPIRY', 'THEFT', 'SUPPLIER_ERROR', 'OTHER']),
    note: z.string().optional(),
  }).parse(req.body);
  const branchId = req.user!.branchId!;
  const batch = await prisma.batch.findUnique({ where: { id: body.batchId }, include: { product: true } });
  if (!batch || batch.branchId !== branchId) throw notFound('Batch not found');
  const nextQty = batch.qtyOnHand + body.qtyDelta;
  if (nextQty < 0) throw badRequest(`Adjustment would make stock negative (current ${batch.qtyOnHand})`);
  const updated = await prisma.$transaction(async (tx) => {
    const b = await tx.batch.update({ where: { id: batch.id }, data: { qtyOnHand: nextQty } });
    await recordMovement(tx, {
      branchId, productId: batch.productId, batchId: batch.id, type: 'ADJUSTMENT', qtyDelta: body.qtyDelta,
      balanceAfter: b.qtyOnHand, reason: `${body.reason}${body.note ? ': ' + body.note : ''}`, actorId: req.user!.id,
    });
    return b;
  });
  await audit(auditCtx(req), { action: 'inventory.adjust', entityType: 'Batch', entityId: batch.id, before: { qtyOnHand: batch.qtyOnHand }, after: { qtyOnHand: updated.qtyOnHand, reason: body.reason } });
  res.json(updated);
}));

inventoryRouter.post('/write-off', requirePermission('inventory.adjust'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({
    batchId: z.string(), qty: z.number().int().positive(),
    reason: z.enum(['EXPIRED', 'DAMAGED', 'RECALLED', 'LOST', 'OTHER']), note: z.string().optional(),
  }).parse(req.body);
  const branchId = req.user!.branchId!;
  const batch = await prisma.batch.findUnique({ where: { id: body.batchId }, include: { product: true } });
  if (!batch || batch.branchId !== branchId) throw notFound('Batch not found');
  if (batch.qtyOnHand < body.qty) throw badRequest(`Only ${batch.qtyOnHand} on hand in this batch`);
  const updated = await prisma.$transaction(async (tx) => {
    const b = await tx.batch.update({ where: { id: batch.id }, data: { qtyOnHand: { decrement: body.qty } } });
    await recordMovement(tx, {
      branchId, productId: batch.productId, batchId: batch.id, type: 'WRITE_OFF', qtyDelta: -body.qty,
      balanceAfter: b.qtyOnHand, unitCostMinor: batch.costMinor, reason: `${body.reason}${body.note ? ': ' + body.note : ''}`, actorId: req.user!.id,
    });
    return b;
  });
  await audit(auditCtx(req), { action: 'inventory.write_off', entityType: 'Batch', entityId: batch.id, after: { qty: body.qty, reason: body.reason, valueMinor: batch.costMinor * body.qty } });
  res.json({ batch: updated, lossMinor: batch.costMinor * body.qty });
}));

inventoryRouter.post('/supplier-return', requirePermission('inventory.write'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ batchId: z.string(), qty: z.number().int().positive(), reason: z.string().min(3) }).parse(req.body);
  const branchId = req.user!.branchId!;
  const batch = await prisma.batch.findUnique({ where: { id: body.batchId } });
  if (!batch || batch.branchId !== branchId) throw notFound('Batch not found');
  if (!batch.supplierId) throw badRequest('This batch has no supplier recorded');
  if (batch.qtyOnHand < body.qty) throw badRequest(`Only ${batch.qtyOnHand} on hand`);
  const ret = await prisma.$transaction(async (tx) => {
    const b = await tx.batch.update({ where: { id: batch.id }, data: { qtyOnHand: { decrement: body.qty } } });
    await recordMovement(tx, { branchId, productId: batch.productId, batchId: batch.id, type: 'SUPPLIER_RETURN', qtyDelta: -body.qty, balanceAfter: b.qtyOnHand, reason: body.reason, actorId: req.user!.id });
    return tx.supplierReturn.create({ data: { branchId, supplierId: batch.supplierId!, batchId: batch.id, productId: batch.productId, qty: body.qty, reason: body.reason, amountMinor: batch.costMinor * body.qty, actorId: req.user!.id } });
  });
  await audit(auditCtx(req), { action: 'inventory.supplier_return', entityType: 'SupplierReturn', entityId: ret.id, after: ret });
  res.status(201).json(ret);
}));

inventoryRouter.get('/alerts', requirePermission('inventory.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const branchId = req.user!.branchId ?? '';
  const cfg = await getConfig(branchId);
  const [products, batches] = await Promise.all([
    prisma.product.findMany({ where: { branchId, isActive: true }, select: { id: true, nameEn: true, nameAr: true, sku: true, minStockLevel: true, reorderQty: true } }),
    prisma.batch.findMany({ where: { branchId, qtyOnHand: { gt: 0 } }, include: { product: { select: { id: true, nameEn: true, nameAr: true, sku: true } } } }),
  ]);
  const levels = await stockLevels(branchId, products.map((p) => p.id));
  const lowStock = products
    .map((p) => ({ ...p, onHand: levels.get(p.id)?.onHand ?? 0 }))
    .filter((p) => p.onHand <= p.minStockLevel)
    .map((p) => ({ ...p, suggestedReorder: Math.max(p.reorderQty, p.minStockLevel * 2 - p.onHand) }));
  const expired = batches.filter((b) => isExpired(b.expiryDate)).map((b) => ({ ...b, daysToExpiry: daysUntil(b.expiryDate) }));
  const nearExpiry: Record<string, any[]> = {};
  for (const d of cfg.expiryAlertDays) nearExpiry[`${d}d`] = [];
  for (const b of batches) {
    const days = daysUntil(b.expiryDate);
    if (days < 0) continue;
    for (const d of cfg.expiryAlertDays) if (days <= d) { nearExpiry[`${d}d`].push({ ...b, daysToExpiry: days }); break; }
  }
  res.json({ lowStock, expired, nearExpiry, generatedAt: new Date().toISOString() });
}));

inventoryRouter.get('/movements', requirePermission('inventory.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const q = z.object({ productId: z.string().optional(), type: z.string().optional(), page: z.coerce.number().default(1), pageSize: z.coerce.number().max(200).default(50) }).parse(req.query);
  const where: any = { branchId: req.user!.branchId ?? '' };
  if (q.productId) where.productId = q.productId;
  if (q.type) where.type = q.type;
  const [total, items] = await Promise.all([
    prisma.stockMovement.count({ where }),
    prisma.stockMovement.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { product: { select: { nameEn: true, nameAr: true, sku: true } } } }),
  ]);
  res.json({ total, items });
}));

// ---- Stock counts ----
inventoryRouter.post('/counts', requirePermission('inventory.adjust'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ productIds: z.array(z.string()).optional(), notes: z.string().optional() }).parse(req.body ?? {});
  const branchId = req.user!.branchId!;
  const batches = await prisma.batch.findMany({
    where: { branchId, qtyOnHand: { gt: 0 }, ...(body.productIds?.length ? { productId: { in: body.productIds } } : {}) },
  });
  const count = await prisma.stockCount.create({
    data: {
      branchId, startedById: req.user!.id, notes: body.notes ?? null,
      lines: { create: batches.map((b) => ({ productId: b.productId, batchId: b.id, systemQty: b.qtyOnHand, countedQty: b.qtyOnHand, variance: 0 })) },
    },
    include: { lines: true },
  });
  res.status(201).json(count);
}));

inventoryRouter.get('/counts/:id', requirePermission('inventory.read'), asyncHandler(async (req, res) => {
  const count = await prisma.stockCount.findUnique({ where: { id: req.params.id }, include: { lines: { include: { product: { select: { nameEn: true, nameAr: true, sku: true } } } } } });
  if (!count) throw notFound('Stock count not found');
  res.json(count);
}));

inventoryRouter.patch('/counts/:id/lines', requirePermission('inventory.adjust'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ lines: z.array(z.object({ id: z.string(), countedQty: z.number().int().min(0) })) }).parse(req.body);
  const count = await prisma.stockCount.findUnique({ where: { id: req.params.id }, include: { lines: true } });
  if (!count) throw notFound('Stock count not found');
  if (count.status !== 'OPEN') throw badRequest('This count is closed');
  await prisma.$transaction(body.lines.map((l) => {
    const line = count.lines.find((x) => x.id === l.id);
    if (!line) return prisma.stockCountLine.update({ where: { id: l.id }, data: {} });
    return prisma.stockCountLine.update({ where: { id: l.id }, data: { countedQty: l.countedQty, variance: l.countedQty - line.systemQty } });
  }));
  res.json(await prisma.stockCount.findUnique({ where: { id: count.id }, include: { lines: true } }));
}));

inventoryRouter.post('/counts/:id/close', requirePermission('inventory.adjust'), asyncHandler(async (req: AuthedRequest, res) => {
  const count = await prisma.stockCount.findUnique({ where: { id: req.params.id }, include: { lines: true } });
  if (!count) throw notFound('Stock count not found');
  if (count.status !== 'OPEN') throw badRequest('This count is already closed');
  await prisma.$transaction(async (tx) => {
    for (const line of count.lines) {
      if (!line.batchId || line.variance === 0) continue;
      const b = await tx.batch.update({ where: { id: line.batchId }, data: { qtyOnHand: line.countedQty } });
      await recordMovement(tx, {
        branchId: count.branchId, productId: line.productId, batchId: line.batchId, type: 'STOCK_COUNT',
        qtyDelta: line.variance, balanceAfter: b.qtyOnHand, reason: `Stock count ${count.id}`, refType: 'StockCount', refId: count.id, actorId: req.user!.id,
      });
    }
    await tx.stockCount.update({ where: { id: count.id }, data: { status: 'CLOSED', closedAt: new Date() } });
  });
  await audit(auditCtx(req), { action: 'inventory.count_closed', entityType: 'StockCount', entityId: count.id, after: { variances: count.lines.filter((l) => l.variance !== 0).length } });
  res.json({ ok: true });
}));

// ---- Branch-to-branch transfers ----
inventoryRouter.post('/transfers', requirePermission('inventory.write'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({
    toBranchId: z.string(),
    note: z.string().optional(),
    items: z.array(z.object({ batchId: z.string(), qty: z.number().int().positive() })).min(1),
  }).parse(req.body);
  const fromBranchId = req.user!.branchId!;
  if (body.toBranchId === fromBranchId) throw badRequest('Choose a different destination branch');
  const target = await prisma.branch.findUnique({ where: { id: body.toBranchId } });
  if (!target) throw notFound('Destination branch not found');
  if (req.user!.role !== 'OWNER') throw badRequest('Only the owner can move stock between branches');

  const result = await prisma.$transaction(async (tx) => {
    const count = await tx.stockTransfer.count();
    const transfer = await tx.stockTransfer.create({
      data: { number: `TR-${String(count + 1).padStart(6, '0')}`, fromBranchId, toBranchId: body.toBranchId, note: body.note ?? null, actorId: req.user!.id },
    });
    for (const line of body.items) {
      const batch = await tx.batch.findUnique({ where: { id: line.batchId } });
      if (!batch || batch.branchId !== fromBranchId) throw notFound('Batch not found in your branch');
      if (batch.qtyOnHand < line.qty) throw badRequest(`Only ${batch.qtyOnHand} of ${batch.batchNo} available`);
      if (isExpired(batch.expiryDate)) throw badRequest(`Batch ${batch.batchNo} is expired and cannot be transferred`);

      const updatedFrom = await tx.batch.update({ where: { id: batch.id }, data: { qtyOnHand: { decrement: line.qty } } });
      await recordMovement(tx, {
        branchId: fromBranchId, productId: batch.productId, batchId: batch.id, type: 'TRANSFER_OUT', qtyDelta: -line.qty,
        balanceAfter: updatedFrom.qtyOnHand, unitCostMinor: batch.costMinor, refType: 'StockTransfer', refId: transfer.id, actorId: req.user!.id,
      });

      const targetBatch = await tx.batch.upsert({
        where: { branchId_productId_batchNo_expiryDate: { branchId: body.toBranchId, productId: batch.productId, batchNo: batch.batchNo, expiryDate: batch.expiryDate } },
        create: { branchId: body.toBranchId, productId: batch.productId, batchNo: batch.batchNo, expiryDate: batch.expiryDate, qtyOnHand: line.qty, costMinor: batch.costMinor, supplierId: batch.supplierId },
        update: { qtyOnHand: { increment: line.qty } },
      });
      await recordMovement(tx, {
        branchId: body.toBranchId, productId: batch.productId, batchId: targetBatch.id, type: 'TRANSFER_IN', qtyDelta: line.qty,
        balanceAfter: targetBatch.qtyOnHand, unitCostMinor: batch.costMinor, refType: 'StockTransfer', refId: transfer.id, actorId: req.user!.id,
      });
      await tx.stockTransferItem.create({
        data: { stockTransferId: transfer.id, productId: batch.productId, batchNo: batch.batchNo, expiryDate: batch.expiryDate, qty: line.qty, unitCostMinor: batch.costMinor },
      });
    }
    return transfer;
  });
  await audit(auditCtx(req), { action: 'inventory.transfer', entityType: 'StockTransfer', entityId: result.id, after: { to: body.toBranchId, lines: body.items.length } });
  res.status(201).json(result);
}));

inventoryRouter.get('/transfers', requirePermission('inventory.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const branchId = req.user!.branchId ?? '';
  const items = await prisma.stockTransfer.findMany({
    where: { OR: [{ fromBranchId: branchId }, { toBranchId: branchId }] },
    orderBy: { createdAt: 'desc' }, take: 50, include: { items: true },
  });
  res.json({ items });
}));
