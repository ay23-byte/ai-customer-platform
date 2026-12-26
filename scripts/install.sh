#!/usr/bin/env bash
# ResolveAI — clean-environment installer (SALE-006).
# Checks prerequisites, installs dependencies from the lockfile, seeds a
# local .env from the template (never overwrites an existing one), then
# verifies typecheck + tests + production build. Idempotent.
set -euo pipefail
cd "$(dirname "$0")/.."
DEV=0
for arg in "$@"; do
  case "$arg" in
    --dev) DEV=1 ;;
    *) echo "unknown option: $arg (supported: --dev)"; exit 2 ;;
  esac
done

echo "==> Checking prerequisites"
command -v node >/dev/null || { echo "ERROR: Node.js >= 20 is required (https://nodejs.org)"; exit 1; }
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 20 ]; then echo "ERROR: Node >= 20 required, found $(node -v)"; exit 1; fi
command -v npm >/dev/null || { echo "ERROR: npm is required"; exit 1; }
echo "    node $(node -v), npm $(npm -v)"

echo "==> Installing dependencies (lockfile, scripts disabled for reproducibility)"
npm ci --ignore-scripts

if [ ! -f .env ]; then
  echo "==> Creating .env from .env.example — EDIT IT with your own keys before use"
  if [ -f .env.example ]; then cp .env.example .env; else echo "WARNING: .env.example not found — create .env manually (see docs/ADMIN_MANUAL.md)"; touch .env; fi
else
  echo "==> .env already exists — leaving it untouched"
fi

echo "==> Verifying: typecheck"
npm run typecheck
echo "==> Verifying: unit tests"
npm test
echo "==> Verifying: production build"
npm run build
echo "==> Environment report (values never printed; edit .env next)"
node scripts/check-env.mjs || true

cat <<'NEXT'

Install complete. Next steps:
  1. Edit .env with your Supabase project values (+ optional AI/Stripe keys).
     See docs/DEPLOYMENT_GUIDE.md and docs/ADMIN_MANUAL.md.
  2. Apply database migrations: supabase/migrations/0001..0012 (in order).
  3. Run locally:  npm run dev        (hot reload, API adapter included)
     Or in Docker: docker compose up --build
     Or production Node server: node scripts/server.mjs  (after npm run build)
NEXT
if [ "$DEV" = "1" ]; then
  echo "==> Starting development server (npm run dev)…"
  exec npm run dev
fi
