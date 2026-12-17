import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { asyncHandler, badRequest, unauthorized } from '../lib/errors';
import {
  hashPassword, verifyPassword, signAccessToken, newRefreshToken, refreshExpiry,
  verifyTotp, generateTotpSecret, sha256,
} from '../lib/auth';
import { audit } from '../lib/audit';
import { authenticate, AuthedRequest, auditCtx } from '../middleware/auth';
import { permissionsFor, UserRole } from '../lib/permissions';
import { getConfig } from '../lib/settings';
import { env } from '../lib/env';

export const authRouter = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  totp: z.string().optional(),
});

const MAX_FAILED = 8;

function makeRecoveryCodes(count = 10): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(5).toString('hex').toUpperCase();
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5, 10)}`);
  }
  return codes;
}

async function storeRecoveryCodes(userId: string, codes: string[]) {
  await prisma.recoveryCode.deleteMany({ where: { userId, usedAt: null } });
  await prisma.recoveryCode.createMany({ data: codes.map((c) => ({ userId, codeHash: sha256(c) })) });
}

/** A one-time recovery code works as the second factor when the authenticator is lost. */
async function consumeRecoveryCode(userId: string, code: string): Promise<boolean> {
  const normalised = code.trim().toUpperCase();
  const row = await prisma.recoveryCode.findUnique({ where: { codeHash: sha256(normalised) } });
  if (!row || row.userId !== userId || row.usedAt) return false;
  await prisma.recoveryCode.update({ where: { id: row.id }, data: { usedAt: new Date() } });
  return true;
}
const LOCK_MINUTES = 15;

async function issueTokens(user: { id: string; role: string; branchId: string | null; fullName: string; email: string }, req: any) {
  const accessToken = signAccessToken({ sub: user.id, role: user.role, branchId: user.branchId, name: user.fullName });
  const { token, hash } = newRefreshToken();
  await prisma.refreshToken.create({
    data: { userId: user.id, tokenHash: hash, expiresAt: refreshExpiry(), ip: req.ip ?? null, userAgent: req.headers['user-agent'] ?? null },
  });
  return { accessToken, refreshToken: token, expiresIn: env.accessTtl };
}

authRouter.post('/login', asyncHandler(async (req, res) => {
  const body = loginSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: body.email.toLowerCase() } });
  if (!user || user.deletedAt || !user.isActive) throw unauthorized('Email or password is incorrect');
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw unauthorized(`Too many failed attempts. Try again after ${user.lockedUntil.toISOString()}`);
  }
  const ok = await verifyPassword(body.password, user.passwordHash);
  if (!ok) {
    const failed = user.failedLogins + 1;
    await prisma.user.update({
      where: { id: user.id },
      data: { failedLogins: failed, lockedUntil: failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null },
    });
    throw unauthorized('Email or password is incorrect');
  }
  if (user.twoFactorEnabled) {
    if (!body.totp) return res.status(401).json({ error: { code: 'TOTP_REQUIRED', message: 'Enter your authenticator code' } });
    const totpOk = !!user.twoFactorSecret && verifyTotp(user.twoFactorSecret, body.totp);
    if (!totpOk && !(await consumeRecoveryCode(user.id, body.totp))) throw unauthorized('Invalid authenticator or recovery code');
  }
  await prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
  const tokens = await issueTokens(user, req);
  const cfg = await getConfig(user.branchId);
  await audit({ ...auditCtx(req as AuthedRequest), actorId: user.id, actorName: user.fullName, actorRole: user.role, branchId: user.branchId }, { action: 'auth.login', entityType: 'User', entityId: user.id });
  res.json({
    ...tokens,
    user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role, branchId: user.branchId, locale: user.locale, twoFactorEnabled: user.twoFactorEnabled },
    permissions: permissionsFor(user.role as UserRole),
    config: { currency: cfg.currency, currencyExponent: cfg.currencyExponent, currencySymbol: cfg.currencySymbol, locale: cfg.locale, taxInclusive: cfg.taxInclusive, pharmacyName: cfg.pharmacyName },
  });
}));

authRouter.post('/refresh', asyncHandler(async (req, res) => {
  const { refreshToken } = z.object({ refreshToken: z.string().min(10) }).parse(req.body);
  const row = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(refreshToken) }, include: { user: true } });
  if (!row || row.revokedAt || row.expiresAt < new Date() || !row.user.isActive) throw unauthorized('Session expired, please sign in again');
  const user = row.user;
  const rotated = newRefreshToken();
  const created = await prisma.refreshToken.create({
    data: { userId: user.id, tokenHash: rotated.hash, expiresAt: refreshExpiry(), ip: req.ip ?? null, userAgent: req.headers['user-agent'] ?? null },
  });
  await prisma.refreshToken.update({ where: { id: row.id }, data: { revokedAt: new Date(), replacedById: created.id } });
  const accessToken = signAccessToken({ sub: user.id, role: user.role, branchId: user.branchId, name: user.fullName });
  res.json({ accessToken, refreshToken: rotated.token, expiresIn: env.accessTtl });
}));

authRouter.post('/logout', asyncHandler(async (req, res) => {
  const body = z.object({ refreshToken: z.string().optional() }).parse(req.body ?? {});
  if (body.refreshToken) {
    const row = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(body.refreshToken) } });
    if (row) await prisma.refreshToken.update({ where: { id: row.id }, data: { revokedAt: new Date() } });
  }
  res.json({ ok: true });
}));

authRouter.get('/me', authenticate, asyncHandler(async (req: AuthedRequest, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!user) throw unauthorized();
  const cfg = await getConfig(user.branchId);
  res.json({
    user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role, branchId: user.branchId, locale: user.locale, twoFactorEnabled: user.twoFactorEnabled },
    permissions: permissionsFor(user.role as UserRole),
    config: cfg,
  });
}));

authRouter.post('/change-password', authenticate, asyncHandler(async (req: AuthedRequest, res) => {
  const body = z.object({ currentPassword: z.string(), newPassword: z.string().min(8) }).parse(req.body);
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!user || !(await verifyPassword(body.currentPassword, user.passwordHash))) throw badRequest('Current password is incorrect');
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(body.newPassword) } });
  await prisma.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(auditCtx(req), { action: 'auth.change_password', entityType: 'User', entityId: user.id });
  res.json({ ok: true });
}));

authRouter.post('/2fa/setup', authenticate, asyncHandler(async (req: AuthedRequest, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!user) throw unauthorized();
  const secret = generateTotpSecret();
  await prisma.user.update({ where: { id: user.id }, data: { twoFactorSecret: secret } });
  const label = encodeURIComponent(`PharmOS:${user.email}`);
  res.json({ secret, otpauthUrl: `otpauth://totp/${label}?secret=${secret}&issuer=PharmOS` });
}));

authRouter.post('/2fa/enable', authenticate, asyncHandler(async (req: AuthedRequest, res) => {
  const { code } = z.object({ code: z.string().length(6) }).parse(req.body);
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!user?.twoFactorSecret) throw badRequest('Start 2FA setup first');
  if (!verifyTotp(user.twoFactorSecret, code)) throw badRequest('Invalid authenticator code');
  await prisma.user.update({ where: { id: user.id }, data: { twoFactorEnabled: true } });
  const recoveryCodes = makeRecoveryCodes();
  await storeRecoveryCodes(user.id, recoveryCodes);
  await audit(auditCtx(req), { action: 'auth.2fa_enabled', entityType: 'User', entityId: user.id });
  // Shown once: the user must store these somewhere safe.
  res.json({ ok: true, recoveryCodes });
}));

authRouter.post('/2fa/disable', authenticate, asyncHandler(async (req: AuthedRequest, res) => {
  const { code } = z.object({ code: z.string().length(6) }).parse(req.body);
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!user?.twoFactorSecret || !verifyTotp(user.twoFactorSecret, code)) throw badRequest('Invalid authenticator code');
  await prisma.user.update({ where: { id: user.id }, data: { twoFactorEnabled: false, twoFactorSecret: null } });
  await audit(auditCtx(req), { action: 'auth.2fa_disabled', entityType: 'User', entityId: user.id });
  res.json({ ok: true });
}));

/** Regenerate the recovery codes (requires a valid authenticator code). */
authRouter.post('/2fa/recovery-codes', authenticate, asyncHandler(async (req: AuthedRequest, res) => {
  const { code } = z.object({ code: z.string().min(6) }).parse(req.body);
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!user?.twoFactorEnabled || !user.twoFactorSecret) throw badRequest('Two-factor authentication is not enabled');
  if (!verifyTotp(user.twoFactorSecret, code)) throw badRequest('Invalid authenticator code');
  const recoveryCodes = makeRecoveryCodes();
  await storeRecoveryCodes(user.id, recoveryCodes);
  await audit(auditCtx(req), { action: 'auth.2fa_recovery_regenerated', entityType: 'User', entityId: user.id });
  res.json({ recoveryCodes });
}));

/** How many unused recovery codes remain. */
authRouter.get('/2fa/recovery-codes', authenticate, asyncHandler(async (req: AuthedRequest, res) => {
  const remaining = await prisma.recoveryCode.count({ where: { userId: req.user!.id, usedAt: null } });
  res.json({ remaining });
}));
