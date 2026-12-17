/**
 * One-time baseline for databases created with `prisma db push`.
 *
 * Those databases already have the schema but no migration history, so `prisma migrate deploy`
 * refuses to run (P3005). When that is the case we mark the baseline migration as applied
 * without touching any data; on a fresh database nothing happens and migrate deploy builds it.
 */
import { execSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function tableExists(name) {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = $1 LIMIT 1`,
    name,
  );
  return rows.length > 0;
}

try {
  const hasHistory = await tableExists('_prisma_migrations');
  const hasSchema = await tableExists('Branch');
  if (!hasHistory && hasSchema) {
    console.log('[pharmos] existing schema without migration history - baselining 0001_init');
    execSync('npx prisma migrate resolve --applied 0001_init', { stdio: 'inherit' });
  } else {
    console.log(`[pharmos] history=${hasHistory} schema=${hasSchema} - nothing to baseline`);
  }
} catch (err) {
  console.error('[pharmos] baseline check failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
