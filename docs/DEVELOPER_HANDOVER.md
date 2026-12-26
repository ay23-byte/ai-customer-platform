# Developer Handover — ResolveAI (Phase 08.9)

Everything a new engineering team needs to maintain and extend the product.
Companion deep-dives already in the repo: `ARCHITECTURE.md`,
`DATABASE_SCHEMA.md`, `AI_ARCHITECTURE.md`, `RAG_ARCHITECTURE.md`,
`INTEGRATIONS_ARCHITECTURE.md`, `SECURITY_MODEL.md`, `TESTING.md`.

## Repository structure

```
src/                  React + TS SPA (Vite). Components in src/components/,
                      shared client in src/lib/ (api client, auth helpers).
api/                  Node handlers (req/res, Vercel-compatible).
  v1/                 REST API (API-key auth, scopes).
  webhooks/           inbound connector gateway.
  _lib/               server library:
    auth.js rbac.js   JWT verification, workspace/permission guards
    db.js env.js      Supabase client factories; central config (+placeholder logic)
    http.js           CORS, JSON, errors (HttpError), pagination, request ids
    validate.js       input validators (optString/optUuid/…)
    ratelimit.js      DB-backed + in-memory fallback limiter
    audit.js usage.js billing.js ingest.js health helpers
    ai/               providers.js chat-service.js rag.js indexing.js observability.js
    integrations/     registry.js scopes.js delivery/outbox, connectors/
public/widget.js      embeddable visitor widget (served at /widget.js)
scripts/              server.mjs (standalone prod server), workers,
                      installers, backup/restore, eval + benchmark harnesses
supabase/migrations/  0001–0012 SQL (source of truth for schema)
supabase/demo/        fictional demo seed/reset SQL
tests/                Vitest suites (388) · e2e/ Playwright specs (staging)
marketing/            standalone marketing site (separate from the app)
docs/                 this documentation set · evals/ AI eval datasets+results
```

## Architecture in one diagram

```
Browser SPA ──Supabase JWT──▶ api/*.js ──▶ api/_lib ──▶ Supabase (PostgREST)
Visitor widget ──public key──▶ api/widget*.js ──▶ service client ──▶ Postgres
api/v1/* ──Bearer rw_live_…──▶ auth-api-key + scopes ──▶ same _lib services
Workers (knowledge/integrations) ──claim jobs──▶ Postgres queues ──▶ providers
AI providers (OpenAI/Anthropic/Gemini/compatible) ◀── ai/providers.js
```

## Request lifecycle

1. Handler parses/validates input (`validate.js` — unknown fields are
   rejected, never silently trusted), applies CORS (`http.js`).
2. Auth: `verifyUser` (Supabase JWT) or API-key auth (sha256-hashed
   `rw_live_…` keys + scope check) → `requireWorkspace` resolves
   membership + RBAC permission; cross-tenant access fails closed (403).
3. Rate limiting (`ratelimit.js`: Postgres RPC `consume_rate_limit`,
   in-memory fallback) *before* expensive work where configured.
4. Database access via user/service clients (`db.js`); placeholder env →
   `*_not_configured` 503 (never a fake network call).
5. Errors: `HttpError(status, code, message)` → `{error:{code,message,details?}}`;
   unknown errors are genericised to 500 `internal_error` (details server-side only).
6. Side effects that must not be lost (usage, audit, webhook outbox) are
   written in the same request flow; workers drain queues asynchronously.

## Authentication & authorization

- Supabase Auth owns credentials/sessions; the API verifies JWTs and
  derives `auth.uid()`-equivalent context. Service-role client is
  server-only and bypasses RLS — every handler still enforces workspace +
  permission checks in code.
- RLS in PostgreSQL is the second wall (policies per table; verified on
  real PG by `scripts/verify-postgres.py`).
- API keys: workspace-scoped, least-privilege scopes (`agents:read`,
  `conversations:read|write`, `messages:write`, `tickets:read|write`,
  `knowledge:read`, `metrics:read`) — deliberately no admin/billing/
  member/key-management scopes exist.
- Roles: owner > admin > agent > analyst > viewer (matrix:
  `docs/RBAC_PERMISSION_MATRIX.md`). Last-owner demote/remove is blocked
  in PostgreSQL (`guard_last_owner`, migration 0004/0007/0011).

## AI pipeline

`chat-service.js` orchestrates a turn: load agent/settings → reserve AI
message (usage + rate limit) → embed query (provider chain with
fallbacks; mock embeddings when keyless) → hybrid retrieval RPC
(`match_knowledge_chunks`: pgvector cosine + tsvector keyword, workspace-
and active-source-filtered) → groundedness gate → provider completion
(streaming only after verification/persistence rules in code) →
persist message + citations → release/confirm reservation. Unsupported
questions escalate: a ticket is created only when the insert/reuse
actually succeeds, and the visitor is told a human will follow up.
Observability (`ai/observability.js`) emits structured JSON events.

## Knowledge ingestion pipeline

Upload/URL/paste → validation (extension + magic bytes + size ≤10MB) →
text extraction (`ingest.js`: pdf-parse with exact-buffer normalisation,
mammoth DOCX, CSV→labelled lines, robots-aware SSRF-guarded web fetch) →
normalise + sha256 dedupe (409 on duplicate) → chunk → embedding job
(worker or inline) → chunks become retrievable only at `ready`;
failures retry then dead-letter without touching the serving version.
Re-embedding across providers/models requires full re-index (1536-dim).

## Events & connectors

Outbound: domain events → `event_outbox` → integrations worker delivers
signed (`sha256=` HMAC) webhooks with retry/backoff + delivery ledger
(`webhook_deliveries`), dead-letter after max attempts. Inbound:
`/api/webhooks/incoming` verifies per-connector signatures/secrets,
normalises to internal events, rate-limited per connector+workspace.
Connectors register via `defineConnector` (`registry.js`) — capability
flags in code drive the dashboard; status is computed per workspace
connection record, never from UI configuration alone. Adding one:
implement `connectors/<type>.js` (testConnection/syncPage/applyItem/
handleIncoming as applicable), register the import in
`connectors/index.js`, add contract tests with stubbed fetch, and a
`verify-integrations.mjs` case.

## Background processing

`knowledge-worker.mjs` (index jobs), `integrations-worker.mjs`
(deliveries + syncs). Both claim work with row-locking RPCs, are
restart-safe, and share the same service layer as the API. Cron/systemd/
Docker restart policies are operator choices (see administrator manual).

## Security boundaries (summary)

Browser bundle contains only publishable keys (anon key + URL); all
secrets server-side. RLS + handler RBAC + API-key scopes = defence in
depth. Stripe state only from verified webhooks (idempotent ledger).
Connector credentials encrypted at rest (AES-GCM, `INTEGRATION_ENCRYPTION_KEY`).
SSRF guards on URL ingestion (private-IP/redirect rules, robots).
Generic client errors; audit log for security-relevant actions.
Full set: `docs/SECURITY_MODEL.md`, `docs/API_SECURITY_MATRIX.md`,
`docs/THREAT_MODEL.md`.

## Tests & CI

`docs/TESTING.md` is the layer map. Facts: tests are hermetic
(`vitest.config.mjs` pins env; a seeded `.env` cannot leak in); DB tests
run against disposable pgserver PostgreSQL (`verify-postgres.py` 107
checks); fake-DB suites mirror the PostgREST surface (`tests/fake-db.js`).
CI: `.github/workflows/ci.yml` (PR/push/weekly/dispatch; Ubuntu+Windows
matrix; postgres job; coverage artifact), `staging-e2e.yml` (manual,
credential-gated), `release.yml` (tag packaging). Gates are never
disabled to go green — missing config reports BLOCKED.

## Extension recipes

- **New frontend page:** component in `src/components/`, lazy route in
  `src/App.tsx` (`lazy(() => import(...))`), sidebar entry with
  permission gating; add jsdom tests alongside existing suites.
- **New backend endpoint:** handler in `api/` (auto-discovered by
  `server.mjs` + Vercel), auth via `requireWorkspace`/API-key guard,
  validation via `validate.js`, rate limit if costly; export it in
  `tests/api-imports.test.js` inventory expectations.
- **New knowledge format:** extend `extractFileText` in `ingest.js`
  (magic-byte check + extractor), add crafted-binary fixtures to
  `tests/knowledge-formats-phase07.test.js` patterns.
- **New DB migration:** next number `NNNN_short_name.sql`, additive only,
  idempotent where practical; verify with `scripts/verify-postgres.py`
  (it auto-discovers files) — never edit an applied migration.
- **New test fixture:** follow `tests/fake-db.js` patterns (hoisted mock
  db + `vi.mock('../api/_lib/db.js')`); keep tests hermetic (stub env,
  restore in `afterEach`).

## Deployment architecture

Serverless (Vercel: static SPA + `api/*.js` functions) or standalone
(`scripts/server.mjs`/Docker serving `dist/` + same handlers); Supabase
is the data/Auth layer in both. Env classification + placeholder honesty:
`api/_lib/env.js` + `scripts/check-env.mjs`. See
`docs/BUYER_INSTALLATION_GUIDE.md` for operator steps.
