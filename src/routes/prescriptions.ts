import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { asyncHandler, badRequest, forbidden, notFound } from '../lib/errors';
import { authenticate, AuthedRequest, requirePermission, auditCtx } from '../middleware/auth';
import { audit } from '../lib/audit';
import { getConfig } from '../lib/settings';
import { nextCounter } from '../services/numbering';

export const prescriptionsRouter = Router();
prescriptionsRouter.use(authenticate);

prescriptionsRouter.get('/', requirePermission('prescription.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const q = z.object({ status: z.string().optional(), patientId: z.string().optional(), page: z.coerce.number().default(1), pageSize: z.coerce.number().max(100).default(25) }).parse(req.query);
  const where: any = { branchId: req.user!.branchId ?? '' };
  if (q.status) where.status = q.status;
  if (q.patientId) where.patientId = q.patientId;
  const [total, items] = await Promise.all([
    prisma.prescription.count({ where }),
    prisma.prescription.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { items: { include: { product: { select: { nameEn: true, nameAr: true } } } }, patient: { select: { fullName: true, code: true } } } }),
  ]);
  res.json({ total, items });
}));

prescriptionsRouter.post('/', requirePermission('prescription.create'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({
    patientId: z.string(),
    doctorId: z.string().optional().nullable(),
    doctor: z.object({ name: z.string().min(2), licenseNo: z.string().optional(), phone: z.string().optional(), clinic: z.string().optional() }).optional(),
    rxNumber: z.string().optional(),
    imageUrl: z.string().optional().nullable(),
    notes: z.string().optional().nullable(),
    refillsAllowed: z.number().int().min(0).default(0),
    expiresAt: z.coerce.date().optional().nullable(),
    items: z.array(z.object({ productId: z.string(), prescribedQty: z.number().int().positive(), doseInstructions: z.string().optional() })).min(1),
  }).parse(req.body);

  const branchId = req.user!.branchId!;
  const cfg = await getConfig(branchId);
  const patient = await prisma.patient.findUnique({ where: { id: body.patientId } });
  if (!patient) throw notFound('Patient not found');
  const products = await prisma.product.findMany({ where: { id: { in: body.items.map((i) => i.productId) }, branchId } });
  if (products.length !== body.items.length) throw badRequest('One or more prescribed products were not found');

  const branch = await prisma.branch.findUnique({ where: { id: branchId } });
  const rx = await prisma.$transaction(async (tx) => {
    let doctorId = body.doctorId ?? null;
    if (!doctorId && body.doctor) {
      const doctor = await tx.doctor.create({ data: { ...body.doctor, branchId } });
      doctorId = doctor.id;
    }
    const count = await nextCounter(tx, `rx:${branchId}`, 'Prescription', 'rxNumber', '%');
    const rxNumber = body.rxNumber?.trim() || `${cfg.numbering.rxPrefix}-${branch?.code ?? 'B'}-${String(count).padStart(6, '0')}`;
    const created = await tx.prescription.create({
      data: {
        branchId, patientId: patient.id, doctorId, rxNumber,
        expiresAt: body.expiresAt ?? new Date(Date.now() + cfg.rx.validityDays * 86_400_000),
        refillsAllowed: body.refillsAllowed, imageUrl: body.imageUrl ?? null, notes: body.notes ?? null,
        status: 'PENDING_VERIFICATION',
        items: { create: body.items.map((i) => ({ productId: i.productId, prescribedQty: i.prescribedQty, doseInstructions: i.doseInstructions ?? null, isControlled: products.find((p) => p.id === i.productId)!.isControlled })) },
        events: { create: { status: 'PENDING_VERIFICATION', actorId: req.user!.id, note: 'Prescription captured' } },
      },
      include: { items: true },
    });
    return created;
  });
  await audit(auditCtx(req), { action: 'prescription.create', entityType: 'Prescription', entityId: rx.id, after: { rxNumber: rx.rxNumber, items: rx.items.length } });
  res.status(201).json(rx);
}));

prescriptionsRouter.get('/:id', requirePermission('prescription.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const rx = await prisma.prescription.findUnique({
    where: { id: req.params.id },
    include: { items: { include: { product: true } }, events: { orderBy: { createdAt: 'asc' } }, patient: { select: { id: true, fullName: true, code: true, allergies: true } }, sales: { select: { id: true, number: true, createdAt: true } } },
  });
  if (!rx) throw notFound('Prescription not found');
  res.json(rx);
}));

prescriptionsRouter.post('/:id/verify', requirePermission('prescription.verify'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ note: z.string().optional() }).parse(req.body ?? {});
  const rx = await prisma.prescription.findUnique({ where: { id: req.params.id } });
  if (!rx) throw notFound('Prescription not found');
  if (rx.status === 'VERIFIED' || rx.status === 'DISPENSED') throw badRequest('Already verified');
  if (rx.status === 'CANCELLED') throw badRequest('This prescription was cancelled');
  const updated = await prisma.$transaction(async (tx) => {
    const p = await tx.prescription.update({ where: { id: rx.id }, data: { status: 'VERIFIED', verifiedById: req.user!.id, verifiedAt: new Date() } });
    await tx.prescriptionEvent.create({ data: { prescriptionId: rx.id, status: 'VERIFIED', actorId: req.user!.id, note: body.note ?? 'Verified by pharmacist' } });
    return p;
  });
  await audit(auditCtx(req), { action: 'prescription.verify', entityType: 'Prescription', entityId: rx.id, after: { rxNumber: rx.rxNumber } });
  res.json(updated);
}));

prescriptionsRouter.post('/:id/cancel', requirePermission('prescription.verify'), asyncHandler(async (req: AuthedRequest, res) => {
  const { reason } = z.object({ reason: z.string().min(3) }).parse(req.body);
  const rx = await prisma.prescription.findUnique({ where: { id: req.params.id } });
  if (!rx) throw notFound('Prescription not found');
  const updated = await prisma.$transaction(async (tx) => {
    const p = await tx.prescription.update({ where: { id: rx.id }, data: { status: 'CANCELLED' } });
    await tx.prescriptionEvent.create({ data: { prescriptionId: rx.id, status: 'CANCELLED', actorId: req.user!.id, note: reason } });
    return p;
  });
  await audit(auditCtx(req), { action: 'prescription.cancel', entityType: 'Prescription', entityId: rx.id, after: { reason } });
  res.json(updated);
}));

export const doctorsRouter = Router();
doctorsRouter.use(authenticate);

doctorsRouter.get('/', requirePermission('prescription.read'), asyncHandler(async (req: AuthedRequest, res) => {
  res.json(await prisma.doctor.findMany({ where: { branchId: req.user!.branchId ?? '' }, orderBy: { name: 'asc' } }));
}));

doctorsRouter.post('/', requirePermission('prescription.create'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ name: z.string().min(2), licenseNo: z.string().optional(), phone: z.string().optional(), clinic: z.string().optional() }).parse(req.body);
  res.status(201).json(await prisma.doctor.create({ data: { ...body, branchId: req.user!.branchId! } }));
}));
