# ResolveAI — Deployment Guide

## Environments

| | Local dev | Staging | Production |
|---|---|---|---|
| Supabase | local (`supabase start`) or a dev project | dedicated project | dedicated project |
| AI keys | your own dev keys | provider sandbox/test keys | live keys, spend-capped |
| Stripe | `sk_test_…`, CLI-forwarded webhooks | test mode | live mode (**requires authorization + tax setup**) |
| APP_URL | `http://localhost:5173` | staging URL | production URL |

One codebase; the environment is chosen purely by env vars (`.env.example`).

## Prerequisites

- Node ≥ 20, npm (lockfile committed — use `npm ci`).
- Supabase project (or local Supabase CLI stack).
- At least one AI provider key for chat to function (OpenAI / Anthropic /
  Gemini / OpenAI-compatible). Without one the API returns
  `503 ai_provider_not_configured` and the UI says so.
- Stripe account + webhook endpoint for billing.

## Steps

1. **Install:** `npm ci --ignore-scripts`
2. **Database:** apply migrations in order —
   local: `supabase db reset` (or `supabase migration up` on a project);
   hosted: `supabase link --project-ref … && supabase db push`, or paste
   `supabase/migrations/0001..0012_*.sql` into the SQL editor in order.
   Then run `supabase/tests/rls_isolation.sql` with psql against a *disposable*
   database to verify tenant isolation (see DATABASE_SCHEMA).
3. **Env:** copy `.env.example` → `.env` (local) or set the same in Vercel →
   Settings → Environment Variables (per environment). Required:
   `SUPABASE_*`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `APP_URL`,
   one AI provider key. The service-role key must exist only in server env.
4. **Auth settings (Supabase dashboard):** enable Email provider (+ Google
   OAuth if desired), set Site URL/redirects to your `APP_URL`, configure
   SMTP before relying on email verification/password reset/invites —
   until then invites are token-based and the UI says email was not sent.
5. **Run locally:** `npm run dev` (Vite on 5173; the dev adapter mounts
   `api/*.js`). Check `GET /api/health` — all three `*_configured` booleans
   should reflect your env.
6. **Deploy (Vercel):** `vercel.json` already sets `npm ci` install, Vite
   framework, security headers, and `/widget.js` cache/CORS headers.
   Import the repo, set env vars per environment, deploy. Point Stripe
   webhooks at `https://<prod>/api/billing-webhook` **only** with the
   matching mode's secret.
7. **Post-deploy smoke:** `/api/health`; register a test account; create
   workspace/agent; add knowledge; Playground Q&A (grounded + cited);
   unsupported question (escalates + ticket); embed `/widget.js` snippet on
   a staging page; sandbox checkout → webhook → plan changes.

## CI/CD

GitHub Actions (`.github/workflows/ci.yml`) on every push/PR: install from
lockfile → lint → typecheck → unit tests → production build → SQL parse
check → committed-secret scan. Merge only when green. Deploy is separate per
environment (Vercel Git integration or manual promotion of a built commit);
there is intentionally no auto-deploy-to-production job in this repo yet.

## Rollback

- App: redeploy previous commit (Vercel instant rollback).
- Database: migrations are additive; roll back by restoring the pre-migration
  Supabase backup. **Always verify a backup exists before applying migrations
  to a database containing real data** (step 0 in DATABASE_SCHEMA upgrade path).
- Free-tier Supabase projects pause after inactivity: first requests may take
  ~30–60 s while the project wakes. The old `db-wake` hack was removed; for
  production use a paid tier or accept cold-start latency in status pages.

## Self-hosting notes

The `api/*.js` handlers are plain Node request/response functions (no Vercel
APIs), so they can be mounted in any Node server (the Vite dev adapter shows
the pattern). HTTPS is mandatory in production (provider keys, cookies/tokens).

---

## Phase 07 addendum (2026-12-26, RC 1.0.0-rc.1)

Two supported production architectures; database/Auth layer is Supabase in
both (no raw-Postgres app backend):

- **Architecture A — Serverless (Vercel):** `vercel.json` (Vite SPA +
  `api/*.js` functions). Set env per environment in Vercel; run
  `npm run check:env` locally (with `--strict` in CI) before deploying —
  placeholder values now count as *not configured* everywhere
  (health, DB factories, billing), so a mis-seeded env fails honestly
  with `*_not_configured` 503s instead of phantom network calls.
- **Architecture B — Container standalone:** `docs/DOCKER_DEPLOYMENT.md`
  (multi-stage, non-root, healthcheck, graceful SIGTERM drain in
  `scripts/server.mjs`). Docker verification is operator-blocked in the
  authoring sandbox; follow the documented procedure and record evidence.

Migrations now run `0001..0012` (Phase 04 AI/RAG `0009`, Phase 05
integrations `0010`; `0011` is the Phase 08 workspace-delete guard;
`0012` is the post-1.0.0 permission-reconciliation hotfix).

> **Permission-reproducibility note (hotfix 0012).** Hosted installs that
> required manual dashboard GRANT repairs (automatic creation-time table
> grants disabled, or partial statements failing silently in an SQL editor)
> converge with **0012_hosted_permissions_reconciliation.sql**: re-applying
> migrations 0001–0012 — or running 0012 alone on an existing install —
> idempotently re-asserts the intended least-privilege matrix (0006 as
> refined by 0007–0011). **Do not replay 0006 alone**: it references the old
> four-parameter `match_knowledge_chunks` signature that 0009 dropped.
> 0012 references only current signatures, never alters RLS policies,
> preserves 0007's column-level update restrictions and 0010's
> server-only credential posture, and nothing in anon/PUBLIC is granted.
> Verified by `scripts/verify-postgres.py` (defaults-off fresh install +
> damaged-hosted-upgrade repair + idempotence).
`GET /api/health` also reports `version` and `database_reachable`
(2s-bounded probe) — use `database_reachable` for readiness, process
liveness for liveness. Release/rollback: `docs/RELEASE_RUNBOOK.md`;
backup rehearsal evidence: `docs/BACKUP_AND_RECOVERY.md`.

### Hosted upgrade: apply only 0012 (existing installs that already have 0001–0011)

If your hosted database already has migrations 0001–0011 and only its
permission grants are missing or damaged, do **not** replay earlier
migrations. Verify a backup/PITR point exists first, then either:

- **Supabase Dashboard → SQL Editor:** paste
  `supabase/migrations/0012_hosted_permissions_reconciliation.sql` → Run;
  then paste `supabase/tests/verify_0012_permissions.sql` → Run and expect
  `0012 permission matrix verification passed`.
- **Or from a trusted shell with `psql` installed** (run `--dry-run` first):

  ```sh
  DATABASE_URL='postgres://…' CONFIRM_APPLY_0012=<exact-db-name> \
    ./scripts/apply-hosted-0012.sh
  ```

  The helper applies only 0012 in a single transaction, then runs the
  read-only verification. It never prints the connection URL and refuses
  unless `CONFIRM_APPLY_0012` exactly matches the database name parsed
  from `DATABASE_URL`. Do not paste real credentials into chat, tickets,
  or committed files.
