#!/bin/sh
set -e
echo "[pharmos] applying database schema..."
npx prisma db push --skip-generate --accept-data-loss
if [ "$SEED_ON_BOOT" = "true" ]; then
  echo "[pharmos] seeding demo data (idempotent reset)..."
  node dist/prisma/seed.js
fi
echo "[pharmos] starting server..."
exec node dist/src/server.js
