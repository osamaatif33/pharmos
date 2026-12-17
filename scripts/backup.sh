#!/usr/bin/env bash
# PharmOS database backup.
#
#   DATABASE_URL=postgres://... ./scripts/backup.sh <output-dir>
#
# Writes one dump + a MANIFEST per run and keeps the newest 7 runs in <output-dir>.
# Tries a full logical `pg_dump` first; when the local client is older than the server
# (Neon runs a newer major version) it falls back to a per-table CSV export that restores
# with the same schema from prisma/schema.prisma.
set -euo pipefail

OUT_DIR="${1:-backups}"
: "${DATABASE_URL:?DATABASE_URL is required}"
STAMP="$(date +%Y%m%d-%H%M)"
NAME="pharmos-${STAMP}"
mkdir -p "$OUT_DIR"

echo "[backup] server: $(psql "$DATABASE_URL" -tAc 'select version()' | head -1)"
TABLES=$(psql "$DATABASE_URL" -tAc "select tablename from pg_tables where schemaname='public' and tablename not like '\_prisma%' order by tablename")
TABLE_COUNT=$(printf '%s\n' "$TABLES" | grep -c . || true)

MANIFEST="$OUT_DIR/${NAME}.manifest.txt"
{
  echo "# PharmOS backup manifest"
  echo "created_at: $(date -Iseconds)"
  echo "database: $(psql "$DATABASE_URL" -tAc 'select current_database()')"
  echo "server_version: $(psql "$DATABASE_URL" -tAc 'show server_version')"
  echo "tables: $TABLE_COUNT"
  echo ""
  echo "table,rows"
} > "$MANIFEST"

DUMP=""
if pg_dump "$DATABASE_URL" --no-owner --no-privileges -Fc -f "$OUT_DIR/${NAME}.dump" 2>"$OUT_DIR/.pgdump.err"; then
  DUMP="$OUT_DIR/${NAME}.dump"
  echo "[backup] full pg_dump written"
else
  echo "[backup] pg_dump unavailable ($(head -1 "$OUT_DIR/.pgdump.err")); exporting per-table CSV"
  rm -f "$OUT_DIR/${NAME}.dump"
  CSV_DIR="$OUT_DIR/${NAME}.csv"
  mkdir -p "$CSV_DIR"
  while IFS= read -r t; do
    [ -z "$t" ] && continue
    rows=$(psql "$DATABASE_URL" -tAc "select count(*) from \"$t\"")
    echo "$t,$rows" >> "$MANIFEST"
    psql "$DATABASE_URL" -c "\\copy (select * from \"$t\") to '$CSV_DIR/$t.csv' with (format csv, header true)"
  done <<< "$TABLES"
  tar -czf "$OUT_DIR/${NAME}.tar.gz" -C "$OUT_DIR" "${NAME}.csv"
  rm -rf "$CSV_DIR"
  DUMP="$OUT_DIR/${NAME}.tar.gz"
fi

{
  echo ""
  echo "file: $(basename "$DUMP")"
  echo "bytes: $(wc -c < "$DUMP" | tr -d ' ')"
  echo "sha256: $(sha256sum "$DUMP" | cut -d' ' -f1)"
} >> "$MANIFEST"
rm -f "$OUT_DIR/.pgdump.err"

# keep the newest 7 runs
ls -1t "$OUT_DIR"/pharmos-*.manifest.txt 2>/dev/null | tail -n +8 | while IFS= read -r old; do
  base="${old%.manifest.txt}"
  echo "[backup] pruning $(basename "$base")"
  rm -f "$base".dump "$base".tar.gz "$old"
done

echo "[backup] done: $DUMP"
cat "$MANIFEST"
