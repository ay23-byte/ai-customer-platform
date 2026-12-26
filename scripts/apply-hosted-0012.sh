#!/bin/sh
# ResolveAI hosted 0012 permission-reconciliation apply helper.
#
# Applies ONLY supabase/migrations/0012_hosted_permissions_reconciliation.sql
# (for hosted installs that already have 0001-0011 and are missing/damaged in
# their GRANTs), then runs the read-only verification script
# supabase/tests/verify_0012_permissions.sql.
#
# Usage:
#   ./scripts/apply-hosted-0012.sh --dry-run
#       Validates the files are present and prints what would happen.
#       Connects nowhere; safe to run anywhere.
#
#   DATABASE_URL=postgres://... CONFIRM_APPLY_0012=<exact-db-name> \
#     ./scripts/apply-hosted-0012.sh
#       Applies 0012 in a single transaction (psql ON_ERROR_STOP), then
#       verifies. Refuses unless CONFIRM_APPLY_0012 exactly matches the
#       database name parsed from DATABASE_URL — like restore-db.sh, there
#       is no production shortcut: the operator must name the target
#       database explicitly. The URL itself is never printed.
#
# Before applying to a database containing real data, verify a backup or
# PITR point exists (see docs/DEPLOYMENT_GUIDE.md > Rollback). The SQLEditor
# alternative (Supabase Dashboard > SQL Editor > paste 0012 > Run, then paste
# the verification SQL) needs no local psql at all.
#
# psql is taken from $PSQL_BIN or PATH.
set -eu

cd "$(dirname "$0")/.."

MIGRATION="supabase/migrations/0012_hosted_permissions_reconciliation.sql"
VERIFY_SQL="supabase/tests/verify_0012_permissions.sql"

DRY_RUN=0
if [ "${1:-}" = "--dry-run" ]; then DRY_RUN=1; shift; fi
if [ "${1:-}" ]; then
  echo "error: unexpected argument: $1" >&2
  exit 2
fi

[ -f "$MIGRATION" ] || { echo "error: migration not found: $MIGRATION (run from a ResolveAI checkout)" >&2; exit 2; }
[ -f "$VERIFY_SQL" ] || { echo "error: verification SQL not found: $VERIFY_SQL (run from a ResolveAI checkout)" >&2; exit 2; }

# Print only the database-name path component of a URL (never credentials/host).
# Empty if the URL has no path component.
db_name_from_url() {
  _db=$(printf %s "$1" | sed -E 's/[?].*$//')
  case "$_db" in
    */*) _db=${_db##*/}; printf %s "$_db" ;;
    *) printf %s '' ;;
  esac
}

if [ "$DRY_RUN" = "1" ]; then
  echo "dry-run: would apply $MIGRATION in a single transaction (ON_ERROR_STOP)"
  echo "dry-run: would then run read-only checks from $VERIFY_SQL"
  if [ -n "${DATABASE_URL:-}" ]; then
    echo "dry-run: DATABASE_URL is set; target database: $(db_name_from_url "$DATABASE_URL")"
    echo "dry-run: CONFIRM_APPLY_0012 must exactly equal that database name to apply."
  else
    echo "dry-run: DATABASE_URL is not set; nothing connects anywhere."
  fi
  echo "dry-run: prerequisite — verify a backup/PITR point exists before applying to real data."
  exit 0
fi

[ -n "${DATABASE_URL:-}" ] || { echo "error: DATABASE_URL is required (e.g. postgres://user:pass@host:5432/dbname)" >&2; exit 2; }
TARGET_DB=$(db_name_from_url "$DATABASE_URL")
case "$TARGET_DB" in
  *[!A-Za-z0-9_.-]*|'')
    echo "error: could not parse a safe database name from DATABASE_URL; refusing" >&2
    exit 2
    ;;
esac
[ -n "${CONFIRM_APPLY_0012:-}" ] || { echo "error: CONFIRM_APPLY_0012 must name the target database exactly (got: empty, target: $TARGET_DB)" >&2; exit 2; }
[ "$CONFIRM_APPLY_0012" = "$TARGET_DB" ] || { echo "error: CONFIRM_APPLY_0012 ($CONFIRM_APPLY_0012) does not match target database ($TARGET_DB); refusing" >&2; exit 2; }

PSQL_BIN="${PSQL_BIN:-psql}"
command -v "$PSQL_BIN" >/dev/null 2>&1 || { echo "error: psql not found (set PSQL_BIN or install postgresql-client)" >&2; exit 2; }

echo "applying 0012 permission reconciliation to database: $TARGET_DB"
echo "prerequisite: confirm a backup/PITR point exists before proceeding (docs/DEPLOYMENT_GUIDE.md > Rollback)."
"$PSQL_BIN" "$DATABASE_URL" --single-transaction -v ON_ERROR_STOP=1 -f "$MIGRATION"
echo "migration applied; running read-only verification..."
"$PSQL_BIN" "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$VERIFY_SQL"
echo "done: 0012 applied and permission matrix verified for database: $TARGET_DB"
