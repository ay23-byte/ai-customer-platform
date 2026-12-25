# ResolveAI — Sale Readiness Ledger

Mission: SALE-001 … SALE-007 — package ResolveAI as a buyer-ready,
source-code acquisition (sell the application itself, not a subscription
business). Protocol: audit → implement → test → focused commits/PRs →
verify CI → update this ledger. Credential-dependent live checks are
**BLOCKED**, never fabricated. Pre-revenue status is disclosed in all
sale materials; no customers, revenue, or performance claims are invented.

Base state at mission start (2026-12-25): PR #1 (commit `c1810de`) and
PR #2 (FINAL-001/005/006: `de97be8`, `293eb32`, `054e294`, `68b344e`)
merged to `main`; latest main CI run 51746889967 PASS. Environment holds
**no** Supabase/Stripe/AI/email credentials (verified by env scan).

## Status board

| ID | Workstream | Status | Evidence / blocker |
|----|-----------|--------|--------------------|
| SALE-001 | Database & authentication | **PARTIAL** — DB layer verified; hosted-auth BLOCKED | Re-ran 2026-12-25: `scripts/verify-postgres.py` **39/39** on real PostgreSQL 16.2 + pgvector 0.8.0 (fresh install 0001–0005, legacy serial→uuid upgrade, RLS isolation, all five roles' denials incl. owner/admin/agent/analyst/viewer paths, invites, last-owner guard, backup/restore, rate-limit RPC). Unit tests 89/89. BLOCKED: registration/login/logout/password-recovery/email-confirmation/session-expiry against a *hosted* Supabase Auth instance — no project credentials in environment. |
| SALE-002 | AI & chatbot functionality | Code complete incl. summarization; live verification **BLOCKED** | Providers (OpenAI/Anthropic/Gemini/compatible), embeddings, hybrid RAG + citations, PDF/DOCX/TXT/MD/CSV/URL ingestion with SSRF guards, widget, escalation all implemented in prior phases. **This mission:** conversation summarization added to `chat-service.js` (recent turns verbatim + older part summarized as labelled untrusted context, graceful degradation) with 9 new unit tests; history fetch fixed to latest-100 chronological in both chat endpoints. BLOCKED: any live provider inference/embedding/eval — no `OPENAI_*`/`ANTHROPIC_*`/`GEMINI_*` keys; eval runner exits BLOCKED by design. Multilingual = provider-dependent (prompts are language-agnostic), unverified live. |
| SALE-003 | Billing verification (Stripe sandbox) | **BLOCKED** (code + unit tests exist) | Webhook HMAC verification, idempotency, plan entitlements, checkout/portal wiring implemented; billing unit tests pass. BLOCKED: live sandbox checkout/webhook round-trip without `STRIPE_*` test keys. Live payments NOT activated. Buyer configuration documented in `docs/BILLING_GUIDE.md`. |
| SALE-004 | Marketing website | **Done** (screenshots pending capture) | Static site in `marketing/` (commit `f728cdc`): home, features, interactive labelled sample-data demo, how-it-works, use cases, pricing verbatim from `api/_lib/billing.js`, FAQ, docs links, contact (mailto), login/register app links, draft privacy/terms (`noindex`, counsel-review banners). No fabricated customers/testimonials/stats. Smoke-tested over local static server (all 200). Genuine screenshots remain BLOCKED in sandbox (no browser binary) — `marketing/capture-screenshots.mjs` supplied; hero visuals are labelled previews until captures are taken pre-listing. |
| SALE-005 | Security & final testing | Substantially done; staging items BLOCKED | Done & verified: distributed DB rate limiting (0005, harness-checked), CSP header, upload allowlist + magic-byte + size validation (parse-only; **no AV scanner — disclosed limitation**), `npm audit` 0 vulnerabilities + CI gate, RLS/RBAC verified on real PG, Playwright suite scaffolded + listing-clean. BLOCKED: full-lifecycle E2E execution and staging performance tests (no staging credentials); desktop/mobile E2E runs with the same blocker. |
| SALE-006 | Buyer-ready packaging | **Done** (Docker image build unverified — no Docker in sandbox) | Commit `3482561`: `scripts/server.mjs` smoke-tested (SPA/API/widget headers+CSP); Dockerfile + compose (YAML parse-validated; image build BLOCKED here, first buyer step); `scripts/package-release.sh` produced `resolveai-1.0.0.tar.gz` (228K, secret-check clean, SHA-256 recorded in session output); **clean-room rehearsal passed** — extracted archive → `install.sh` → 257 packages/0 vulns → tests → build → server 200 (rehearsal caught+fixed `.env.example` archive exclusion). Docs: ADMIN_MANUAL, TROUBLESHOOTING, KNOWN_LIMITATIONS, OWNERSHIP_TRANSFER, LICENSE_INVENTORY (247 pkgs). Version bumped to 1.0.0. |
| SALE-007 | Marketplace sales package | **Drafts complete**; submission pending seller authorization | `docs/marketplace/`: LISTING (title/descriptions/features/specs), FLIPPA, SIDEPROJECTORS, ACQUIRE (eligibility caveat), BUYER_FAQ, DUE_DILIGENCE (evidence index + commands), DEMO_VIDEO_SCRIPT (75s shot list), SALE_TERMS (draft, REQUIRES COUNSEL). **Pre-revenue disclosed everywhere; no valuation/customers/revenue invented; asking-price fields left for seller.** Nothing submitted. Screenshots/video remain pre-listing captures (blocked in sandbox, script+script supplied). |

## Evidence index

- Real-PostgreSQL verification: `scripts/verify-postgres.py` (39/39, also a CI job: "postgres · migrations + RLS on real PostgreSQL").
- Unit tests: `npm test` — 89 passing (rbac, rag, billing, ingest, http-providers, api-imports, ratelimit, chat-service).
- Static gates: `npm run typecheck` clean; `npm run lint` 0 errors; `npm run build` OK; `npm audit --audit-level=high` clean (CI gate).
- Prior-phase audits: `docs/COMMERCIAL_READINESS.md`, `docs/SECURITY_AUDIT.md`, `docs/AI_EVALUATION_REPORT.md` (live scores BLOCKED, not fabricated), `docs/COST_ANALYSIS.md`, `docs/FINAL_PRODUCTION_LEDGER.md`.

## External blockers (single list)

Missing sandbox/staging credentials: `SUPABASE_*` (hosted auth + staging),
`STRIPE_*` test keys (sandbox checkout/webhooks), `OPENAI_*`/`ANTHROPIC_*`/
`GEMINI_*` (live AI/evals), `RESEND_*`/`SMTP_*` (email flows),
`E2E_*` (Playwright execution), plus a browser binary for screenshots.
Each maps to exactly one BLOCKED item above; all other work continues.

## Change log

- 2026-12-25 — SALE-004/006/007 landed: marketing website (`f728cdc`),
  buyer packaging incl. clean-room install rehearsal (`3482561`),
  marketplace drafts (`docs/marketplace/`). Docker image build and
  genuine screenshots/video remain environmentally BLOCKED (no Docker/
  browser in sandbox) with scripts supplied; no listing submitted.
- 2026-12-25 — SALE-002 code: conversation summarization in chat service
  (provider-summarized older context, untrusted labelling, degrade-to-recent
  fallback), history fetch corrected to latest-100 chronological in
  `api/chat.js` + `api/widget-chat.js`; 9 unit tests (89/89 total).
- 2026-12-25 — Mission started; audit of merged main (PRs #1/#2, CI
  51746889967 PASS); SALE-001 DB evidence re-run 39/39 + 80/80 pre-existing
  tests green before new code.
