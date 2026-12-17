import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { asyncHandler, badRequest, notFound } from '../lib/errors';
import { authenticate, AuthedRequest, requirePermission, auditCtx } from '../middleware/auth';
import { audit } from '../lib/audit';
import { getConfig } from '../lib/settings';
import { isExpired } from '../services/fefo';
import { recordMovement, stockLevels } from '../services/stock';
import { nextCounter } from '../services/numbering';
import { computeLine } from '../lib/money';

export const purchasingRouter = Router();
purchasingRouter.use(authenticate);

// ---- Suppliers ----
purchasingRouter.get('/suppliers', requirePermission('purchasing.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const suppliers = await prisma.supplier.findMany({ where: { branchId: req.user!.branchId ?? '' }, orderBy: { name: 'asc' } });
  const balances = [];
  for (const s of suppliers) {
    const receipts = await prisma.goodsReceiptItem.aggregate({
      where: { goodsReceipt: { supplierId: s.id } }, _sum: { qty: true },
    });
    const received = await prisma.goodsReceiptItem.findMany({ where: { goodsReceipt: { supplierId: s.id } }, select: { qty: true, unitCostMinor: true } });
    const totalReceived = received.reduce((sum, r) => sum + r.qty * r.unitCostMinor, 0);
    const paid = await prisma.supplierPayment.aggregate({ where: { supplierId: s.id }, _sum: { amountMinor: true } });
    const returns = await prisma.supplierReturn.aggregate({ where: { supplierId: s.id }, _sum: { amountMinor: true } });
    balances.push({ ...s, totalReceivedMinor: totalReceived, paidMinor: paid._sum.amountMinor ?? 0, returnsMinor: returns._sum.amountMinor ?? 0, balanceMinor: totalReceived - (paid._sum.amountMinor ?? 0) - (returns._sum.amountMinor ?? 0), unitsReceived: receipts._sum.qty ?? 0 });
  }
  res.json({ items: balances });
}));

purchasingRouter.post('/suppliers', requirePermission('purchasing.manage'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ name: z.string().min(2), phone: z.string().optional(), email: z.string().email().optional(), taxId: z.string().optional(), address: z.string().optional(), paymentTermsDays: z.number().int().min(0).default(0) }).parse(req.body);
  const supplier = await prisma.supplier.create({ data: { ...body, branchId: req.user!.branchId! } });
  await audit(auditCtx(req), { action: 'supplier.create', entityType: 'Supplier', entityId: supplier.id });
  res.status(201).json(supplier);
}));

purchasingRouter.post('/supplier-payments', requirePermission('purchasing.manage'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ supplierId: z.string(), amountMinor: z.number().int().positive(), method: z.enum(['CASH', 'CARD', 'WALLET', 'INSURANCE', 'TRANSFER', 'OTHER']).default('CASH'), reference: z.string().optional() }).parse(req.body);
  const payment = await prisma.supplierPayment.create({ data: { ...body, branchId: req.user!.branchId!, actorId: req.user!.id } });
  await audit(auditCtx(req), { action: 'supplier.payment', entityType: 'SupplierPayment', entityId: payment.id, after: { amountMinor: body.amountMinor } });
  res.status(201).json(payment);
}));

// ---- Reorder suggestions ----
purchasingRouter.get('/reorder-suggestions', requirePermission('purchasing.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const branchId = req.user!.branchId ?? '';
  const since = new Date(Date.now() - 30 * 86_400_000);
  const products = await prisma.product.findMany({ where: { branchId, isActive: true } });
  const levels = await stockLevels(branchId, products.map((p) => p.id));
  const sold = await prisma.saleItem.groupBy({
    by: ['productId'], where: { sale: { branchId, status: 'COMPLETED', createdAt: { gte: since } } }, _sum: { qty: true },
  });
  const suggestions = products.map((p) => {
    const onHand = levels.get(p.id)?.onHand ?? 0;
    const soldQty = sold.find((s) => s.productId === p.id)?._sum.qty ?? 0;
    const velocityPerDay = soldQty / 30;
    const coverDays = velocityPerDay > 0 ? onHand / velocityPerDay : Infinity;
    const suggested = onHand <= p.minStockLevel || coverDays < 14
      ? Math.max(p.reorderQty, Math.ceil(velocityPerDay * 30) - onHand, p.minStockLevel - onHand + p.reorderQty)
      : 0;
    return { productId: p.id, nameEn: p.nameEn, nameAr: p.nameAr, sku: p.sku, onHand, minStockLevel: p.minStockLevel, sold30d: soldQty, velocityPerDay: Number(velocityPerDay.toFixed(2)), daysOfCover: Number.isFinite(coverDays) ? Math.round(coverDays) : null, suggestedQty: Math.max(0, suggested), costMinor: p.costMinor, supplierCostMinor: p.costMinor * Math.max(0, suggested) };
  }).filter((s) => s.suggestedQty > 0).sort((a, b) => (a.daysOfCover ?? 999) - (b.daysOfCover ?? 999));
  res.json({ items: suggestions });
}));

// ---- Purchase orders ----
purchasingRouter.post('/purchase-orders', requirePermission('purchasing.manage'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({
    supplierId: z.string(), expectedAt: z.coerce.date().optional(), notes: z.string().optional(),
    items: z.array(z.object({ productId: z.string(), qty: z.number().int().positive(), unitCostMinor: z.number().int().min(0), taxPct: z.number().min(0).default(0) })).min(1),
  }).parse(req.body);
  const branchId = req.user!.branchId!;
  const cfg = await getConfig(branchId);
  const supplier = await prisma.supplier.findUnique({ where: { id: body.supplierId } });
  if (!supplier || supplier.branchId !== branchId) throw notFound('Supplier not found');
  const branch = await prisma.branch.findUnique({ where: { id: branchId } });
  const po = await prisma.$transaction(async (tx) => {
    const count = await nextCounter(tx, `po:${branchId}`, 'PurchaseOrder', 'number', '%');
    let subtotal = 0, tax = 0;
    const lines = body.items.map((i) => {
      const line = computeLine({ qty: i.qty, unitPriceMinor: i.unitCostMinor, taxPct: i.taxPct }, false);
      subtotal += line.netMinor; tax += line.taxMinor;
      return { ...i, line };
    });
    return tx.purchaseOrder.create({
      data: {
        branchId, supplierId: body.supplierId, number: `${cfg.numbering.poPrefix}-${branch!.code}-${String(count).padStart(5, '0')}`,
        expectedAt: body.expectedAt ?? null, notes: body.notes ?? null, createdById: req.user!.id,
        subtotalMinor: subtotal, taxMinor: tax, totalMinor: subtotal + tax, currency: cfg.currency,
        items: { create: body.items.map((i) => ({ productId: i.productId, qty: i.qty, unitCostMinor: i.unitCostMinor, taxPct: i.taxPct })) },
      },
      include: { items: true },
    });
  });
  await audit(auditCtx(req), { action: 'purchase_order.create', entityType: 'PurchaseOrder', entityId: po.id, after: { number: po.number, totalMinor: po.totalMinor } });
  res.status(201).json(po);
}));

purchasingRouter.get('/purchase-orders', requirePermission('purchasing.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const q = z.object({ status: z.string().optional(), page: z.coerce.number().default(1), pageSize: z.coerce.number().max(100).default(25) }).parse(req.query);
  const where: any = { branchId: req.user!.branchId ?? '' };
  if (q.status) where.status = q.status;
  const [total, items] = await Promise.all([
    prisma.purchaseOrder.count({ where }),
    prisma.purchaseOrder.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { items: { include: { product: { select: { nameEn: true, sku: true } } } }, receipts: true } }),
  ]);
  res.json({ total, items });
}));

purchasingRouter.post('/purchase-orders/:id/order', requirePermission('purchasing.manage'), asyncHandler(async (req: AuthedRequest, res) => {
  const po = await prisma.purchaseOrder.update({ where: { id: req.params.id }, data: { status: 'ORDERED', orderedAt: new Date() } });
  await audit(auditCtx(req), { action: 'purchase_order.order', entityType: 'PurchaseOrder', entityId: po.id });
  res.json(po);
}));

purchasingRouter.post('/purchase-orders/:id/receive', requirePermission('purchasing.manage'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({
    invoiceNo: z.string().optional(), invoiceTotalMinor: z.number().int().optional(),
    items: z.array(z.object({ purchaseOrderItemId: z.string(), batchNo: z.string().min(1), expiryDate: z.coerce.date(), qty: z.number().int().positive(), unitCostMinor: z.number().int().min(0) })).min(1),
  }).parse(req.body);
  const branchId = req.user!.branchId!;
  const cfg = await getConfig(branchId);
  const po = await prisma.purchaseOrder.findUnique({ where: { id: req.params.id }, include: { items: true } });
  if (!po || po.branchId !== branchId) throw notFound('Purchase order not found');
  for (const item of body.items) {
    if (isExpired(item.expiryDate)) throw badRequest(`Batch ${item.batchNo} is already expired`);
    const poItem = po.items.find((i) => i.id === item.purchaseOrderItemId);
    if (!poItem) throw badRequest('Receipt line does not belong to this order');
    if (poItem.receivedQty + item.qty > poItem.qty) throw badRequest(`Receiving more than ordered for ${poItem.productId}`);
  }
  const branch = await prisma.branch.findUnique({ where: { id: branchId } });
  const receipt = await prisma.$transaction(async (tx) => {
    const count = await nextCounter(tx, `gr:${branchId}`, 'GoodsReceipt', 'number', '%');
    const gr = await tx.goodsReceipt.create({
      data: {
        branchId, supplierId: po.supplierId, purchaseOrderId: po.id, receivedById: req.user!.id,
        number: `${cfg.numbering.receiptPrefix}-${branch!.code}-${String(count).padStart(5, '0')}`,
        invoiceNo: body.invoiceNo ?? null, invoiceTotalMinor: body.invoiceTotalMinor ?? null,
      },
    });
    for (const item of body.items) {
      const poItem = po.items.find((i) => i.id === item.purchaseOrderItemId)!;
      await tx.goodsReceiptItem.create({
        data: { goodsReceiptId: gr.id, purchaseOrderItemId: poItem.id, productId: poItem.productId, batchNo: item.batchNo, expiryDate: item.expiryDate, qty: item.qty, unitCostMinor: item.unitCostMinor, taxPct: poItem.taxPct },
      });
      const batch = await tx.batch.upsert({
        where: { branchId_productId_batchNo_expiryDate: { branchId, productId: poItem.productId, batchNo: item.batchNo, expiryDate: item.expiryDate } },
        create: { branchId, productId: poItem.productId, batchNo: item.batchNo, expiryDate: item.expiryDate, qtyOnHand: item.qty, costMinor: item.unitCostMinor, supplierId: po.supplierId },
        update: { qtyOnHand: { increment: item.qty }, costMinor: item.unitCostMinor },
      });
      await recordMovement(tx, {
        branchId, productId: poItem.productId, batchId: batch.id, type: 'RECEIPT', qtyDelta: item.qty, balanceAfter: batch.qtyOnHand,
        unitCostMinor: item.unitCostMinor, refType: 'GoodsReceipt', refId: gr.id, actorId: req.user!.id,
      });
      const product = await tx.product.findUnique({ where: { id: poItem.productId } });
      if (product?.isControlled) {
        const last = await tx.controlledRegisterEntry.findFirst({ where: { branchId, productId: poItem.productId }, orderBy: { createdAt: 'desc' } });
        await tx.controlledRegisterEntry.create({ data: { branchId, productId: poItem.productId, entryType: 'RECEIPT', qtyIn: item.qty, balanceAfter: (last?.balanceAfter ?? 0) + item.qty, actorId: req.user!.id, notes: `Goods receipt ${gr.number}` } });
      }
      await tx.purchaseOrderItem.update({ where: { id: poItem.id }, data: { receivedQty: { increment: item.qty } } });
      await tx.product.update({ where: { id: poItem.productId }, data: { costMinor: item.unitCostMinor } });
    }
    const refreshed = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: po.id } });
    const status = refreshed.every((i) => i.receivedQty >= i.qty) ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
    await tx.purchaseOrder.update({ where: { id: po.id }, data: { status: status as any } });
    return gr;
  }, { timeout: 20000 });
  await audit(auditCtx(req), { action: 'goods_receipt.create', entityType: 'GoodsReceipt', entityId: receipt.id, after: { number: receipt.number, lines: body.items.length } });
  res.status(201).json(receipt);
}));
