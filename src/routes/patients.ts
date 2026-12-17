import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { asyncHandler, badRequest, notFound } from '../lib/errors';
import { authenticate, AuthedRequest, requirePermission, auditCtx } from '../middleware/auth';
import { audit } from '../lib/audit';
import { getConfig } from '../lib/settings';
import { nextCounter } from '../services/numbering';

export const patientsRouter = Router();
patientsRouter.use(authenticate);

const patientSchema = z.object({
  fullName: z.string().min(2),
  phone: z.string().optional().nullable(),
  email: z.string().email().optional().nullable(),
  dateOfBirth: z.coerce.date().optional().nullable(),
  gender: z.string().optional().nullable(),
  address: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
  consentMarketing: z.boolean().default(false),
  consentDataProcessing: z.boolean().default(false),
});

function view(patient: any, role: string) {
  // Role-based access to patient records: clinical detail is for pharmacists/owners.
  const clinical = role === 'PHARMACIST' || role === 'OWNER';
  return {
    ...patient,
    allergies: patient.allergies ?? [],
    chronic: clinical ? patient.chronic ?? [] : undefined,
    notes: clinical ? patient.notes : undefined,
  };
}

patientsRouter.get('/', requirePermission('patient.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const q = z.object({ search: z.string().optional(), page: z.coerce.number().default(1), pageSize: z.coerce.number().max(100).default(25) }).parse(req.query);
  const where: any = { branchId: req.user!.branchId ?? '', deletedAt: null };
  if (q.search) where.OR = [{ fullName: { contains: q.search, mode: 'insensitive' } }, { phone: { contains: q.search } }, { code: { contains: q.search, mode: 'insensitive' } }];
  const [total, items] = await Promise.all([
    prisma.patient.count({ where }),
    prisma.patient.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { allergies: true } }),
  ]);
  res.json({ total, items: items.map((p) => view(p, req.user!.role)) });
}));

patientsRouter.post('/', requirePermission('patient.write'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = patientSchema.parse(req.body);
  const branchId = req.user!.branchId!;
  const branch = await prisma.branch.findUnique({ where: { id: branchId } });
  const count = await prisma.patient.count({ where: { branchId } });
  const patient = await prisma.patient.create({
    data: {
      ...body, branchId,
      code: `P-${branch?.code ?? 'B'}-${String(count + 1).padStart(5, '0')}`,
      consentAt: body.consentDataProcessing ? new Date() : null,
    },
    include: { allergies: true },
  });
  await audit(auditCtx(req), { action: 'patient.create', entityType: 'Patient', entityId: patient.id });
  res.status(201).json(view(patient, req.user!.role));
}));

patientsRouter.get('/:id', requirePermission('patient.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const patient = await prisma.patient.findFirst({
    where: { id: req.params.id, deletedAt: null },
    include: {
      allergies: true, chronic: true, loyalty: { orderBy: { createdAt: 'desc' }, take: 20 },
      sales: { orderBy: { createdAt: 'desc' }, take: 20, include: { items: true } },
      rx: { orderBy: { createdAt: 'desc' }, take: 10 },
    },
  });
  if (!patient) throw notFound('Patient not found');
  await audit(auditCtx(req), { action: 'patient.read', entityType: 'Patient', entityId: patient.id });
  res.json(view(patient, req.user!.role));
}));

patientsRouter.patch('/:id', requirePermission('patient.write'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = patientSchema.partial().parse(req.body);
  const before = await prisma.patient.findUnique({ where: { id: req.params.id } });
  if (!before) throw notFound('Patient not found');
  const patient = await prisma.patient.update({ where: { id: before.id }, data: body });
  await audit(auditCtx(req), { action: 'patient.update', entityType: 'Patient', entityId: patient.id, before, after: patient });
  res.json(view(patient, req.user!.role));
}));

patientsRouter.post('/:id/allergies', requirePermission('patient.write'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ substance: z.string().min(2), reaction: z.string().optional(), severity: z.enum(['MINOR', 'MODERATE', 'MAJOR', 'CONTRAINDICATED']).default('MODERATE') }).parse(req.body);
  const allergy = await prisma.patientAllergy.create({ data: { ...body, patientId: req.params.id } });
  await audit(auditCtx(req), { action: 'patient.allergy_add', entityType: 'PatientAllergy', entityId: allergy.id, after: { substance: body.substance, severity: body.severity } });
  res.status(201).json(allergy);
}));

patientsRouter.delete('/:id/allergies/:allergyId', requirePermission('patient.write'), asyncHandler(async (req, res) => {
  await prisma.patientAllergy.delete({ where: { id: req.params.allergyId } });
  res.json({ ok: true });
}));

patientsRouter.post('/:id/chronic', requirePermission('patient.write'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({
    nameText: z.string().min(2), productId: z.string().optional().nullable(), dose: z.string().optional().nullable(),
    refillDueAt: z.coerce.date().optional().nullable(), remindersEnabled: z.boolean().default(true),
  }).parse(req.body);
  const med = await prisma.patientChronicMed.create({ data: { ...body, patientId: req.params.id } });
  await audit(auditCtx(req), { action: 'patient.chronic_add', entityType: 'PatientChronicMed', entityId: med.id });
  res.status(201).json(med);
}));

patientsRouter.post('/:id/loyalty/redeem', requirePermission('patient.write'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ points: z.number().int().positive() }).parse(req.body);
  const cfg = await getConfig(req.user!.branchId);
  const patient = await prisma.patient.findUnique({ where: { id: req.params.id } });
  if (!patient) throw notFound('Patient not found');
  if (!cfg.loyalty.enabled) throw badRequest('Loyalty programme is disabled');
  if (body.points < cfg.loyalty.minRedeemPoints) throw badRequest(`Minimum redemption is ${cfg.loyalty.minRedeemPoints} points`);
  if (patient.loyaltyPoints < body.points) throw badRequest(`Patient has only ${patient.loyaltyPoints} points`);
  const valueMinor = Math.floor((body.points / cfg.loyalty.minRedeemPoints) * cfg.loyalty.redeemValueMinor * cfg.loyalty.minRedeemPoints);
  const updated = await prisma.$transaction(async (tx) => {
    const p = await tx.patient.update({ where: { id: patient.id }, data: { loyaltyPoints: { decrement: body.points } } });
    await tx.loyaltyTransaction.create({ data: { patientId: patient.id, points: -body.points, type: 'REDEEM', refType: 'Manual' } });
    return p;
  });
  res.json({ patient: updated, valueMinor });
}));

patientsRouter.get('/:id/export', requirePermission('patient.export'), asyncHandler(async (req: AuthedRequest, res) => {
  const patient = await prisma.patient.findUnique({
    where: { id: req.params.id },
    include: { allergies: true, chronic: true, sales: { include: { items: true } }, rx: { include: { items: true } }, loyalty: true },
  });
  if (!patient) throw notFound('Patient not found');
  await audit(auditCtx(req), { action: 'patient.export', entityType: 'Patient', entityId: patient.id });
  res.setHeader('Content-Disposition', `attachment; filename="patient-${patient.code}.json"`);
  res.json({ exportedAt: new Date().toISOString(), patient });
}));

patientsRouter.delete('/:id', requirePermission('patient.delete'), asyncHandler(async (req: AuthedRequest, res) => {
  const cfg = await getConfig(req.user!.branchId);
  const patient = await prisma.patient.findUnique({ where: { id: req.params.id } });
  if (!patient) throw notFound('Patient not found');
  // GDPR-style erasure: personal identifiers are scrubbed, the clinical/financial
  // trail stays for the retention period the pharmacy configured.
  const scrubbed = await prisma.patient.update({
    where: { id: patient.id },
    data: {
      fullName: `Erased patient ${patient.code}`,
      phone: null, email: null, address: null, notes: null, dateOfBirth: null,
      deletedAt: new Date(), consentMarketing: false, consentDataProcessing: false,
    },
  });
  await prisma.patientAllergy.deleteMany({ where: { patientId: patient.id } });
  await prisma.patientChronicMed.deleteMany({ where: { patientId: patient.id } });
  await audit(auditCtx(req), { action: 'patient.erase', entityType: 'Patient', entityId: patient.id, after: { retentionDays: cfg.retention.patientDataDays } });
  res.json({ ok: true, patient: { id: scrubbed.id, deletedAt: scrubbed.deletedAt } });
}));
