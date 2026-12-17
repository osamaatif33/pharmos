import { prisma } from '../db';

export interface AuditContext { actorId?: string | null; actorName?: string | null; actorRole?: string | null; branchId?: string | null; ip?: string | null; userAgent?: string | null; }

const SENSITIVE = ['passwordHash', 'twoFactorSecret', 'allergies', 'dateOfBirth', 'notes', 'address', 'phone', 'email', 'fullName', 'reaction', 'dose'];

/** Health data must never land in the audit log in plain text. */
export function redact(value: any): any {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(redact);
  if (typeof value !== 'object') return value;
  const out: any = {};
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE.includes(k)) out[k] = '[redacted]';
    else out[k] = redact(v);
  }
  return out;
}

export async function audit(ctx: AuditContext, entry: { action: string; entityType: string; entityId?: string | null; before?: any; after?: any }) {
  return prisma.auditLog.create({
    data: {
      branchId: ctx.branchId ?? null,
      actorId: ctx.actorId ?? null,
      actorName: ctx.actorName ?? null,
      actorRole: ctx.actorRole ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      before: entry.before === undefined ? undefined : redact(entry.before),
      after: entry.after === undefined ? undefined : redact(entry.after),
      ip: ctx.ip ?? null,
      userAgent: ctx.userAgent ?? null,
    },
  });
}
