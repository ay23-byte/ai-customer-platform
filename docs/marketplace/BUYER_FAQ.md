# ResolveAI — Buyer FAQ (Phase 08.20)

Every answer reflects the shipped repository and its verified evidence.
The product is **pre-revenue: no customers, no revenue, no testimonials.**

**What does ResolveAI do?**
It trains an AI support agent on your documents/website, answers visitors
on your site with cited sources, and escalates to a human team inbox with
tickets when it cannot answer confidently. Includes an embeddable widget,
team inbox, analytics, usage plans and a REST API.

**What is included in the acquisition?**
Source code (SPA, API, workers, widget, marketing site), DB migrations
0001–0011, automated tests (388), CI workflows, deployment files
(Docker/Vercel/standalone Node), full documentation set, demo seed,
SBOM + third-party notices, and the due-diligence package. See
`docs/ACQUISITION_HANDOVER.md` for the deliverables checklist and what
cannot transfer (personal accounts, credentials, SaaS subscriptions).

**What technologies are used?**
React + TypeScript (Vite), Node.js serverless handlers (`api/*.js`) or
standalone Node server, Supabase (PostgreSQL + pgvector, PostgREST, Auth),
AI providers behind an abstraction (OpenAI/Anthropic/Gemini/OpenAI-compatible).

**Does it have existing customers? Does it generate revenue?**
No and no. It is a pre-revenue software product; no traction is claimed.

**What has been tested?**
388 automated tests; disposable-PostgreSQL suite 107/107 (fresh install,
RLS isolation, RPCs, restore); handler-level lifecycle E2E (all legs);
knowledge-format fixtures incl. crafted PDF/DOCX; security regression;
backup/restore rehearsal; clean-room install; three consecutive
acceptance-battery passes. Evidence: `docs/MASTER_TEST_REPORT.md`.

**Which integrations work?**
Implemented + contract-tested against mock receivers: website widget,
generic webhooks, email, Slack, Shopify, WooCommerce, WordPress, WhatsApp
connectors, REST API + outbound webhooks, Stripe billing logic. Per-workspace
"verified" status is earned only by a successful live connection test.

**Which integrations remain externally unverified?**
All live hops: real Shopify/WooCommerce/WordPress stores, Slack/WhatsApp
accounts, real SMTP delivery, live Stripe checkout, hosted Supabase Auth
email flows, live AI quality. Each needs your own accounts on staging
(procedures in the manuals). Nothing live is claimed as verified.

**What infrastructure is required?**
Node ≥20, a Supabase project (or local stack) with pgvector, `APP_URL`,
and one AI provider key for live answers. Stripe/SMTP only if you enable
billing/email. See `docs/OPERATING_COST_MODEL.md` for formulas.

**Can it be self-hosted?**
Yes — Docker image or plain `node scripts/server.mjs` (Supabase still
required as data/Auth layer; a local Supabase stack works). Vercel
serverless is the other supported path.

**Is the code maintainable?**
TypeScript frontend, modular backend (`api/_lib` services), migration-driven
schema, extensive tests + docs, hermetic test setup, CI gates. Start with
`docs/DEVELOPER_HANDOVER.md`.

**Can the product be customized?**
Yes — branding (widget colours/logo/name), per-agent prompts/tones/
thresholds/provider+model, plans catalogue in code, white-label via source.

**How are workspaces isolated?**
PostgreSQL RLS per table + handler-level membership/RBAC checks +
workspace-scoped API keys. Verified on real PostgreSQL with cross-tenant
probes (107-check suite).

**How are documents processed?**
Upload/URL/paste → validation (type/magic/size) → text extraction
(PDF/DOCX/TXT/MD/CSV/web) → dedupe → chunk → embed (1536-dim) → hybrid
(vector+keyword) retrieval. Failures retry then dead-letter without
destroying the live version. Details: `docs/KNOWLEDGE_INGESTION_GUIDE.md`.

**What are the AI limitations?**
Answers are only as good as your knowledge + chosen model; groundedness is
a heuristic biased to escalate; multilingual quality is model-dependent;
mock-mode demos are labelled simulated. No live quality claim is made.

**What security controls exist?**
RLS + RBAC, hashed/least-privilege API keys, signed webhooks (HMAC) +
idempotent Stripe handling, encrypted connector credentials, SSRF guards,
rate limiting, generic client errors, audit logging, dependency audit = 0
high. Phase 06 audit: 0 Critical/High. No certifications are claimed.

**Estimated operating requirements?**
Variables + formulas in `docs/OPERATING_COST_MODEL.md` (hosting tiers +
per-token inference; worked placeholder example included). Prices must be
verified with vendors at purchase time.

**What third-party services are optional?**
Stripe, SMTP provider, Slack/WhatsApp/marketplace accounts, AI providers
(one required only for live answers). The core runs keyless in honest
degraded/demo mode.

**Deployment process?**
`docs/BUYER_INSTALLATION_GUIDE.md`: Supabase project → migrations →
`.env` (validate with `npm run check:env`) → install/build → Vercel,
Docker, or standalone Node → smoke checklist.

**Ongoing maintenance required?**
Platform updates, dependency/security reviews, backup-restore rehearsals,
worker supervision, provider-key rotation. Schedule in
`docs/ADMINISTRATOR_MANUAL.md` §11.

**Remaining roadmap?**
`docs/PRODUCT_ROADMAP.md` — post-acquisition options (SSO, native mobile,
advanced reporting…); none are shipped claims today.
