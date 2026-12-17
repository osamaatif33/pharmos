import { execSync } from 'child_process';

export default function setup() {
  const url = process.env.DATABASE_URL_TEST ?? 'postgresql://pharm@127.0.0.1:5433/pharmos_test?schema=public';
  execSync('npx prisma db push --skip-generate --accept-data-loss', {
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'ignore',
  });
}
