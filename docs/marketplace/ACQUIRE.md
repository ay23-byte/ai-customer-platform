# Acquire.com Listing Draft — ResolveAI

> Draft only. Do not submit without explicit seller authorization.
> **Eligibility caveat:** Acquire.com typically lists revenue-generating
> businesses. ResolveAI is **pre-revenue**; confirm current eligibility
> (e.g. asset/code listings, or newer-project categories) before relying
> on this channel. No revenue figures exist or should be entered.

**Business name:** ResolveAI

**One-liner:** AI customer-support platform (source-code acquisition) —
embeddable RAG chatbot with human escalation, team inbox, and Stripe
subscription billing.

**Category:** SaaS / Software asset

**Financials:** Pre-revenue; $0 revenue, no customers at time of listing.
Cost model and pricing catalogue included in data room. Seller sets ask;
no valuation claimed.

**Summary for buyers**

A complete, documented codebase ready for a buyer to provision and launch:

- Multi-tenant SaaS architecture: workspaces, 5-role RBAC, invitations,
  audit logging, PostgreSQL RLS isolation (verified on real PostgreSQL,
  39-check harness in CI).
- AI layer: multi-provider (OpenAI/Anthropic/Gemini/compatible),
  streaming, hybrid retrieval with citations, groundedness-gated
  escalation to tickets, conversation summarization.
- Ingestion: PDF/DOCX/TXT/MD/CSV + website crawling with SSRF/robots
  protections.
- Monetisation-ready: Stripe checkout/portal, webhook-only subscription
  state, server-side plan limits (Trial→Business catalogue).
- Buyer packaging: Docker + Node production server, install script
  (clean-room rehearsed), admin/deployment/API/security manuals,
  marketing website, licence inventory, ownership-transfer checklist.

**Verification evidence available in data room:** CI history (lint,
typecheck, 89 unit tests, real-Postgres harness, audit gate), clean-room
install log, and `docs/SALE_READINESS_LEDGER.md`.

**Disclosure:** Live-verification items requiring buyer credentials
(Supabase hosted auth, AI providers, Stripe sandbox) are listed openly
in `docs/KNOWN_LIMITATIONS.md`. Optional integrations (Shopify/Slack/
WhatsApp) are framework-level.

**Reason for sale:** [Seller to complete]
