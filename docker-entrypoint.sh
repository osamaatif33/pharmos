#!/bin/sh
set -e
# Migrations only. The schema is versioned in prisma/migrations, so a code change can never
# silently drop a column the way `db push --accept-data-loss` could.
echo "[pharmos] checking migration baseline..."
node scripts/baseline.mjs
echo "[pharmos] applying migrations..."
npx prisma migrate deploy
# Demo data is opt-in: only seed when SEED_ON_BOOT=true (the seed itself is idempotent).
if [ "${SEED_ON_BOOT}" = "true" ]; then
  echo "[pharmos] SEED_ON_BOOT=true - ensuring demo data..."
  node dist/prisma/seed.js || echo "[pharmos] seed step failed - continuing with existing data"
else
  echo "[pharmos] SEED_ON_BOOT not set - skipping seed"
fi
echo "[pharmos] starting server..."
exec node dist/src/server.js
