#!/bin/sh
# ResolveAI database backup (TASK 02.13).
# Usage: DATABASE_URL=postgres://... ./scripts/backup-db.sh [output-dir]
# Writes a timestamped pg_dump (custom format) + SHA-256 sidecar.
# The database URL is read from the environment and NEVER printed.
# pg_dump is taken from $PGDUMP_BIN or PATH.
set -eu

if [ -z "${DATABASE_URL:-}" ]; then
  echo "error: DATABASE_URL is required (e.g. postgres://user:pass@host:5432/dbname)" >&2
  echo "For local Supabase: use the connection string from Project Settings > Database." >&2
  exit 2
fi
PGDUMP_BIN="${PGDUMP_BIN:-pg_dump}"
command -v "$PGDUMP_BIN" >/dev/null 2>&1 || { echo "error: pg_dump not found (set PGDUMP_BIN or install postgresql-client)" >&2; exit 2; }

OUT_DIR="${1:-./backups}"
mkdir -p "$OUT_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$OUT_DIR/resolveai-$STAMP.dump"

# --format=custom: compressed, restorable selectively with pg_restore --list.
"$PGDUMP_BIN" --format=custom --no-owner --no-privileges --file="$FILE" "$DATABASE_URL"
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$FILE" > "$FILE.sha256"
elif command -v shasum >/dev/null 2>&1; then
  shasum -a 256 "$FILE" > "$FILE.sha256"
fi

# Verify the archive is readable (lists without restoring anything).
PGRESTORE_BIN="${PGRESTORE_BIN:-pg_restore}"
if command -v "$PGRESTORE_BIN" >/dev/null 2>&1; then
  "$PGRESTORE_BIN" --list "$FILE" >/dev/null
fi

echo "backup written: $FILE"
[ -f "$FILE.sha256" ] && echo "checksum: $FILE.sha256"
echo "next: move $FILE to encrypted/off-host storage and test-listen with scripts/restore-db.sh --dry-run"
