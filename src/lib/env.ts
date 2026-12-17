import 'dotenv/config';

function num(v: string | undefined, d: number) { const n = Number(v); return Number.isFinite(n) ? n : d; }

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: num(process.env.PORT, 4000),
  databaseUrl: process.env.DATABASE_URL ?? '',
  accessSecret: process.env.JWT_ACCESS_SECRET ?? 'dev-access-secret-change-me',
  refreshSecret: process.env.JWT_REFRESH_SECRET ?? 'dev-refresh-secret-change-me',
  accessTtl: process.env.ACCESS_TOKEN_TTL ?? '900s',
  refreshTtlDays: num(process.env.REFRESH_TOKEN_TTL_DAYS, 30),
  corsOrigin: process.env.CORS_ORIGIN ?? '*',
  isTest: process.env.NODE_ENV === 'test',
};

if (!env.databaseUrl) throw new Error('DATABASE_URL is required');
