# ResolveAI — Draft Product Listing (Phase 08.21)

**DRAFT for authorised owner review — not published anywhere.**
Commercial stage, stated plainly: **pre-revenue source-code product; no
customers, revenue, testimonials or partnerships.** No valuation or sale
outcome is implied. Integrations are described at their verified status.

## Short description

ResolveAI is a complete AI customer-support platform: train a chatbot on
your documents and website, answer visitors with cited sources via an
embeddable widget, and hand off to your team's inbox and tickets when the
AI should not guess. React/TypeScript app, Node API, Supabase (PostgreSQL
+ pgvector) backend, 401 automated tests, full documentation.

## Long description

ResolveAI gives a business a support agent that reads from the business's
own knowledge base — PDF/DOCX/TXT/Markdown/CSV uploads, pasted text and
website pages — then answers on the business's own site through a
brandable chat widget. Every answer carries citations; when retrieval
support is weak, the conversation escalates to a human with full context
as a ticket, instead of improvising.

The included product covers the whole support loop: multi-workspace
tenancy with role-based team access, AI agents (tone, instructions,
provider/model, escalation threshold), a Playground for safe testing,
team inbox and ticket management, analytics and usage metering, plan
entitlements with Stripe billing (checkout/portal/webhooks), a scoped
REST API with OpenAPI description, signed outbound webhooks, inbound
connector gateway, and eight connectors (website widget, generic, email,
Slack, Shopify, WooCommerce, WordPress, WhatsApp). Background workers
handle knowledge indexing and integration delivery/sync.

## Problem

Small teams answer the same questions repeatedly (returns, shipping,
account help) across chat/email, while generic chatbots invent answers or
need heavyweight enterprise contracts. Teams need grounded answers from
*their* documents, visible sources, and a clean human handoff.

## Capabilities & target users

- **Users:** e-commerce stores, SaaS products, agencies/operators,
  support teams of 2–25+ (plan catalogue in code: Trial/Starter/
  Professional/Business).
- **Verified core:** workspaces/RBAC, agents, knowledge ingestion +
  hybrid retrieval, cited answers + escalation, tickets/inbox, analytics,
  usage + billing logic, REST API/webhook machinery, security controls,
  migrations on real PostgreSQL, backup/restore, clean-room install.
- **Implemented, operator-verification pending:** live AI quality, hosted
  auth email flows, live Stripe, real SMTP, live connector stores/channels.

## Technology & deployment

React + TypeScript (Vite) · Node serverless handlers or standalone Node
server · Supabase PostgreSQL/pgvector/Auth · Docker image · Vercel-ready.
Self-hostable; isolated sample preview at `/?preview=demo`.

## Deliverables

Source archive (checksum-verified), migrations, tests + CI, manuals
(user/admin/developer/API/buyer-install), due-diligence package, SBOM +
third-party notices, demo seed, marketing site source. Personal accounts,
credentials and third-party subscriptions are not included (buyer
provisions their own). **Licence terms to be selected by the owner with
counsel — no licence file ships yet.**

## Known limitations & demonstration

Known limitations are disclosed in `docs/KNOWN_LIMITATIONS.md`; browser/
Docker/hosted verification items are listed as BLOCKED (external) in
`docs/PHASE_08_LEDGER.md`. Demonstrations: credential-free synthetic app preview at `/?preview=demo`, built-in marketing demo
(static, labelled sample answers) + seeded fictional workspace
(`docs/DEMO.md`). Screenshot/video production packages are prepared;
capture/recording is pending a browser-capable environment
(`docs/marketplace/SCREENSHOT_GALLERY.md`, `DEMO_VIDEO_SCRIPT.md`).
