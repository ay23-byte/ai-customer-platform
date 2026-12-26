# Administrator Manual — ResolveAI Operations (Phase 08)

Technical administration guide for the operator/buyer running ResolveAI
after handover. This supersedes `docs/ADMIN_MANUAL.md` (retained as a
phase record) with current migrations, workers, monitoring, maintenance
schedule and rollback detail. End users: `docs/USER_MANUAL.md`. Install:
`docs/BUYER_INSTALLATION_GUIDE.md`. Developers: `docs/DEVELOPER_HANDOVER.md`.


For the operator/buyer running the product after handover. End-user
instructions: `USER_GUIDE.md`. Deploy walkthrough: `DEPLOYMENT_GUIDE.md`.

## 1. Provisioning checklist (new deployment)

1. **Supabase project** — create, then enable extensions `vector`
   (pgvector) and `pgcrypto`.
2. **Apply migrations in order**: all files in `supabase/migrations/`
   (`0001_core` … `0011_phase08_workspace_delete_guard`)
   (`supabase db push` or SQL editor). Upgrading a prototype database:
   run `supabase/legacy/convert_legacy_ids.sql` first, after a backup.
3. **Auth settings** — enable email sign-in; set Site URL to your app
   origin; configure custom SMTP for reliable confirmation/reset mail.
4. **Environment** — copy `.env.example` and fill values (§2).
5. **Deploy** — Vercel (serverless `api/*.js` + static build) or Docker
   (`docker compose up --build`, port 8080, healthcheck on `/api/health`).
6. **Smoke test** (§7) before announcing availability.

## 2. Environment variables

| Variable | Required | Notes |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Yes | Server-side project URL + anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes (server) | Bypasses RLS — serverless functions/Docker only, never browser |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Yes (build) | Baked into the browser bundle at build time; rebuild after changes |
| `APP_URL` | Yes | Public origin; CORS + Stripe return URLs |
| `APP_ALLOWED_ORIGINS` | No | Extra allowed browser origins (comma-separated) |
| `ALLOW_ALL_ORIGINS=1` | Dev only | Never in production |
| `OPENAI_API_KEY` (+`OPENAI_MODEL`, `OPENAI_EMBEDDING_MODEL`, `OPENAI_BASE_URL`) | One AI provider required | Defaults: `gpt-4o-mini`, `text-embedding-3-small` |
| `ANTHROPIC_API_KEY` (+model/base url) | Alternative | Default `claude-3-5-haiku-latest` |
| `GEMINI_API_KEY` or `GOOGLE_AI_API_KEY` (+model/embedding) | Alternative | Defaults `gemini-2.0-flash`, `text-embedding-004` |
| `AI_COMPATIBLE_*` | Alternative | Any OpenAI-compatible endpoint |
| `AI_PROVIDER`, `AI_FALLBACK_PROVIDERS` | No | Primary + ordered fallbacks (only over configured keys) |
| `AI_PRICE_PER_1K_JSON` | No | Cost-estimation overrides |
| `STRIPE_SECRET_KEY` | For billing | Start with `sk_test_…`; live activation is a deliberate, separate step |
| `STRIPE_WEBHOOK_SECRET` | For billing | Per-endpoint signing secret |
| `STRIPE_PRICE_TRIAL/STARTER/PROFESSIONAL/BUSINESS` | For billing | Or `STRIPE_PRICE_IDS` JSON |

**Secrets rule:** service-role key and all provider/Stripe secrets exist
only server-side. The browser bundle must never contain them (check the
built assets after changing env).

## 3. Stripe configuration (buyer-side)

1. Create Products/Prices matching the catalogue in
   `api/_lib/billing.js` (Trial/Starter/Professional/Business).
2. Add a webhook endpoint `https://<deployment>/api/billing-webhook`
   subscribed to: `checkout.session.completed`,
   `customer.subscription.created`, `customer.subscription.updated`,
   `customer.subscription.deleted`, `customer.subscription.resumed`,
   `invoice.paid`, `invoice.payment_failed`, `invoice.finalized`,
   `charge.refunded`.
3. Set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_*`.
4. Subscription state changes **only** via these verified webhooks
   (idempotent via `processed_webhook_events`). Never edit subscription
   rows by hand to simulate payment.
5. Verify in sandbox first: checkout → activation → upgrade/downgrade →
   cancel → failed-payment dunning states.

## 4. AI configuration

- Set at least one provider key. `AI_PROVIDER` picks the primary;
  `AI_FALLBACK_PROVIDERS` lists fallbacks tried in order — fallback only
  ever spans **configured** providers.
- Embedding dimension is 1536 (`text-embedding-3-small` /
  `text-embedding-004` compatible). Changing embedding model/provider
  later requires re-embedding existing knowledge.
- Per-agent overrides (`ai_provider`, `ai_model`, `escalation_threshold`)
  live on the agent row / settings; the dashboard Playground is the
  safe place to test before embedding on a customer site.

## 5. Users, workspaces, roles

Roles: `owner` > `admin` > `agent` > `analyst` > `viewer`. Billing
management is owner-only. Invitations are created in Team settings;
acceptance requires the invited email to match the signed-in account.
The last owner cannot be demoted or removed (database-enforced).
Audit events land in `audit_logs` — review periodically.

## 6. Backups, restore, maintenance

- **Backups:** enable Supabase automatic backups/PITR; additionally take
  `pg_dump` snapshots before any migration or legacy conversion, and
  rehearse restores quarterly.
- **Rehearsal:** `python3 scripts/verify-postgres.py` runs the full
  suite (install, isolation, legacy upgrade, dump→restore) against a
  throwaway Postgres+pgvector — also wired into CI.
- **Rate-limit pruning:** nightly
  `delete from public.rate_limit_windows where window_start < now() - interval '2 days';`
- **Monitoring:** alert on `/api/health` failures and 5xx spikes;
  provider errors surface as 502 `billing_provider_error` /
  provider-specific codes in API responses and server logs.
- **Updates:** pull, `npm ci --ignore-scripts`, run `npm test`,
  apply any new migrations, rebuild/redeploy. Rollback = redeploy prior
  build; migrations are additive by design (see `INCIDENT_RESPONSE.md`).

## 7. Post-provisioning smoke tests (run once per new deployment)

1. Register a fresh account → confirm email → sign in.
2. Create a workspace (verify owner member, widget config, trial
   subscription are bootstrapped).
3. Add a knowledge source (text + one file); confirm status `ready`.
4. Playground: ask a question grounded in the source; confirm citations.
5. Invite a second user (different email) → accept as them → role correct.
6. Embed the widget on a test page → ask a question → conversation in inbox.
7. Ask an unanswerable question → escalation ticket created.
8. (Billing) Stripe test checkout → subscription activates via webhook.
9. Export workspace data (Account security) and verify the download.

## 8. Incident basics

See `INCIDENT_RESPONSE.md` for the runbook. First moves: check
`/api/health`, recent deploys/env changes, provider status pages
(Supabase/Stripe/AI), and `audit_logs`. Never paste secrets into tickets.


## 9. Background workers

Two standalone Node workers (run under cron/systemd/Docker alongside the
app; both are safe to restart and resume from database state):

- **Knowledge indexing** — `node scripts/knowledge-worker.mjs`: claims
  pending index jobs (`claim_knowledge_job` RPC), embeds + chunks sources
  with the configured provider (or deterministic mock embeddings when no
  key is set — labelled as such), retries with backoff, dead-letters to
  `failed` after max attempts without touching the serving version.
- **Integrations delivery/sync** — `node scripts/integrations-worker.mjs`:
  drains the outbound-event queue (signed webhook deliveries with retry +
  dead-letter) and runs due connector syncs.

Knowledge can also be (re)indexed inline by the API in small deployments;
run the worker wherever volume or latency matters. One-off repair:
`node reindex-knowledge.mjs --workspace <uuid> --confirm <same-uuid>`
(explicit confirmation required; `--dry-run` supported).

## 10. Monitoring & error investigation

- **Health:** `GET /api/health` — liveness always 200 while running;
  use `database_reachable`, `database_configured`, `billing_configured`,
  `ai_providers_configured[]` and `version` for readiness/alerting.
  Alert when: health unreachable >60s, `database_reachable:false` >5min,
  version mismatch vs release record.
- **Logs:** the standalone server emits structured JSON events for AI
  provider errors (`provider_error` with category + correlation id) and
  plain lifecycle lines to stdout — ship stdout to your log platform.
  On Vercel, use function logs; request ids correlate handler↔worker.
- **First triage:** `/api/health` → recent deploys/env changes →
  provider status (Supabase/Stripe/AI) → `audit_logs` →
  `webhook_deliveries` / `email_deliveries` dead rows → worker logs.
  Error responses are generic by design (no internal details leak);
  details live in server logs + audit tables, never in client responses.
- **Rate-limit windows** grow with traffic: prune nightly (SQL in §6).

## 11. Maintenance schedule

| Cadence | Task |
|---|---|
| Daily (automated) | Backups/PITR (platform); worker health; delivery dead-letter review |
| Weekly | Review `audit_logs` anomalies, failed jobs/deliveries, usage vs plan |
| Monthly | Dependency review (`npm audit --audit-level=high`); prune rate-limit windows (nightly job covers); verify one backup restore into a scratch DB |
| Per release | Backup → apply new migrations → smoke tests (§7) → watch health/error rates |
| Quarterly | Full restore rehearsal (`python3 scripts/backup-rehearsal.py` pattern / `scripts/restore-db.sh --dry-run` on latest dump); rotate any aged secrets |

## 12. Upgrades & rollback

- **App upgrade:** pull new tag → `npm ci --ignore-scripts` → `npm test`
  → apply any new migrations (additive only) → rebuild/redeploy →
  smoke (§7). Docker: rebuild image (multi-stage; no data in image).
- **Rollback:** redeploy the previous build/image (Vercel instant
  rollback or previous tag). Database: migrations are forward-only —
  prefer a fix-forward migration; restore-from-backup only into a fresh
  database with explicit `CONFIRM_RESTORE=<dbname>` (see §6) — never
  in-place over production. Full procedure: `docs/RELEASE_RUNBOOK.md`.
- **Embedding changes** (provider/model/dimension 1536) require
  re-indexing existing knowledge; old and new embedding spaces are not
  mixed by the retrieval layer.

## 13. Architecture & schema quick reference

See `docs/ARCHITECTURE.md` (system), `docs/DATABASE_SCHEMA.md` (tables,
RLS matrix), `docs/MULTI_TENANT_ARCHITECTURE.md` (isolation model),
`docs/RBAC_PERMISSION_MATRIX.md` (role × permission), and
`docs/DEVELOPER_HANDOVER.md` (request lifecycle, extension points).
Migration 0011 note: whole-workspace deletion is supported (owner +
exact-name confirmation in-app; guard stands down only when the parent
workspace row itself is deleted).
