import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { asyncHandler } from '../lib/errors';
import { authenticate, AuthedRequest, requirePermission } from '../middleware/auth';
import { getConfig } from '../lib/settings';
import { queueNotification } from '../services/notifications';

export const notificationsRouter = Router();
notificationsRouter.use(authenticate);

notificationsRouter.get('/', requirePermission('reports.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const items = await prisma.notification.findMany({ where: { branchId: req.user!.branchId ?? '' }, orderBy: { createdAt: 'desc' }, take: 100 });
  res.json({ items });
}));

notificationsRouter.post('/send', requirePermission('pos.sell'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ channel: z.enum(['SMS', 'WHATSAPP', 'EMAIL']), to: z.string().min(3), template: z.string(), payload: z.record(z.string(), z.any()).default({}) }).parse(req.body);
  const notification = await queueNotification({ branchId: req.user!.branchId!, channel: body.channel, to: body.to, template: body.template, payload: body.payload });
  res.status(201).json(notification);
}));

notificationsRouter.post('/refill-reminders', requirePermission('patient.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const cfg = await getConfig(req.user!.branchId);
  const cutoff = new Date(Date.now() + cfg.notifications.refillReminderDays * 86_400_000);
  const meds = await prisma.patientChronicMed.findMany({
    where: { remindersEnabled: true, refillDueAt: { lte: cutoff }, patient: { branchId: req.user!.branchId!, deletedAt: null } },
    include: { patient: true }, take: 200,
  });
  const sent = [];
  for (const med of meds) {
    if (!med.patient.phone || !med.patient.consentDataProcessing) continue;
    sent.push(await queueNotification({
      branchId: req.user!.branchId!, channel: 'SMS', to: med.patient.phone, template: 'refill_reminder',
      payload: { medicine: med.nameText, dueDate: med.refillDueAt?.toISOString().slice(0, 10) },
    }));
  }
  res.json({ queued: sent.length, skippedNoConsent: meds.length - sent.length, items: sent });
}));
