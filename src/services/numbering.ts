import { Tx } from '../db';

/**
 * Human-friendly document numbers, unique per branch and day.
 * A Postgres advisory lock serialises allocation so two tills cannot collide.
 */
export async function nextNumber(tx: Tx, opts: { branchCode: string; prefix: string; scope: string }): Promise<string> {
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const key = `${opts.scope}:${opts.branchCode}:${day}`;
  await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(hashtext($1))', key);
  const count = await tx.$queryRawUnsafe<{ n: bigint }[]>(
    `SELECT count(*)::bigint AS n FROM "Sale" WHERE number LIKE $1`, `${opts.prefix}-${opts.branchCode}-${day}-%`
  ).catch(() => [{ n: BigInt(0) }]);
  const seq = Number(count[0]?.n ?? 0) + 1;
  return `${opts.prefix}-${opts.branchCode}-${day}-${String(seq).padStart(4, '0')}`;
}

/** Generic counter for tables other than Sale. */
export async function nextCounter(tx: Tx, key: string, table: string, column: string, pattern: string): Promise<number> {
  await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(hashtext($1))', key);
  const rows = await tx.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*)::bigint AS n FROM "${table}" WHERE "${column}" LIKE $1`, pattern);
  return Number(rows[0]?.n ?? 0) + 1;
}
