#!/bin/sh
set -e
echo "[pharmos] applying database schema..."
npx prisma db push --skip-generate --accept-data-loss
# The seed script is idempotent: it exits without touching data when a branch already exists.
echo "[pharmos] ensuring demo data..."
node dist/prisma/seed.js || echo "[pharmos] seed step failed - continuing with existing data"
echo "[pharmos] starting server..."
exec node dist/src/server.js
