#!/bin/sh
# ResolveAI database restore (TASK 02.13) — deliberately guarded.
#
#   ./scripts/restore-db.sh --dry-run <dump-file>
#       Lists dump contents; touches nothing. ALWAYS run this first.
#
#   TARGET_DATABASE_URL=postgres://... CONFIRM_RESTORE=<exact-dbname> \
#     ./scripts/restore-db.sh <dump-file>
#       Restores into TARGET_DATABASE_URL only when CONFIRM_RESTORE exactly
#       matches the target database name. There is no production shortcut:
#       the operator must name the victim database explicitly.
#
# Restores into an EMPTY database (objects from the dump are created fresh).
# For Supabase-hosted projects prefer the dashboard PITR/backup features;
# use this script for disposable/staging drills and migrations between hosts.
set -eu

DRY_RUN=0
if [ "${1:-}" = "--dry-run" ]; then DRY_RUN=1; shift; fi

FILE="${1:-}"
[ -n "$FILE" ] && [ -f "$FILE" ] || { echo "error: dump file not found: ${FILE:-<none given>}" >&2; exit 2; }
PGRESTORE_BIN="${PGRESTORE_BIN:-pg_restore}"
command -v "$PGRESTORE_BIN" >/dev/null 2>&1 || { echo "error: pg_restore not found (set PGRESTORE_BIN or install postgresql-client)" >&2; exit 2; }

if [ "$DRY_RUN" = "1" ]; then
  echo "dry-run: contents of $FILE"
  "$PGRESTORE_BIN" --list "$FILE" | head -40
  echo "dry-run: nothing was restored."
  exit 0
fi

[ -n "${TARGET_DATABASE_URL:-}" ] || { echo "error: TARGET_DATABASE_URL is required for a real restore" >&2; exit 2; }
TARGET_DB="$(printf %s "$TARGET_DATABASE_URL" | sed -E 's/[?].*$//; s:.*/([^/]+)$:\1:')"
[ -n "${CONFIRM_RESTORE:-}" ] || { echo "error: CONFIRM_RESTORE must name the target database exactly (got: empty, target: $TARGET_DB)" >&2; exit 2; }
[ "$CONFIRM_RESTORE" = "$TARGET_DB" ] || { echo "error: CONFIRM_RESTORE ($CONFIRM_RESTORE) does not match target database ($TARGET_DB); refusing" >&2; exit 2; }

echo "restoring $FILE into database: $TARGET_DB"
"$PGRESTORE_BIN" --no-owner --no-privileges --exit-on-error --dbname="$TARGET_DATABASE_URL" "$FILE"
echo "restore complete. Now verify: run python3 scripts/verify-postgres.py equivalent checks (RLS isolation) against the restored database before pointing the app at it."
