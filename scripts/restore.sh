#!/usr/bin/env bash
# PharmOS database restore (matches scripts/backup.sh).
#
#   DATABASE_URL=postgres://... ./scripts/restore.sh backups/pharmos-20261217-0300.tar.gz
#
# The schema always comes from prisma/schema.prisma (the source of truth in the repo);
# the dump only carries data. Works for both backup formats:
#   * .dump     -> pg_restore --data-only
#   * .tar.gz   -> per-table CSV, loaded with \copy
set -euo pipefail

ARCHIVE="${1:?path to the backup file is required}"
: "${DATABASE_URL:?DATABASE_URL is required}"

echo "[restore] target: $(psql "$DATABASE_URL" -tAc 'select current_database()')"
echo "[restore] applying schema from prisma/schema.prisma"
DATABASE_URL="$DATABASE_URL" npx prisma db push --skip-generate

case "$ARCHIVE" in
  *.dump)
    echo "[restore] pg_restore --data-only"
    pg_restore --data-only --disable-triggers --no-owner --no-privileges -d "$DATABASE_URL" "$ARCHIVE"
    ;;
  *.tar.gz)
    WORK="$(mktemp -d)"
    tar -xzf "$ARCHIVE" -C "$WORK"
    CSV_DIR="$(find "$WORK" -maxdepth 1 -type d -name 'pharmos-*.csv' | head -1)"
    echo "[restore] loading CSVs from $CSV_DIR"
    # Parents before children, so foreign keys are satisfied as rows land.
    ORDER=$(psql "$DATABASE_URL" -tAc "select conrelid::regclass::text || ' ' || confrelid::regclass::text from pg_constraint where contype='f' and connamespace='public'::regnamespace" | python3 -c "
import sys
edges = {}
for line in sys.stdin:
    line = line.strip()
    if not line: continue
    child, parent = [x.translate({34: None}) for x in line.split()]
    if child != parent:
        edges.setdefault(child, set()).add(parent)
allt = set(edges) | {p for ps in edges.values() for p in ps}
done, order = set(), []
while len(order) < len(allt):
    ready = sorted(t for t in allt - done if not (edges.get(t, set()) - done))
    if not ready:
        order.extend(sorted(allt - done)); break
    for t in ready:
        order.append(t); done.add(t)
print('\n'.join(order))
")
    for t in $ORDER; do
      f="$CSV_DIR/$t.csv"
      [ -f "$f" ] || continue
      psql "$DATABASE_URL" -c "\\copy \"$t\" from '$f' with (format csv, header true)"
    done
    rm -rf "$WORK"
    ;;
  *) echo "unknown archive type: $ARCHIVE" >&2; exit 1 ;;
esac

echo "[restore] row counts in the restored database:"
psql "$DATABASE_URL" -tAc "select tablename from pg_tables where schemaname='public' order by 1" | while IFS= read -r t; do
  [ -z "$t" ] && continue
  printf '%s,%s\n' "$t" "$(psql "$DATABASE_URL" -tAc "select count(*) from \"$t\"")"
done
echo "[restore] done"
