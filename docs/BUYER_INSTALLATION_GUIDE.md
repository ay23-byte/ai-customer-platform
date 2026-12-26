# Buyer Installation Guide — ResolveAI 1.0.0 (Phase 08.5)

Goal: from a fresh checkout (or the release archive) to a running,
honestly-configured instance — with no undocumented repairs. Optional
integrations that need your own accounts/keys are clearly marked.

**What you must bring:** a [Supabase](https://supabase.com) project (free
tier works for evaluation) or a local Supabase stack, and — only when you
want live AI answers — an API key from an AI provider (OpenAI / Anthropic
/ Gemini / any OpenAI-compatible endpoint). Everything else is in the repo.
Placeholder values in `.env` are treated as *not configured* everywhere
(health booleans, `check:env`, API 503s) — the app never fakes readiness.

---

## 1. Shared prerequisites (all platforms)

- **Node.js ≥ 20** and npm (comes with Node). Check: `node -v`.
- **Git** (to clone) or unzip the release archive.
- A Supabase project URL + anon key + service-role key (Project Settings →
  API). The service-role key is a server secret — never commit it, never
  put it in browser env.

## 2. Database setup (once, ~5 minutes)

1. In your Supabase project: enable extensions **vector** (pgvector) and
   **pgcrypto** (Database → Extensions).
2. Apply migrations **in order** — easiest via Supabase CLI:
   `supabase link --project-ref <your-ref>` then `supabase db push`;
   or paste each file from `supabase/migrations/` (0001…0011) into the SQL
   editor in order. Never edit an applied migration; fixes are new files.
3. Authentication (dashboard): enable Email provider; set **Site URL** to
   your app origin (e.g. `http://localhost:5173` for local dev); add
   redirect URLs for your origins. Configure custom SMTP before relying on
   confirmation/reset emails (until then those flows behave per Supabase
   defaults and the UI says so).

> Local alternative: `supabase start` runs a full local stack; use its
> printed URL/keys in `.env`. Migrations apply with `supabase db reset`.

## 3. Configure environment

```bash
cp .env.example .env        # Windows PowerShell: Copy-Item .env.example .env
```

Fill at minimum: `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`,
`APP_URL`. Add one AI provider key (`OPENAI_API_KEY` etc.) for live
answers. Validate any time (values are never printed):

```bash
npm run check:env           # report: mandatory/feature/optional
npm run check:env -- --strict   # exit 1 if mandatory missing/placeholder
```

## 4. One-command setup (local development)

**Linux / macOS**
```bash
bash scripts/install.sh           # prereqs → npm ci → seed .env (never overwrites) → typecheck/tests/build → env report
bash scripts/install.sh --dev     # same, then starts the dev server
npm run dev                        # (or start it yourself later; http://localhost:5173)
```

**Windows (PowerShell)**
```powershell
powershell -ExecutionPolicy Bypass -File scripts\install.ps1           # same flow
powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Dev      # + dev server
npm run dev
```

The installer never creates external accounts/resources and never
overwrites an existing `.env`. Steps 2–3 (Supabase project + keys) are
unavoidably yours — they are documented above, not hidden.

## 5. Production build + standalone server (any OS)

```bash
npm ci --ignore-scripts
npm run build
node scripts/server.mjs         # serves dist/ + mounts api/*.js; PORT env (default 8080)
curl http://localhost:8080/api/health
```

Expect `version`, `database_configured:true`, `database_reachable:true`
once `.env` holds real values. The server drains in-flight requests on
SIGTERM/SIGINT (5s grace) — safe for systemd/Docker stops.

## 6. Docker

```bash
docker compose build
docker compose up -d
curl http://localhost:8080/api/health      # healthcheck-verified endpoint
docker compose restart app                 # restart procedure
docker compose stop                        # graceful drain (watch logs)
```

The image is multi-stage, non-root, secrets-free (`.env` via `env_file`,
never baked in). The optional `localdb` profile is a disposable
pgvector Postgres for migration rehearsal only — the app itself talks to
Supabase. Full procedure + evidence checklist: `docs/DOCKER_DEPLOYMENT.md`.

## 7. Serverless (Vercel)

1. Import the repo in Vercel (framework: Vite; `vercel.json` is preset:
   install `npm ci`, build `npm run build`, security headers, widget
   cache/CORS headers).
2. Set the §3 environment variables per environment (Production/Staging/
   Preview separately). Rebuild after changing any `VITE_*` value (they
   are baked into the browser bundle).
3. Deploy; verify `https://<your-domain>/api/health`.
4. Point Stripe webhooks (if used) at `https://<your-domain>/api/billing-webhook`
   with the matching mode's secret — test mode first, live mode only as a
   deliberate separate step.

Runtime notes: handlers are plain Node functions (no Vercel-specific APIs);
cold-start latency and function limits are platform properties — measure
on your deployment before quoting performance numbers.

## 8. Optional integrations (separate authorised setup)

| Feature | Needs | Docs |
|---|---|---|
| Live AI answers | one provider key (§3) | `docs/AI_ARCHITECTURE.md` |
| Paid plans (Stripe) | Stripe account, products/prices, webhook endpoint | `docs/BILLING_GUIDE.md`, `docs/ADMINISTRATOR_MANUAL.md` §3 |
| Transactional email | custom SMTP in Supabase + provider keys | `docs/DEPLOYMENT_GUIDE.md` |
| Connectors (Slack/Shopify/WooCommerce/WordPress/WhatsApp/email/generic) | your accounts/API keys per workspace; verify live per connection | `docs/INTEGRATIONS_ARCHITECTURE.md` |
| REST API / outbound webhooks | create keys/webhooks in-app | `docs/API_DOCUMENTATION.md` |
| Interactive demo data | disposable DB only | `docs/DEMO.md` |

Nothing in this section activates paid services automatically.

## 9. Verify your installation (smoke checklist)

1. `curl /api/health` — version + configured/reachable booleans as expected.
2. Register → confirm email (if enabled) → sign in → create workspace.
3. Add a knowledge source (text) → status `ready`.
4. Playground: grounded question (answer + citation), unsupported question
   (escalation + ticket).
5. Widget Settings: copy snippet → paste on a test page → ask a question →
   conversation appears in Inbox.
Run the full deterministic battery any time: `bash scripts/acceptance-run.sh final`.
