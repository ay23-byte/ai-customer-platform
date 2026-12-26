# ResolveAI — Product Specification (Phase 08.2)

## Identity

- **Product name:** ResolveAI
- **Version:** 1.0.0 (see `CHANGELOG.md`)
- **Purpose:** AI customer-support platform that answers website visitors
  from a business's own knowledge base (documents + website content) with
  cited sources, and escalates to a human team inbox with tickets when it
  cannot answer confidently.
- **Commercial stage:** **pre-revenue software product.** No paying
  customers, revenue history, testimonials or partnerships exist, and none
  are claimed anywhere in this package.

## Intended users

Businesses that answer repetitive customer questions on their website:
e-commerce stores, SaaS products, and agencies/operators running support
for multiple sites. Operators are the acquiring buyer (self-hosters or
SaaS hosts); end users are the buyer's support teams and their visitors.

## Core functionality (implemented and verified in the deterministic scope)

- Multi-tenant workspaces with role-based membership
  (owner/admin/agent/analyst/viewer), invites, ownership transfer,
  last-owner protection (enforced in PostgreSQL).
- AI agents with tone/system instructions/language/escalation-threshold
  configuration; provider abstraction (OpenAI, Anthropic, Gemini,
  OpenAI-compatible) with ordered fallbacks.
- Knowledge ingestion: PDF, DOCX, TXT, MD, CSV, FAQ, pasted text, website
  URLs (SSRF-guarded fetch, robots-aware, size-capped); indexing with
  embeddings (1536-dim) + hybrid (vector + keyword) retrieval; duplicate
  detection; failed indexing never destroys the serving version.
- Playground chat (streaming, citations, groundedness score, classified
  errors with retry) and an embeddable website widget (script tag, brand
  customisation, allowed-domains, kill-switch, key rotation).
- Human escalation → conversations/tickets → team inbox (assignment,
  priority, internal notes, human reply in-thread, resolution lifecycle).
- Analytics (volumes, AI-resolved vs escalated, tokens/cost estimates,
  channels, CSV export; CSAT shown only when real ratings exist).
- Usage metering + plan entitlements (Trial/Starter/Professional/
Business catalogue in `api/_lib/billing.js`), Stripe checkout/portal/
webhook billing (state changes only from signature-verified webhooks).
- REST API (`/api/v1`, API-key auth + scopes) with OpenAPI description,
  outbound webhooks (signed, retried, delivery ledger), inbound webhook
  gateway, and 8 connectors (website widget, generic, email, Slack,
  Shopify, WooCommerce, WordPress, WhatsApp) — see status split below.
- Background workers (knowledge indexing, integration delivery/sync),
  audit logging, structured observability events, health/readiness probes.

## Status split (no over-claiming)

| Category | Items |
|---|---|
| **Fully implemented & tested** (deterministic evidence, Phase 07/08) | Core product above: auth/RBAC logic, workspaces, agents, knowledge pipeline (incl. crafted PDF/DOCX fixtures), RAG + escalation + ticketing lifecycle, widget, analytics, usage metering, billing logic (mocked Stripe), API-key/webhook machinery (mocked transports), workers, security controls (RLS, rate limits, SSRF guards, audit), DB migrations 0001–0012 on real PostgreSQL, backup/restore scripts |
| **Implemented but externally unverified** | Hosted Supabase Auth email flows; live AI inference/embedding quality in any language; live Stripe checkout→subscription round-trip; real SMTP delivery; live connector stores/channels (Shopify/WooCommerce/WordPress/Slack/WhatsApp) — all need operator accounts/keys on staging |
| **Optional integrations** (need separate setup + authorisation) | Stripe billing, outbound/inbound webhooks, REST API keys, each connector, custom SMTP, Google OAuth |
| **Future roadmap** (not in this release) | See `docs/PRODUCT_ROADMAP.md` — e.g. enterprise SSO, native mobile apps, advanced reporting; nothing there is promised as shipped |

## Technical architecture (summary)

React + TypeScript SPA (Vite, route-level lazy chunks) → serverless
handlers (`api/*.js`, plain Node req/res, Vercel-compatible) **or** the
standalone Node server (`scripts/server.mjs`) / Docker image → Supabase
(PostgreSQL + pgvector, PostgREST, Auth) as the data/auth layer;
AI providers behind `api/_lib/ai/providers.js`; workers as standalone
Node scripts. Full detail: `docs/DEVELOPER_HANDOVER.md`,
`docs/ARCHITECTURE.md`.

## Deployment methods

1. **Serverless (Vercel)** — `vercel.json`; env per environment.
2. **Container standalone (Docker)** — multi-stage Dockerfile + compose
   (app only; Supabase external or self-hosted stack).
3. **Plain Node** — `npm run build && node scripts/server.mjs`.
Step-by-step: `docs/BUYER_INSTALLATION_GUIDE.md`.

## Operational requirements

Node ≥20; a Supabase project (or local Supabase stack) with pgvector;
`APP_URL`; at least one AI provider key for live answers (without one the
API honestly returns `503 ai_provider_not_configured`); Stripe keys only
for paid plans; SMTP only for email features. Placeholder/missing config
is reported by `/api/health` booleans and `npm run check:env` — the app
never pretends to be configured.

## Known limitations (summary — full list in `docs/KNOWN_LIMITATIONS.md`)

Answer quality depends on knowledge quality and the configured model;
groundedness is a heuristic biased toward escalation; browser/Docker/
hosted/live-provider verification is operator-pending (BLOCKED list in
`docs/PHASE_08_LEDGER.md` §6); the application expects Supabase
(Auth+PostgREST) — there is no raw-Postgres backend mode.
