# ResolveAI — Master Listing Copy

## Product title options

1. ResolveAI — AI Customer Support Agent (SaaS Source Code)
2. AI Chatbot Platform for Websites: RAG Knowledge Base, Widget, Inbox & Stripe Billing
3. White-Label-Ready AI Support Agent — Full Source Code Sale

## Short description (≈300 chars)

ResolveAI is a complete AI customer-support platform: train a chatbot on
your documents and website, answer visitors with cited sources, and
escalate to humans cleanly. Includes embeddable widget, team inbox,
tickets, analytics, Stripe subscriptions, full test suite and buyer
documentation. Pre-revenue; sold as source code with ownership transfer.

## Detailed description

**ResolveAI** is a production-structured AI customer support product,
sold as a complete source-code acquisition (not a subscription business).

The buyer receives a working application: visitors chat with an AI agent
on the customer's website; the agent retrieves answers from the business's
own knowledge base (PDF, Word, text, CSV, website pages) using hybrid
semantic + keyword search, cites its sources, and escalates to a human
ticket with full context when it cannot answer confidently.

**What's included**

- React + TypeScript dashboard (auth, workspaces, knowledge, inbox,
  tickets, analytics, billing, team settings) and a shadow-DOM embeddable
  widget (`public/widget.js`) for any website.
- Serverless API (Vercel-style handlers, also runnable via a bundled
  Node production server / Docker) with session auth, workspace RBAC
  (owner/admin/agent/analyst/viewer), audit logging and rate limiting.
- Multi-provider AI layer (OpenAI, Anthropic, Gemini, OpenAI-compatible)
  with streaming, provider fallback over configured keys only, cost
  estimation, conversation summarization, and prompt-injection screening.
- PostgreSQL schema + migrations 0001–0005 with row-level security,
  hybrid retrieval RPC, and a legacy-database upgrade script.
- Stripe subscription billing wired for verified-webhook-only state
  changes and server-side plan-limit enforcement.
- Marketing website (static HTML/CSS/JS) with an interactive sample demo
  and draft legal pages.
- Verification: 89 unit tests; a real-PostgreSQL harness (39 checks:
  fresh install, tenant isolation, roles, invites, backup/restore, legacy
  upgrade) running in CI; Playwright E2E suite scaffolded for staging;
  `npm audit` clean (0 vulnerabilities) with a CI gate.
- Full documentation set: deployment, admin, API, architecture, security,
  troubleshooting, known limitations, licence inventory, ownership
  transfer checklist, and this sales package.

**Deployment options:** Vercel + Supabase (recommended, documented), or
the bundled Docker/Node server with a Supabase-compatible backend.

## Feature list

- AI answers grounded in your knowledge, with per-answer citations
- Human escalation → tickets with full conversation context
- Knowledge ingestion: PDF, DOCX, TXT, Markdown, CSV, website URLs
  (SSRF/robots/size protected)
- Embeddable chat widget for any site (incl. WordPress/WooCommerce/
  Shopify via the same snippet)
- Team inbox, assignments, roles & permissions, email invitations
- Analytics: resolved vs escalated, popular questions, usage per agent
- Subscription plans (Trial/Starter/Professional/Business catalogue)
  with server-side limits; Stripe checkout + customer portal
- Multilingual responses (model-dependent)
- Conversation summarization for long threads
- Security: RLS tenant isolation, RBAC on every endpoint, hashed audit
  trail, upload validation, distributed rate limiting, CSP headers
- Data export & account/workspace deletion controls

## Technical specifications

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Vite 7, Tailwind CSS 4, lucide-react |
| API | Node 22 serverless handlers (`api/*.js`), runnable via `scripts/server.mjs` |
| Database/Auth | PostgreSQL 16 + pgvector via Supabase (Auth, PostgREST, RLS) |
| AI | OpenAI / Anthropic / Gemini / OpenAI-compatible (fetch-based, streaming SSE) |
| Billing | Stripe (API + webhooks, no SDK — HMAC verified in-repo) |
| Tests | Vitest (89 tests), real-PostgreSQL harness (39 checks), Playwright (staging) |
| CI | GitHub Actions: lint/typecheck/test/build, SQL parse, secret scan, dependency audit, Postgres verification |
| Packaging | Dockerfile, docker-compose, install & release-archive scripts |

## Financials disclosure

**Pre-revenue.** No paying customers and no revenue history exist at the
time of sale. Operating-cost estimates per plan are documented in
`docs/COST_ANALYSIS.md`; the buyer sets final pricing. No valuation is
claimed in this package — the seller sets the asking price.

## Verification status (honest)

Verified by the seller with evidence (see `DUE_DILIGENCE.md`):
database migrations & RLS on real PostgreSQL, backup/restore, legacy
upgrade, unit/integration suites, production build, dependency audit,
clean-room install rehearsal from the release archive.

Credential-gated (buyer to verify after provisioning — code complete):
hosted Supabase Auth email flows, live AI provider responses/evals,
Stripe sandbox checkout round-trip, marketplace screenshots/video
capture. Optional integrations (Shopify/Slack/WhatsApp) are
framework-level and disclosed as such.

## Reason for sale

[Seller to complete — e.g., focus shift / portfolio reallocation.]
