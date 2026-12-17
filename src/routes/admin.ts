import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { asyncHandler, badRequest, notFound } from '../lib/errors';
import { authenticate, AuthedRequest, requirePermission, auditCtx } from '../middleware/auth';
import { audit } from '../lib/audit';
import { hashPassword } from '../lib/auth';
import { getConfig, setSetting, invalidateConfigCache, PharmacyConfig } from '../lib/settings';
import { permissionsFor, ROLE_PERMISSIONS, UserRole } from '../lib/permissions';

export const adminRouter = Router();
adminRouter.use(authenticate);

// ---- Users ----
adminRouter.get('/users', requirePermission('users.manage'), asyncHandler(async (req: AuthedRequest, res) => {
  const users = await prisma.user.findMany({ where: { deletedAt: null }, select: { id: true, email: true, fullName: true, role: true, phone: true, locale: true, branchId: true, isActive: true, twoFactorEnabled: true, lastLoginAt: true, createdAt: true } });
  res.json({ items: users });
}));

adminRouter.post('/users', requirePermission('users.manage'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({
    email: z.string().email(), fullName: z.string().min(2), password: z.string().min(8),
    role: z.enum(['OWNER', 'PHARMACIST', 'CASHIER', 'INVENTORY_CLERK']),
    phone: z.string().optional(), locale: z.string().default('en'), branchId: z.string().optional(),
  }).parse(req.body);
  const user = await prisma.user.create({
    data: { ...body, email: body.email.toLowerCase(), passwordHash: await hashPassword(body.password), branchId: body.branchId ?? req.user!.branchId ?? null },
    select: { id: true, email: true, fullName: true, role: true, branchId: true },
  });
  await audit(auditCtx(req), { action: 'user.create', entityType: 'User', entityId: user.id, after: { email: user.email, role: user.role } });
  res.status(201).json(user);
}));

adminRouter.patch('/users/:id', requirePermission('users.manage'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({
    fullName: z.string().optional(), role: z.enum(['OWNER', 'PHARMACIST', 'CASHIER', 'INVENTORY_CLERK']).optional(),
    isActive: z.boolean().optional(), phone: z.string().optional(), locale: z.string().optional(), branchId: z.string().optional(),
  }).parse(req.body);
  const before = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!before) throw notFound('User not found');
  const user = await prisma.user.update({ where: { id: before.id }, data: body, select: { id: true, email: true, fullName: true, role: true, isActive: true, branchId: true } });
  await audit(auditCtx(req), { action: 'user.update', entityType: 'User', entityId: user.id, before: { role: before.role, isActive: before.isActive }, after: { role: user.role, isActive: user.isActive } });
  res.json(user);
}));

adminRouter.post('/users/:id/reset-password', requirePermission('users.manage'), asyncHandler(async (req: AuthedRequest, res) => {
  const { newPassword } = z.object({ newPassword: z.string().min(8) }).parse(req.body);
  await prisma.user.update({ where: { id: req.params.id }, data: { passwordHash: await hashPassword(newPassword), failedLogins: 0, lockedUntil: null } });
  await prisma.refreshToken.updateMany({ where: { userId: req.params.id, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(auditCtx(req), { action: 'user.reset_password', entityType: 'User', entityId: req.params.id });
  res.json({ ok: true });
}));

// ---- Branches ----
adminRouter.get('/branches', asyncHandler(async (_req, res) => {
  res.json({ items: await prisma.branch.findMany({ orderBy: { createdAt: 'asc' } }) });
}));

adminRouter.post('/branches', requirePermission('branch.manage'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ code: z.string().min(1), name: z.string().min(2), address: z.string().optional(), phone: z.string().optional(), timezone: z.string().default('UTC') }).parse(req.body);
  const branch = await prisma.branch.create({ data: body });
  await audit(auditCtx(req), { action: 'branch.create', entityType: 'Branch', entityId: branch.id, after: branch });
  res.status(201).json(branch);
}));

adminRouter.patch('/branches/:id', requirePermission('branch.manage'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ name: z.string().optional(), address: z.string().optional(), phone: z.string().optional(), timezone: z.string().optional(), isActive: z.boolean().optional() }).parse(req.body);
  res.json(await prisma.branch.update({ where: { id: req.params.id }, data: body }));
}));

// ---- Settings ----
adminRouter.get('/settings/config', requirePermission('settings.read'), asyncHandler(async (req: AuthedRequest, res) => {
  res.json(await getConfig(req.user!.branchId));
}));

adminRouter.patch('/settings/config', requirePermission('settings.manage'), asyncHandler(async (req: AuthedRequest, res) => {
  const patch = req.body as Partial<PharmacyConfig>;
  if (!patch || typeof patch !== 'object') throw badRequest('Send an object of settings to change');
  const scope = z.object({ branchId: z.string().optional() }).parse(req.query);
  const current = await prisma.setting.findFirst({ where: { key: 'config', branchId: scope.branchId ?? null } });
  const merged = { ...(current?.value as any ?? {}), ...patch };
  await setSetting('config', merged, { branchId: scope.branchId ?? null, actorId: req.user!.id });
  await audit(auditCtx(req), { action: 'settings.update', entityType: 'Setting', entityId: 'config', before: current?.value ?? {}, after: patch });
  res.json(await getConfig(scope.branchId ?? req.user!.branchId));
}));

adminRouter.get('/settings/profiles', requirePermission('settings.read'), asyncHandler(async (_req, res) => {
  res.json({ items: await prisma.countryProfile.findMany({ orderBy: { name: 'asc' } }) });
}));

adminRouter.post('/settings/profiles/apply', requirePermission('settings.manage'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ code: z.string(), branchId: z.string().optional() }).parse(req.body);
  const profile = await prisma.countryProfile.findUnique({ where: { code: body.code } });
  if (!profile) throw notFound('Country profile not found');
  const patch: Partial<PharmacyConfig> = {
    countryProfile: profile.code,
    currency: profile.currency,
    currencyExponent: profile.currencyExponent,
    currencySymbol: profile.currencySymbol,
    taxRatePct: profile.taxRatePct,
    taxInclusive: profile.taxInclusive,
    dateFormat: profile.dateFormat,
    locale: profile.locale,
    timezone: profile.timezone,
    paymentMethods: profile.paymentMethods as string[],
    rx: { validityDays: profile.rxValidityDays } as any,
    retention: { patientDataDays: profile.retentionDays } as any,
  };
  const branchId = body.branchId ?? null;
  const current = await prisma.setting.findFirst({ where: { key: 'config', branchId } });
  await setSetting('config', { ...(current?.value as any ?? {}), ...patch }, { branchId, actorId: req.user!.id });
  invalidateConfigCache();
  await audit(auditCtx(req), { action: 'settings.apply_profile', entityType: 'CountryProfile', entityId: profile.code, after: patch });
  res.json({ applied: profile.code, config: await getConfig(branchId ?? req.user!.branchId) });
}));

// ---- Audit log (append-only) ----
adminRouter.get('/audit', requirePermission('audit.read'), asyncHandler(async (req: AuthedRequest, res) => {
  const q = z.object({ entityType: z.string().optional(), action: z.string().optional(), from: z.string().optional(), to: z.string().optional(), page: z.coerce.number().default(1), pageSize: z.coerce.number().max(200).default(50) }).parse(req.query);
  const where: any = {};
  if (q.entityType) where.entityType = q.entityType;
  if (q.action) where.action = { contains: q.action };
  if (q.from || q.to) where.createdAt = { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) };
  const [total, items] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
  ]);
  res.json({ total, items });
}));

// ---- Meta ----
export const metaRouter = Router();

metaRouter.get('/health', asyncHandler(async (_req, res) => {
  await prisma.$queryRaw`SELECT 1`;
  // How many versioned migrations this database has recorded, so a deploy can prove it ran them.
  let migrations: number | null = null;
  try {
    const rows = await prisma.$queryRawUnsafe<{ count: bigint }[]>(
      `SELECT count(*)::bigint AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
    );
    migrations = Number(rows[0]?.count ?? 0);
  } catch { migrations = null; }
  res.json({ status: 'ok', time: new Date().toISOString(), migrations });
}));

metaRouter.get('/permissions', asyncHandler(async (_req, res) => {
  res.json({ roles: ROLE_PERMISSIONS, all: Object.fromEntries(Object.keys(ROLE_PERMISSIONS).map((r) => [r, permissionsFor(r as UserRole)])) });
}));

metaRouter.get('/public-config', asyncHandler(async (_req, res) => {
  const cfg = await getConfig(null);
  res.json({
    demo: process.env.DEMO_MODE === 'true' || process.env.RENDER === 'true',
    pharmacyName: cfg.pharmacyName, currency: cfg.currency, currencyExponent: cfg.currencyExponent, currencySymbol: cfg.currencySymbol,
    locale: cfg.locale, fallbackLocale: cfg.fallbackLocale, taxRatePct: cfg.taxRatePct, taxInclusive: cfg.taxInclusive, taxLabel: cfg.taxLabel,
    dateFormat: cfg.dateFormat, paymentMethods: cfg.paymentMethods, features: { insurance: cfg.insurance.enabled, delivery: cfg.delivery.enabled, loyalty: cfg.loyalty.enabled, controlled: cfg.controlled.enabled },
  });
}));
