import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { asyncHandler, badRequest, forbidden, notFound } from '../lib/errors';
import { authenticate, AuthedRequest, requirePermission, auditCtx } from '../middleware/auth';
import { audit } from '../lib/audit';
import { getConfig } from '../lib/settings';
import { allocateFefo } from '../services/fefo';
import { priceCart, taxPctFor } from '../services/pricing';
import { checkSafety, hasBlockingWarning, SafetyWarning } from '../services/safety';
import { insuranceSplit, roundHalfUp } from '../lib/money';
import { recordMovement } from '../services/stock';
import { nextCounter } from '../services/numbering';

export const salesRouter = Router();
salesRouter.use(authenticate);

const itemSchema = z.object({
  productId: z.string(),
  qty: z.number().int().positive(),
  unitPriceMinor: z.number().int().min(0).optional(),
  discountMinor: z.number().int().min(0).default(0),
  dosesPerDay: z.number().min(0).optional(),
});

async function buildLines(branchId: string, items: z.infer<typeof itemSchema>[]) {
  const products = await prisma.product.findMany({ where: { id: { in: items.map((i) => i.productId) }, branchId } });
  if (products.length !== new Set(items.map((i) => i.productId)).size) throw badRequest('One or more products were not found in this branch');
  return items.map((i) => {
    const p = products.find((x) => x.id === i.productId)!;
    if (!p.isActive) throw badRequest(`${p.nameEn} is not available for sale`);
    return {
      productId: p.id,
      nameSnapshot: p.nameAr && p.nameAr.length > 0 ? `${p.nameEn} / ${p.nameAr}` : p.nameEn,
      qty: i.qty,
      unitPriceMinor: i.unitPriceMinor ?? p.priceMinor,
      discountMinor: i.discountMinor ?? 0,
      unitCostMinor: p.costMinor,
      product: p,
      dosesPerDay: i.dosesPerDay,
    };
  });
}

salesRouter.post('/check', requirePermission('pos.sell'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ items: z.array(itemSchema).min(1), patientId: z.string().optional() }).parse(req.body);
  const cfg = await getConfig(req.user!.branchId);
  const lines = await buildLines(req.user!.branchId!, body.items);
  const allergies = body.patientId ? await prisma.patientAllergy.findMany({ where: { patientId: body.patientId } }) : [];
  const warnings: SafetyWarning[] = cfg.safety.enabled
    ? await checkSafety({
        config: cfg,
        allergies: allergies.map((a) => ({ substance: a.substance, severity: a.severity as any })),
        lines: lines.map((l) => ({
          productId: l.productId, name: l.nameSnapshot, activeIngredient: l.product.activeIngredient,
          drugClass: l.product.drugClass, qty: l.qty, dosesPerDay: l.dosesPerDay,
          strengthAmount: l.product.strength ? Number(String(l.product.strength).replace(/[^0-9.]/g, '')) || 0 : 0,
        })),
      })
    : [];
  res.json({ warnings, blocking: hasBlockingWarning(warnings, cfg) });
}));

salesRouter.post('/', requirePermission('pos.sell'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({
    items: z.array(itemSchema).min(1),
    patientId: z.string().optional().nullable(),
    prescriptionId: z.string().optional().nullable(),
    insuranceProviderId: z.string().optional().nullable(),
    coveragePct: z.number().min(0).max(100).optional(),
    cartDiscountMinor: z.number().int().min(0).default(0),
    taxInclusive: z.boolean().optional(),
    payments: z.array(z.object({ method: z.enum(['CASH', 'CARD', 'WALLET', 'INSURANCE', 'TRANSFER', 'OTHER']), amountMinor: z.number().int(), reference: z.string().optional() })).default([]),
    delivery: z.object({ address: z.string().min(3), phone: z.string().optional(), feeMinor: z.number().int().min(0).default(0), notes: z.string().optional() }).optional(),
    overrides: z.array(z.object({ warningType: z.string(), warningCode: z.string(), message: z.string(), reason: z.string().min(3) })).default([]),
    notes: z.string().optional(),
  }).parse(req.body);

  const branchId = req.user!.branchId!;
  const cfg = await getConfig(branchId);
  const lines = await buildLines(branchId, body.items);

  const rxProducts = lines.filter((l) => l.product.isPrescription);
  let prescription: any = null;
  if (rxProducts.length > 0) {
    if (!body.prescriptionId) throw badRequest('This sale contains prescription-only items. A verified prescription is required.');
    prescription = await prisma.prescription.findUnique({ where: { id: body.prescriptionId }, include: { items: true } });
    if (!prescription) throw badRequest('Prescription not found');
    if (!['VERIFIED', 'PARTIALLY_DISPENSED'].includes(prescription.status)) {
      throw badRequest(`Prescription is ${prescription.status.replace(/_/g, ' ').toLowerCase()}; a pharmacist must verify it before dispensing.`);
    }
    if (prescription.expiresAt && prescription.expiresAt < new Date()) throw badRequest('This prescription has expired');
    for (const l of rxProducts) {
      const rxItem = prescription.items.find((ri: any) => ri.productId === l.productId);
      if (!rxItem) throw badRequest(`${l.nameSnapshot} is not on this prescription`);
      const remaining = rxItem.prescribedQty - rxItem.dispensedQty;
      if (l.qty > remaining) throw badRequest(`Only ${remaining} of ${l.nameSnapshot} remain on this prescription`);
    }
  }

  const controlled = lines.filter((l) => l.product.isControlled);
  if (controlled.length > 0 && cfg.controlled.enabled) {
    if (cfg.controlled.pharmacistOnly && req.user!.role !== 'PHARMACIST' && req.user!.role !== 'OWNER') {
      throw forbidden('Controlled substances can only be dispensed by a pharmacist');
    }
    if (cfg.controlled.requirePatientId && !body.patientId) throw badRequest('A patient record is required for controlled substances');
    if (cfg.controlled.requireRxNumber && !prescription) throw badRequest('A prescription number is required for controlled substances');
  }

  const allergies = body.patientId ? await prisma.patientAllergy.findMany({ where: { patientId: body.patientId } }) : [];
  const warnings = cfg.safety.enabled
    ? await checkSafety({
        config: cfg,
        allergies: allergies.map((a) => ({ substance: a.substance, severity: a.severity as any })),
        lines: lines.map((l) => ({
          productId: l.productId, name: l.nameSnapshot, activeIngredient: l.product.activeIngredient,
          drugClass: l.product.drugClass, qty: l.qty, dosesPerDay: l.dosesPerDay,
          strengthAmount: l.product.strength ? Number(String(l.product.strength).replace(/[^0-9.]/g, '')) || 0 : 0,
        })),
      })
    : [];
  if (hasBlockingWarning(warnings, cfg)) {
    const blocking = warnings.filter((w) => w.severity === 'MAJOR' || w.severity === 'CONTRAINDICATED' || w.type === 'ALLERGY');
    const missing = blocking.filter((w) => !body.overrides.some((o) => o.warningCode === w.code));
    if (missing.length > 0) {
      return res.status(409).json({
        error: { code: 'SAFETY_WARNING', message: 'This sale needs a pharmacist review before it can be completed.', details: { warnings: blocking, needsOverride: missing } },
      });
    }
    if (cfg.safety.requirePharmacistOverride && req.user!.role !== 'PHARMACIST' && req.user!.role !== 'OWNER') {
      throw forbidden('A pharmacist must approve this override');
    }
  }

  const priced = priceCart(
    lines.map((l) => ({
      productId: l.productId, nameSnapshot: l.nameSnapshot, qty: l.qty, unitPriceMinor: l.unitPriceMinor,
      discountMinor: l.discountMinor, taxPct: taxPctFor(cfg, l.product), unitCostMinor: l.unitCostMinor,
    })),
    cfg, body.cartDiscountMinor, body.taxInclusive,
  );
  const totalMinor = priced.totalMinor;
  let coveredMinor = 0;
  if (body.insuranceProviderId) {
    const provider = await prisma.insuranceProvider.findUnique({ where: { id: body.insuranceProviderId } });
    if (!provider) throw badRequest('Insurance provider not found');
    coveredMinor = insuranceSplit(totalMinor, body.coveragePct ?? provider.copayPct).coveredMinor;
  }
  const copay = totalMinor - coveredMinor;
  const payments: { method: string; amountMinor: number; reference?: string }[] = [...body.payments];
  if (coveredMinor > 0) payments.push({ method: 'INSURANCE', amountMinor: coveredMinor, reference: body.insuranceProviderId ?? undefined });
  const paid = payments.reduce((s, p) => s + p.amountMinor, 0);
  if (paid < copay) throw badRequest(`Payment is short by ${copay - paid}`);

  const branch = await prisma.branch.findUnique({ where: { id: branchId } });
  if (!branch) throw badRequest('Branch not configured');

  const sale = await prisma.$transaction(async (tx) => {
    const count = await nextCounter(tx, `sale:${branchId}`, 'Sale', 'number', '%');
    const number = `${cfg.numbering.salePrefix}-${branch.code}-${String(count).padStart(6, '0')}`;
    const created = await tx.sale.create({
      data: {
        branchId, number, cashierId: req.user!.id, patientId: body.patientId ?? null,
        prescriptionId: body.prescriptionId ?? null, insuranceProviderId: body.insuranceProviderId ?? null,
        subtotalMinor: priced.subtotalMinor, discountMinor: priced.discountMinor, taxMinor: priced.taxMinor,
        totalMinor, insuranceCoveredMinor: coveredMinor, patientCopayMinor: copay, costMinor: priced.costMinor,
        currency: cfg.currency, taxInclusive: priced.inclusive, notes: body.notes ?? null,
      },
    });

    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const p = priced.items[i];
      const batches = await tx.batch.findMany({ where: { branchId, productId: l.productId, qtyOnHand: { gt: 0 } }, orderBy: { expiryDate: 'asc' } });
      const { allocations, shortfall } = allocateFefo(batches, l.qty);
      if (shortfall > 0) throw badRequest(`Not enough unexpired stock for ${l.nameSnapshot} (short by ${shortfall})`);
      const saleItem = await tx.saleItem.create({
        data: {
          saleId: created.id, productId: l.productId, nameSnapshot: l.nameSnapshot, qty: l.qty,
          unitPriceMinor: l.unitPriceMinor, discountMinor: p.discountMinor, taxPct: p.taxPct,
          taxMinor: p.taxMinor, lineTotalMinor: p.totalMinor, unitCostMinor: l.unitCostMinor,
        },
      });
      for (const alloc of allocations) {
        const batch = batches.find((b) => b.id === alloc.batchId)!;
        const updated = await tx.batch.update({ where: { id: batch.id }, data: { qtyOnHand: { decrement: alloc.qty } } });
        await tx.saleItemBatch.create({ data: { saleItemId: saleItem.id, batchId: batch.id, qty: alloc.qty, unitCostMinor: batch.costMinor } });
        await recordMovement(tx, {
          branchId, productId: l.productId, batchId: batch.id, type: 'SALE', qtyDelta: -alloc.qty,
          balanceAfter: updated.qtyOnHand, unitCostMinor: batch.costMinor, refType: 'Sale', refId: created.id, actorId: req.user!.id,
        });
      }
      if (l.product.isControlled) {
        const last = await tx.controlledRegisterEntry.findFirst({ where: { branchId, productId: l.productId }, orderBy: { createdAt: 'desc' } });
        await tx.controlledRegisterEntry.create({
          data: {
            branchId, productId: l.productId, entryType: 'DISPENSE', qtyOut: l.qty,
            balanceAfter: (last?.balanceAfter ?? 0) - l.qty, rxNumber: prescription?.rxNumber ?? null,
            patientId: body.patientId ?? null, saleId: created.id, actorId: req.user!.id,
          },
        });
      }
    }

    for (const pay of payments) {
      if (pay.amountMinor <= 0) continue;
      await tx.payment.create({ data: { saleId: created.id, method: pay.method as any, amountMinor: pay.amountMinor, reference: pay.reference ?? null } });
    }

    for (const o of body.overrides) {
      await tx.safetyOverride.create({
        data: { saleId: created.id, warningType: o.warningType, warningCode: o.warningCode, message: o.message, reason: o.reason, approvedById: req.user!.id },
      });
    }

    if (body.delivery) {
      await tx.delivery.create({
        data: { saleId: created.id, address: body.delivery.address, phone: body.delivery.phone ?? null, feeMinor: body.delivery.feeMinor, notes: body.delivery.notes ?? null },
      });
    }

    if (prescription) {
      for (const l of rxProducts) {
        const rxItem = prescription.items.find((ri: any) => ri.productId === l.productId);
        await tx.prescriptionItem.update({ where: { id: rxItem.id }, data: { dispensedQty: { increment: l.qty } } });
      }
      const refreshed = await tx.prescriptionItem.findMany({ where: { prescriptionId: prescription.id } });
      const fully = refreshed.every((ri) => ri.dispensedQty >= ri.prescribedQty);
      const any = refreshed.some((ri) => ri.dispensedQty > 0);
      const status = fully ? 'DISPENSED' : any ? 'PARTIALLY_DISPENSED' : prescription.status;
      if (status !== prescription.status) {
        await tx.prescription.update({ where: { id: prescription.id }, data: { status: status as any } });
        await tx.prescriptionEvent.create({ data: { prescriptionId: prescription.id, status: status as any, actorId: req.user!.id, note: `Dispensed on sale ${number}` } });
      }
    }

    if (body.patientId && cfg.loyalty.enabled) {
      const points = Math.floor((totalMinor / Math.pow(10, cfg.currencyExponent)) * cfg.loyalty.pointsPerCurrencyUnit);
      if (points > 0) {
        await tx.patient.update({ where: { id: body.patientId }, data: { loyaltyPoints: { increment: points } } });
        await tx.loyaltyTransaction.create({ data: { patientId: body.patientId, points, type: 'EARN', refType: 'Sale', refId: created.id } });
      }
    }

    return created;
  }, { timeout: 20000 });

  await audit(auditCtx(req), { action: 'sale.complete', entityType: 'Sale', entityId: sale.id, after: { number: sale.number, totalMinor, items: lines.length } });

  const full = await prisma.sale.findUnique({
    where: { id: sale.id },
    include: { items: true, payments: true, delivery: true, patient: { select: { id: true, fullName: true, loyaltyPoints: true } } },
  });
  res.status(201).json({
    sale: full, warnings, changeMinor: Math.max(0, paid - copay),
    receipt: {
      pharmacy: cfg.pharmacyName, header: cfg.receipt.header, footer: cfg.receipt.footer,
      currency: cfg.currency, currencyExponent: cfg.currencyExponent, dateFormat: cfg.dateFormat,
      cashier: req.user!.name, taxLabel: cfg.taxLabel,
    },
  });
}));

salesRouter.get('/', requirePermission('reports.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const q = z.object({ from: z.string().optional(), to: z.string().optional(), cashierId: z.string().optional(), page: z.coerce.number().default(1), pageSize: z.coerce.number().max(100).default(25) }).parse(req.query);
  const where: any = { branchId: req.user!.branchId ?? '' };
  if (q.from || q.to) where.createdAt = { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) };
  if (q.cashierId) where.cashierId = q.cashierId;
  const [total, items] = await Promise.all([
    prisma.sale.count({ where }),
    prisma.sale.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { payments: true, items: true } }),
  ]);
  res.json({ total, items });
}));

// ---- Held carts (declared before /:id so the paths do not collide) ----
salesRouter.post('/holds', requirePermission('pos.hold'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ label: z.string().min(1), payload: z.any() }).parse(req.body);
  const held = await prisma.heldCart.create({ data: { branchId: req.user!.branchId!, cashierId: req.user!.id, label: body.label, payload: body.payload } });
  res.status(201).json(held);
}));

salesRouter.get('/holds/list', requirePermission('pos.hold'), asyncHandler(async (req: AuthedRequest, res) => {
  res.json(await prisma.heldCart.findMany({ where: { branchId: req.user!.branchId!, cashierId: req.user!.id }, orderBy: { createdAt: 'desc' } }));
}));

salesRouter.delete('/holds/:id', requirePermission('pos.hold'), asyncHandler(async (req: AuthedRequest, res) => {
  await prisma.heldCart.delete({ where: { id: req.params.id } });
  res.json({ ok: true });
}));

// ---- Cash sessions (end of day) ----
salesRouter.post('/cash-sessions/open', requirePermission('cash.close'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ openingFloatMinor: z.number().int().min(0).default(0) }).parse(req.body ?? {});
  const open = await prisma.cashSession.findFirst({ where: { branchId: req.user!.branchId!, cashierId: req.user!.id, closedAt: null } });
  if (open) throw badRequest('You already have an open cash session');
  const session = await prisma.cashSession.create({ data: { branchId: req.user!.branchId!, cashierId: req.user!.id, openingFloatMinor: body.openingFloatMinor } });
  res.status(201).json(session);
}));

salesRouter.post('/cash-sessions/:id/close', requirePermission('cash.close'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ countedCashMinor: z.number().int().min(0), notes: z.string().optional() }).parse(req.body);
  const session = await prisma.cashSession.findUnique({ where: { id: req.params.id } });
  if (!session || session.closedAt) throw badRequest('Cash session not open');
  const cash = await prisma.payment.aggregate({
    where: { method: 'CASH', sale: { cashierId: session.cashierId, branchId: session.branchId, status: 'COMPLETED', createdAt: { gte: session.openedAt } } },
    _sum: { amountMinor: true },
  });
  const refunds = await prisma.saleReturn.aggregate({
    where: { actorId: session.cashierId, branchId: session.branchId, refundMethod: 'CASH', createdAt: { gte: session.openedAt } },
    _sum: { refundMinor: true },
  });
  const expected = session.openingFloatMinor + (cash._sum.amountMinor ?? 0) - (refunds._sum.refundMinor ?? 0);
  const variance = body.countedCashMinor - expected;
  const closed = await prisma.cashSession.update({
    where: { id: session.id },
    data: { closedAt: new Date(), expectedCashMinor: expected, countedCashMinor: body.countedCashMinor, varianceMinor: variance, notes: body.notes ?? null },
  });
  await audit(auditCtx(req), { action: 'cash.close', entityType: 'CashSession', entityId: session.id, after: { expected, counted: body.countedCashMinor, variance } });
  res.json(closed);
}));

salesRouter.get('/:id', requirePermission('reports.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const sale = await prisma.sale.findUnique({
    where: { id: req.params.id },
    include: { items: { include: { allocations: { include: { batch: true } } } }, payments: true, delivery: true, returns: { include: { items: true } }, overrides: true, patient: { select: { id: true, fullName: true, loyaltyPoints: true } } },
  });
  if (!sale) throw notFound('Sale not found');
  res.json(sale);
}));

salesRouter.post('/:id/returns', requirePermission('pos.refund'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({
    items: z.array(z.object({ saleItemId: z.string(), qty: z.number().int().positive() })).min(1),
    reason: z.string().min(3),
    refundMethod: z.enum(['CASH', 'CARD', 'WALLET', 'INSURANCE', 'TRANSFER', 'OTHER']).default('CASH'),
    restock: z.boolean().default(true),
  }).parse(req.body);
  const branchId = req.user!.branchId!;
  const cfg = await getConfig(branchId);
  const sale = await prisma.sale.findUnique({ where: { id: req.params.id }, include: { items: { include: { allocations: true } } } });
  if (!sale || sale.branchId !== branchId) throw notFound('Sale not found');
  if (sale.status === 'VOIDED') throw badRequest('This sale was voided');

  let refund = 0;
  const lines = body.items.map((it) => {
    const item = sale.items.find((s) => s.id === it.saleItemId);
    if (!item) throw badRequest('Item does not belong to this sale');
    const remaining = item.qty - item.returnedQty;
    if (it.qty > remaining) throw badRequest(`Only ${remaining} of ${item.nameSnapshot} can be returned`);
    const unitRefund = roundHalfUp(item.lineTotalMinor / item.qty);
    refund += unitRefund * it.qty;
    return { item, qty: it.qty, unitRefund };
  });

  const result = await prisma.$transaction(async (tx) => {
    const count = await nextCounter(tx, `return:${branchId}`, 'SaleReturn', 'number', '%');
    const branch = await tx.branch.findUnique({ where: { id: branchId } });
    const ret = await tx.saleReturn.create({
      data: {
        branchId, saleId: sale.id, number: `${cfg.numbering.returnPrefix}-${branch!.code}-${String(count).padStart(6, '0')}`,
        reason: body.reason, refundMinor: refund, refundMethod: body.refundMethod as any, restock: body.restock, actorId: req.user!.id,
      },
    });
    for (const line of lines) {
      await tx.saleReturnItem.create({ data: { saleReturnId: ret.id, saleItemId: line.item.id, qty: line.qty, amountMinor: line.unitRefund * line.qty, restocked: body.restock } });
      await tx.saleItem.update({ where: { id: line.item.id }, data: { returnedQty: { increment: line.qty } } });
      if (body.restock) {
        let left = line.qty;
        for (const alloc of line.item.allocations) {
          if (left <= 0) break;
          const take = Math.min(alloc.qty, left);
          const b = await tx.batch.update({ where: { id: alloc.batchId }, data: { qtyOnHand: { increment: take } } });
          await recordMovement(tx, {
            branchId, productId: line.item.productId, batchId: alloc.batchId, type: 'SALE_RETURN', qtyDelta: take,
            balanceAfter: b.qtyOnHand, refType: 'SaleReturn', refId: ret.id, actorId: req.user!.id,
          });
          left -= take;
        }
        const product = await tx.product.findUnique({ where: { id: line.item.productId } });
        if (product?.isControlled) {
          const last = await tx.controlledRegisterEntry.findFirst({ where: { branchId, productId: product.id }, orderBy: { createdAt: 'desc' } });
          await tx.controlledRegisterEntry.create({
            data: { branchId, productId: product.id, entryType: 'RETURN', qtyIn: line.qty, balanceAfter: (last?.balanceAfter ?? 0) + line.qty, actorId: req.user!.id, notes: `Return ${ret.number}` },
          });
        }
      }
    }
    return ret;
  });
  await audit(auditCtx(req), { action: 'sale.return', entityType: 'SaleReturn', entityId: result.id, after: { saleId: sale.id, refundMinor: refund } });
  res.status(201).json({ return: result, refundMinor: refund });
}));

salesRouter.post('/:id/void', requirePermission('pos.refund'), asyncHandler(async (req: AuthedRequest, res) => {
  const { reason } = z.object({ reason: z.string().min(3) }).parse(req.body);
  if (!['OWNER', 'PHARMACIST'].includes(req.user!.role)) throw forbidden('Only an owner or pharmacist can void a sale');
  const sale = await prisma.sale.findUnique({ where: { id: req.params.id }, include: { items: { include: { allocations: true } } } });
  if (!sale || sale.branchId !== req.user!.branchId) throw notFound('Sale not found');
  if (sale.status === 'VOIDED') throw badRequest('Sale already voided');
  await prisma.$transaction(async (tx) => {
    for (const item of sale.items) {
      for (const alloc of item.allocations) {
        const b = await tx.batch.update({ where: { id: alloc.batchId }, data: { qtyOnHand: { increment: alloc.qty } } });
        await recordMovement(tx, { branchId: sale.branchId, productId: item.productId, batchId: alloc.batchId, type: 'SALE_RETURN', qtyDelta: alloc.qty, balanceAfter: b.qtyOnHand, reason: `Void ${sale.number}`, refType: 'Sale', refId: sale.id, actorId: req.user!.id });
      }
    }
    await tx.sale.update({ where: { id: sale.id }, data: { status: 'VOIDED', voidedAt: new Date(), voidReason: reason } });
  });
  await audit(auditCtx(req), { action: 'sale.void', entityType: 'Sale', entityId: sale.id, after: { reason } });
  res.json({ ok: true });
}));

salesRouter.patch('/:id/delivery', requirePermission('pos.sell'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ status: z.enum(['PENDING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED', 'CANCELLED']), courier: z.string().optional() }).parse(req.body);
  const delivery = await prisma.delivery.findUnique({ where: { saleId: req.params.id } });
  if (!delivery) throw notFound('This sale has no delivery');
  const updated = await prisma.delivery.update({ where: { id: delivery.id }, data: { status: body.status, courier: body.courier ?? delivery.courier } });
  await audit(auditCtx(req), { action: 'delivery.status', entityType: 'Delivery', entityId: delivery.id, after: { status: body.status } });
  res.json(updated);
}));
