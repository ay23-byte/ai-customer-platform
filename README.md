# ResolveAI — AI Customer Support Platform

Multi-tenant SaaS that lets a business train an AI support agent on its own
knowledge, embed it on any website, and escalate to humans when the AI
shouldn't answer. Built with React + Vite + Tailwind, Supabase
(Postgres + pgvector + Auth), serverless API functions, real LLM providers
(OpenAI / Anthropic / Gemini / OpenAI-compatible), and Stripe billing.

> **Status:** hardened platform code-complete with a full test/CI harness.
> Live support requires a configured Supabase project and AI provider.
> Billing is optional; unavailable services report "not configured"
> instead of showing demo data. See `docs/FINAL_PRODUCT_READINESS_REPORT.md` for the
> current evidence and external verification limits.

## Features

- **Accounts & workspaces** — Supabase Auth (email, verification, reset,
  Google OAuth), isolated workspaces, 5-role RBAC with invites.
- **Knowledge base (RAG)** — PDF/DOCX/TXT/MD/CSV uploads, website URL
  ingestion (SSRF-guarded), FAQ/text; chunking + embeddings + hybrid
  pgvector/tsvector retrieval, dedupe, reindexing, citations.
- **Real AI chat** — provider abstraction with streaming, fallback chain,
  timeouts/retries, token + cost accounting, groundedness-gated answers:
  unsupported questions escalate to a human ticket instead of being invented.
- **Embeddable widget** — Shadow-DOM JS widget, theming/logo/suggestions,
  allowed-domain controls, scoped public keys, human-handoff button.
- **Support operations** — inbox, tickets (assignment, priority, internal
  notes), team management, real analytics (with CSV export).
- **Billing** — Stripe hosted checkout + portal; state changes only from
  signature-verified, idempotent webhooks; plan limits enforced server-side.
- **Security** — Postgres RLS on every tenant table, audited sensitive
  actions, sanitized errors, rate limiting, origin-allowlist CORS.

## Quick start

```bash
npm ci --ignore-scripts
cp .env.example .env   # fill in Supabase + at least one AI provider key
# apply supabase/migrations/0001..0012 to your Supabase project (in order)
npm run dev            # http://localhost:5173  (+ /api/health to check config)
```

Without env vars the UI loads and explains exactly what is missing — there is
no fabricated live data. An isolated sample-only preview is available at
`/?preview=demo` without configuring a database. `npm run dev` works on Windows, macOS and
Linux with or without a `.env` file (the dev server loads `.env` itself);
Node 22 is pinned in `.nvmrc` (`engines: >=20`).

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Vite dev server (also mounts `api/*.js` locally) |
| `npm run build` | Typecheck + production build |
| `npm run lint` | ESLint (0 errors; legacy `any` warnings tracked) |
| `npm run typecheck` | `tsc -b` |
| `npm test` | Vitest unit + API import-graph tests |
| `node reindex-knowledge.mjs --workspace <uuid> --confirm <same-uuid> [--dry-run]` | Re-embed knowledge chunks for one workspace (explicit confirmation required; see `scripts/reindex-lib.mjs`) |
| `python3 scripts/verify-postgres.py` | Full migration + RLS + grants verification on real PostgreSQL (116 checks recorded after 0012) |

## Documentation

| Doc | Contents |
|---|---|
| `docs/ARCHITECTURE.md` | System design, request lifecycle, AI subsystem |
| `docs/REPOSITORY_AUDIT.md` | Original prototype findings by severity |
| `docs/SECURITY_MODEL.md` / `SECURITY_AUDIT.md` | Threat model + OWASP audit |
| `docs/IMPLEMENTATION_LEDGER.md` | 34-milestone status with evidence |
| `docs/API_REFERENCE.md` | Every endpoint + analytics definitions |
| `docs/DATABASE_SCHEMA.md` | Tables, RLS, RPCs, legacy-upgrade path |
| `docs/DEPLOYMENT_GUIDE.md` | Environments, deploy, rollback |
| `docs/USER_GUIDE.md` | End-user guide |
| `docs/BILLING_GUIDE.md` | Stripe setup, plans, reconciliation |
| `docs/AI_EVALUATION_REPORT.md` | Eval dataset, runner, honest BLOCKED live scores |
| `docs/PERFORMANCE_REPORT.md` · `COST_ANALYSIS.md` | Budgets/load plan · unit economics |
| `docs/COMMERCIAL_READINESS.md` · `LAUNCH_CHECKLIST.md` | Launch gates |
| `docs/INCIDENT_RESPONSE.md` · `docs/legal/` | Ops playbook · legal drafts (REQUIRES COUNSEL) |
| `docs/PHASE_01_LEDGER.md` | Phase 01 consolidation/stabilization audit, evidence, blockers |

## Environment variables

See `.env.example` — Supabase (`SUPABASE_URL`, `SUPABASE_ANON_KEY`,
server-only `SUPABASE_SERVICE_ROLE_KEY`), browser-safe
`VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY`, `APP_URL`, AI provider keys
(`OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GEMINI_API_KEY`), and Stripe
(`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_*`).

## Repository layout

```
api/            Serverless endpoints (Vercel) — same handlers run in dev
api/_lib/       http/auth/rbac/db/validate/audit/usage/billing/ingest + ai/
src/            React SPA (auth-gated dashboard)
public/widget.js  Embeddable customer-site widget
supabase/       Migrations 0001–0012 + RLS isolation test script
tests/          Vitest suites        evals/   AI evaluation dataset
docs/           Documentation set    scripts/  dev adapter + eval runner
```
