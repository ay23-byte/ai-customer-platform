# ResolveAI — Windows clean-environment installer (Phase 08).
# Mirrors scripts/install.sh: checks prerequisites, installs dependencies
# from the lockfile, seeds a local .env from the template (NEVER overwrites
# an existing one), then verifies typecheck + tests + production build.
# Idempotent. Usage:  powershell -ExecutionPolicy Bypass -File scripts\install.ps1 [-Dev]
param([switch]$Dev)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

Write-Host "==> Checking prerequisites"
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "ERROR: Node.js >= 20 is required (https://nodejs.org)" }
$nodeMajor = [int]((node -p "process.versions.node.split('.')[0]"))
if ($nodeMajor -lt 20) { throw "ERROR: Node >= 20 required, found $(node -v)" }
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { throw "ERROR: npm is required" }
Write-Host "    node $(node -v), npm $(npm -v)"

Write-Host "==> Installing dependencies (lockfile, scripts disabled for reproducibility)"
npm ci --ignore-scripts
if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }

if (-not (Test-Path .env)) {
  Write-Host "==> Creating .env from .env.example — EDIT IT with your own keys before use"
  if (Test-Path .env.example) { Copy-Item .env.example .env } else { Write-Warning ".env.example not found — create .env manually (see docs/ADMIN_MANUAL.md)"; New-Item -ItemType File .env | Out-Null }
} else {
  Write-Host "==> .env already exists — leaving it untouched"
}

Write-Host "==> Verifying: typecheck"; npm run typecheck; if ($LASTEXITCODE -ne 0) { throw "typecheck failed" }
Write-Host "==> Verifying: unit tests"; npm test; if ($LASTEXITCODE -ne 0) { throw "tests failed" }
Write-Host "==> Verifying: production build"; npm run build; if ($LASTEXITCODE -ne 0) { throw "build failed" }
Write-Host "==> Environment report (values never printed; edit .env next)"
node scripts/check-env.mjs

Write-Host @"
Install complete. Next steps:
  1. Edit .env with your Supabase project values (+ optional AI/Stripe keys).
     See docs/BUYER_INSTALLATION_GUIDE.md.
  2. Apply database migrations: supabase/migrations/0001..0011 (in order).
  3. Run locally:  npm run dev        (hot reload, API adapter included)
     Or production Node server:  node scripts/server.mjs  (after npm run build)
"@

if ($Dev) {
  Write-Host "==> Starting development server (npm run dev)…"
  npm run dev
}
