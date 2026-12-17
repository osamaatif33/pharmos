import { NextFunction, Request, Response } from 'express';
import { verifyAccessToken, AccessClaims } from '../lib/auth';
import { forbidden, unauthorized } from '../lib/errors';
import { can, Permission, UserRole } from '../lib/permissions';
import { prisma } from '../db';

export interface AuthedRequest extends Request {
  user?: { id: string; role: UserRole; branchId?: string | null; name: string; email?: string };
}

export async function authenticate(req: AuthedRequest, _res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : (req as any).cookies?.access_token;
    if (!token) throw unauthorized();
    const claims: AccessClaims = verifyAccessToken(token);
    const user = await prisma.user.findUnique({ where: { id: claims.sub } });
    if (!user || !user.isActive || user.deletedAt) throw unauthorized('Account is not active');
    req.user = { id: user.id, role: user.role as UserRole, branchId: user.branchId, name: user.fullName, email: user.email };
    next();
  } catch (e: any) {
    if (e?.status) return next(e);
    next(unauthorized('Session expired or invalid'));
  }
}

/** Permission check is enforced on the server for every protected route. */
export function requirePermission(...perms: Permission[]) {
  return (req: AuthedRequest, _res: Response, next: NextFunction) => {
    const user = req.user;
    if (!user) return next(unauthorized());
    const ok = perms.every((p) => can(user.role, p));
    if (!ok) return next(forbidden(`Role ${user.role} lacks permission: ${perms.join(', ')}`));
    next();
  };
}

export function branchOf(req: AuthedRequest, requested?: string | null): string {
  if (requested && req.user?.role === 'OWNER') return requested;
  return req.user?.branchId ?? requested ?? '';
}

export function auditCtx(req: AuthedRequest) {
  return {
    actorId: req.user?.id ?? null,
    actorName: req.user?.name ?? null,
    actorRole: req.user?.role ?? null,
    branchId: req.user?.branchId ?? null,
    ip: req.ip ?? null,
    userAgent: req.headers['user-agent'] ?? null,
  };
}
