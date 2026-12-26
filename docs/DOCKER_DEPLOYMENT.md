# Docker Deployment — Phase 07 (07.22)

**Status: BLOCKED in this sandbox** (`docker` binary absent) — packaging is
implemented and statically reviewed; image build/run must be executed by an
operator with Docker. No Docker result is claimed below.

## What ships

- `Dockerfile` — multi-stage: `node:22-alpine` build (`npm ci --ignore-scripts`,
  `npm run build`) → slim runtime (`--omit=dev`, non-root `node` user,
  `HEALTHCHECK` on `/api/health`, `CMD node scripts/server.mjs`).
  Runtime stage copies `dist/`, `api/`, `scripts/server.mjs` +
  `scripts/env-file.mjs` (Phase 07 fix P07-D11: server imports env-file).
  `.dockerignore` allowlists only the required build/runtime files and
  excludes known private artifacts. Compose passes the two browser-safe
  VITE_SUPABASE values as build arguments; server secrets remain runtime-only.
  Rebuild after changing either public browser value.
- `docker-compose.yml` — `app` service (8080, `.env` file, restart policy)
  + optional `localdb` profile (`pgvector/pgvector:pg16`) for migration
  rehearsal only. The app talks to Supabase (PostgREST/Auth) via env vars;
  the bundled Postgres is **not** an app backend.

## Exact operator procedure

```bash
# 1. Configure env (never baked into the image)
cp .env.example .env   # fill real SUPABASE_*/VITE_SUPABASE_* + APP_URL + provider key
npm run check:env      # mandatory vars must be real (not placeholders)

# 2. Build + run
docker compose build
docker compose up -d
curl -s http://localhost:8080/api/health
# expect: version 1.0.0, database_configured true, database_reachable true

# 3. Graceful shutdown check (server.mjs drains on SIGTERM)
docker compose stop    # watch logs for "[server] SIGTERM received, draining…"

# 4. Optional disposable Postgres rehearsal profile
docker compose --profile localdb up db
```

Architecture B (container standalone) in `docs/DEPLOYMENT_GUIDE.md` §Phase 07
depends on this procedure succeeding; record build logs + health output as
evidence before claiming Docker-verified.
