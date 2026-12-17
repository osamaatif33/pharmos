import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { asyncHandler, badRequest, notFound } from '../lib/errors';
import { authenticate, AuthedRequest, requirePermission, auditCtx } from '../middleware/auth';
import { audit } from '../lib/audit';

/**
 * Insurance claim submission. A payer adapter turns a claim into whatever the payer needs;
 * the bundled adapter is a mock that accepts everything, so the flow is complete without a
 * real payer contract. Register a real adapter with setClaimAdapter().
 */
export interface ClaimAdapter {
  id: string;
  submit(claim: { providerName: string; contractNo?: string | null; amountMinor: number; saleNumber: string }): Promise<{ ok: boolean; externalRef?: string; note?: string }>;
}

class MockClaimAdapter implements ClaimAdapter {
  id = 'mock-payer';
  async submit(claim: { saleNumber: string; amountMinor: number }) {
    return { ok: true, externalRef: `MC-${Date.now().toString(36).toUpperCase()}`, note: `Mock payer accepted ${claim.amountMinor} minor units for ${claim.saleNumber}` };
  }
}

let adapter: ClaimAdapter = new MockClaimAdapter();
export function setClaimAdapter(a: ClaimAdapter) { adapter = a; }

export const insuranceRouter = Router();
insuranceRouter.use(authenticate);

insuranceRouter.get('/providers', requirePermission('reports.read'), asyncHandler(async (req: AuthedRequest, res) => {
  res.json({ items: await prisma.insuranceProvider.findMany({ where: { branchId: req.user!.branchId ?? '' } }) });
}));

insuranceRouter.post('/providers', requirePermission('settings.manage'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ name: z.string().min(2), copayPct: z.number().min(0).max(100).default(0), contractNo: z.string().optional() }).parse(req.body);
  res.status(201).json(await prisma.insuranceProvider.create({ data: { ...body, branchId: req.user!.branchId! } }));
}));

insuranceRouter.get('/claims', requirePermission('reports.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const q = z.object({ status: z.string().optional(), page: z.coerce.number().default(1), pageSize: z.coerce.number().max(100).default(50) }).parse(req.query);
  const where: any = { branchId: req.user!.branchId ?? '' };
  if (q.status) where.status = q.status;
  const [total, items] = await Promise.all([
    prisma.insuranceClaim.count({ where }),
    prisma.insuranceClaim.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { sale: { select: { number: true, totalMinor: true, createdAt: true } } } }),
  ]);
  const providers = await prisma.insuranceProvider.findMany({ where: { branchId: req.user!.branchId ?? '' } });
  res.json({ total, items: items.map((c) => ({ ...c, providerName: providers.find((p) => p.id === c.providerId)?.name ?? c.providerId })) });
}));

insuranceRouter.post('/claims', requirePermission('reports.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ saleId: z.string(), submit: z.boolean().default(true) }).parse(req.body);
  const sale = await prisma.sale.findUnique({ where: { id: body.saleId } });
  if (!sale || sale.branchId !== req.user!.branchId) throw notFound('Sale not found');
  if (!sale.insuranceProviderId) throw badRequest('This sale has no insurance payment');
  const provider = await prisma.insuranceProvider.findUnique({ where: { id: sale.insuranceProviderId } });
  if (!provider) throw badRequest('Insurance provider missing');

  const claim = await prisma.insuranceClaim.upsert({
    where: { saleId: sale.id },
    create: { branchId: sale.branchId, saleId: sale.id, providerId: provider.id, amountMinor: sale.insuranceCoveredMinor, copayMinor: sale.patientCopayMinor, actorId: req.user!.id },
    update: { amountMinor: sale.insuranceCoveredMinor, copayMinor: sale.patientCopayMinor },
  });
  if (!body.submit) return res.status(201).json(claim);
  if (claim.status === 'SUBMITTED' || claim.status === 'ACCEPTED') throw badRequest('This claim was already submitted');

  const result = await adapter.submit({ providerName: provider.name, contractNo: provider.contractNo, amountMinor: claim.amountMinor, saleNumber: sale.number });
  const updated = await prisma.insuranceClaim.update({
    where: { id: claim.id },
    data: result.ok
      ? { status: 'SUBMITTED', submittedAt: new Date(), externalRef: result.externalRef ?? null, responseNote: result.note ?? null }
      : { status: 'REJECTED', responseNote: result.note ?? 'Rejected by payer' },
  });
  await audit(auditCtx(req), { action: 'insurance.claim_submit', entityType: 'InsuranceClaim', entityId: claim.id, after: { status: updated.status, amountMinor: updated.amountMinor } });
  res.status(201).json(updated);
}));

insuranceRouter.patch('/claims/:id', requirePermission('reports.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ status: z.enum(['ACCEPTED', 'REJECTED']), note: z.string().optional() }).parse(req.body);
  const claim = await prisma.insuranceClaim.findUnique({ where: { id: req.params.id } });
  if (!claim) throw notFound('Claim not found');
  const updated = await prisma.insuranceClaim.update({ where: { id: claim.id }, data: { status: body.status, responseNote: body.note ?? claim.responseNote } });
  await audit(auditCtx(req), { action: 'insurance.claim_status', entityType: 'InsuranceClaim', entityId: claim.id, after: { status: body.status } });
  res.json(updated);
}));

insuranceRouter.get('/pending', requirePermission('reports.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const sales = await prisma.sale.findMany({
    where: { branchId: req.user!.branchId ?? '', insuranceProviderId: { not: null }, insuranceClaim: null },
    orderBy: { createdAt: 'desc' }, take: 100,
    select: { id: true, number: true, totalMinor: true, insuranceCoveredMinor: true, patientCopayMinor: true, createdAt: true, insuranceProviderId: true },
  });
  res.json({ items: sales });
}));
