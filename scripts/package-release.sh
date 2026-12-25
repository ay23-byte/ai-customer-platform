#!/usr/bin/env bash
# Build a clean, versioned release archive for buyer handover (SALE-006).
# Excludes: .git, dependencies, build output, local env/secrets, caches,
# test reports and previous archives. Prints the archive contents summary
# and its SHA-256. The archive itself is gitignored (dist-release/).
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION="$(node -p "require('./package.json').version")"
OUT_DIR="dist-release"
OUT="$OUT_DIR/resolveai-${VERSION}.tar.gz"
mkdir -p "$OUT_DIR"

echo "==> Packaging ResolveAI v${VERSION} -> $OUT"
tar \
  --exclude='./.git' \
  --exclude='./node_modules' \
  --exclude='./dist' \
  --exclude='./dist-release' \
  --exclude='./coverage' \
  --exclude='./test-results' \
  --exclude='./playwright-report' \
  --exclude='./blob-report' \
  --exclude='./marketing/screenshots' \
  --exclude='./.env' \
  --exclude='./.env.[!e]*' \
  --exclude='./.cache' \
  --exclude='./.arena' \
  --exclude='*.tar.gz' \
  --exclude='*.tgz' \
  --exclude='./.DS_Store' \
  -czf "$OUT" .

echo "==> Archive contents (top level):"
tar -tzf "$OUT" | sed 's#/.*##' | sort -u

echo "==> Secret check (must print nothing):"
if tar -tzf "$OUT" | grep -E '(^|/)\.env$|(^|/)\.env\.' | grep -v '\.env\.example$'; then
  echo "ERROR: archive contains env files — aborting"; exit 1
fi
echo "    clean"

if command -v sha256sum >/dev/null; then sha256sum "$OUT"; fi
echo "Done: $OUT ($(du -h "$OUT" | cut -f1))"
