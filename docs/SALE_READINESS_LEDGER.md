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

| PHASE-03 | Professional frontend & UI/UX completion | **Substantially complete in-sandbox**; browser/staging evidence BLOCKED | 157/157 tests, 79/79 PG harness (0001–0008), lint/typecheck/build/audit clean; Playwright specs list (15) but execution BLOCKED (no browser/staging); hosted 0008 apply BLOCKED. `docs/PHASE_03_LEDGER.md` |

## UI/UX mission overlay (2026-12-25, design-system pass)

Primary reference: buyer-supplied dashboard screenshot described as dark
navy sidebar, purple→magenta gradient branding, light-grey canvas, white
rounded cards, purple/emerald charts. (No image file reached the sandbox;
implemented against the written design system + existing shell tokens.)

| # | Requirement | Status | Evidence |
|---|-------------|--------|----------|
| 1 | Preserve sidebar/hierarchy | Done — existing shell retained (slate-950 navy sidebar, violet→fuchsia logo gradient, `#F4F5FA` canvas, white rounded cards) | `src/App.tsx` |
| 2 | Every nav item functional | Done — incl. `AI Agents` now deep-scrolls to the agents section and agents can be created in-page (`POST /api/agents` form in Team view); Demo Workspace added | `TeamSettings.tsx`, `App.tsx` |
| 3 | Components wired to real APIs | Verified by audit — every view calls authenticated APIs; no mock data in production views | component audit (no Math.random/hard-coded identities found) |
| 4 | Real workspace/user identity | Verified — workspace switcher + names from `/api/workspaces`; user from Supabase Auth (`display_name`/email) + membership role | `App.tsx` sidebar/header |
| 5 | Real analytics calculations | Verified — `/api/stats` aggregates conversations/messages/usage/tickets in SQL-side JS over DB rows; groundedness labelled as heuristic, CSAT `—` when n=0 | `api/stats.js`, `Analytics.tsx` |
| 6 | Loading/empty/error/success states | Verified present on Dashboard/Knowledge/Inbox/Tickets/Analytics/Billing/Widget (skeletons, error banners, empty states, toasts); new search/notifications/demo states follow same patterns | components |
| 7 | Analytics layout preserved | Done — layout unchanged; knowledge bars switched to emerald gradient for purple/emerald pairing | `Analytics.tsx` |
| 8 | Functional search (conversations/knowledge/invoices) | **Implemented** — header combobox, debounced real queries (`?q=` server-side for conversations/knowledge with new `sanitizeSearch` PostgREST-injection hardening; invoices filtered from billing payload), keyboard navigation, deep-links into Inbox/Knowledge/Billing with highlight+scroll | `App.tsx`, `api/_lib/validate.js`, `tests/search.test.js` (92/92 total) |
| 9 | Notifications + account menus | **Implemented** — bell with escalated badge + dropdown (escalated conversations + open tickets, real APIs, empty/loading states); account dropdown (real identity/role, Profile & Security, Billing, Sign out) | `App.tsx` |
| 10 | Consistent styling | Preserved — existing Tailwind token usage retained; new UI reuses it | — |
| 11/12 | Labelled demo workspace, isolated | **Implemented** — `DemoWorkspace` view: synthetic dataset computed in-component, amber DEMO banner, SAMPLE nav chip, **zero API calls/writes** | `src/components/DemoWorkspace.tsx` |
| 13 | Matching marketing website | Done (prior SALE-004); same violet→fuchsia identity; link check: Login/Register wired to app URL config | `marketing/` |
| 14 | Security controls preserved | Done — no auth/RBAC/RLS paths weakened; search terms sanitized server-side; search/notifications use membership-scoped endpoints | `api/conversations.js`, `api/knowledge.js` |
| 15 | Genuine screenshots | **BLOCKED in sandbox** (no browser binary; CDN not reachable) — capture fixed to real `?view=` routing + demo shot; visual-acceptance Playwright spec added (4 viewports × 8 views, overflow assertions + PNG capture) and listing-verified (9 tests). Pixel comparison vs reference BLOCKED until browser+staging available | `e2e/visual.e2e.ts`, `marketing/capture-screenshots.mjs` |

Verification this pass: typecheck clean, lint 0 errors (any-warnings are
pre-existing style debt, +27 from new shell code), unit tests 92/92,
production build OK, dev-server smoke 200 (app + API health + marketing).
Visual/responsive *execution* (Playwright at 4 widths) remains BLOCKED on
browser + staging credentials — not claimed as verified.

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
- 2026-12-26 — **Phase 03: Professional Frontend & UI/UX Completion**
  (tasks 03.1–03.23). Full audit ledger `docs/PHASE_03_LEDGER.md` (35+
  findings incl. 4 high-severity false-success/data-loss bugs fixed:
  Inbox draft clearing, ticket note clearing, Bot Settings fake "Saved",
  silent feature failures). Design system + URL-routed shell + every page
  completed against real APIs (Dashboard/Inbox/Tickets/AgentsManager/
  Knowledge/Playground streaming/Widget preview/Analytics/Integrations/
  Team/Auth/Onboarding). Migration `0008` (ticket `pending`, widget
  launcher position/enabled). Evidence: typecheck clean, lint 0 errors,
  **157/157** tests (incl. 21 new jsdom component tests), build OK
  (main chunk 671KB→519KB via lazy routes), audit 0 vulns, check-sql 8/8,
  PostgreSQL harness **79/79** (0001–0008). BLOCKED unchanged: Playwright
  execution + genuine screenshots (no browser/staging), hosted Supabase
  0006–0008 apply + Auth/SMTP, live AI/Stripe. Docs: DESIGN_SYSTEM,
  FRONTEND_ARCHITECTURE, UI_COMPONENT_GUIDE, ACCESSIBILITY_REPORT,
  FRONTEND_TEST_REPORT, USER_GUIDE. Phase 04 recommendation:
  per-agent analytics dimension + inbox internal notes API + hosted
  verification sprint (see PHASE_03_LEDGER §3/§4).

- 2026-12-26 — **Phase 02 (database/auth/multi-tenancy)** on PR #4 branch:
  full schema audit → migration `0007` (guarded NOT NULL tenancy, legacy
  timestamp repair, invite cancel + pending-unique, usage FK, indexes,
  column least-privilege, transfer/leave RPCs, advisory-locked
  last-owner guard, profile repair/email-sync); auth reset-flow fix +
  friendly error mapping + resend confirmation; export eq()-bug fixed
  (batched, secrets excluded), PUT /api/me profile management,
  sole-owner-safe account deletion (409), invite list/cancel/replace,
  archive/restore, required delete confirmation; stats.js SQL counts +
  windowed fetches; backup/restore scripts (sandbox round-trip proven).
  Evidence: **136/136** unit tests, **79/79** PostgreSQL harness
  (fresh + legacy upgrade + backfill/re-run + restore isolation),
  typecheck/lint/build/audit clean. Docs: `PHASE_02_LEDGER.md`,
  `AUTHENTICATION_GUIDE.md`, `RBAC_PERMISSION_MATRIX.md`,
  `MULTI_TENANT_ARCHITECTURE.md`, `BACKUP_AND_RECOVERY.md`.
  BLOCKED (unchanged): hosted Supabase apply + real-JWT paths, hosted
  Auth/SMTP execution, Playwright/screenshots, Docker build. Phase 02
  is *substantially* complete in-sandbox; formal completion needs the
  hosted evidence in `docs/PHASE_02_LEDGER.md` §4.
- 2026-12-26 — **Phase 01 (consolidation & stabilization)** on PR #4 branch:
  main merged (`8348629`, conflicts resolved losslessly); cross-platform
  `.env` loading (`scripts/env-file.mjs`, dev boots with/without `.env` —
  live-smoke-proven); chat persistence hardening (`persistTurnMessages`
  normalizers + idempotency dedupe + explicit errors, 11 tests); reindex
  utility refactored (`scripts/reindex-lib.mjs`, guarded `--workspace`/
  `--confirm`, 11 tests); migration `0006` least-privilege grants (anon/
  PUBLIC revoked, RLS untouched) with 10 new harness checks; `.env.example`
  audit-complete; CI Windows matrix + `scripts/check-sql.py`. Evidence:
  **119/119** unit tests, **49/49** PostgreSQL harness, typecheck clean,
  lint 0 errors, build OK, `npm audit` 0 vulns. Full detail:
  `docs/PHASE_01_LEDGER.md`. BLOCKED (unchanged): hosted Supabase/Stripe/AI/
  email verification, Windows execution until first windows-latest CI run,
  Docker image build, Playwright/screenshots (no browser/Docker in sandbox).
  Phase 01 is *substantially* complete; Windows CI evidence attached
  (runs `51902741586` + `51903200460`: windows-latest + ubuntu + postgres
  all green, incl. no-`.env` dev-boot smoke on both OSes). Formal
  completion still needs the hosted-0006 apply evidence on PR #4.
- 2026-12-25 — UI/UX pass: real global search (+sanitizeSearch hardening),
  notifications + account menus, demo workspace, agents deep-link + create
  form, emerald analytics bars, visual E2E spec. 92/92 tests, lint 0 errors.
  Visual execution/screenshots BLOCKED (no browser in sandbox).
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

- 2026-12-26 — **Phase 04: production-grade AI engine & RAG** — normalized
  provider layer (categorized errors, bounded retries, response validation,
  deterministic mocks); structure-aware unicode chunking (headings/lists/
  tables/FAQ, metadata, dedupe); versioned indexing with batched embeds and
  Postgres-backed jobs (`knowledge_jobs` + lease worker) so failed indexing
  never destroys serving knowledge; embedding-space-safe retrieval v2
  (migration `0009`, verified on real PostgreSQL); groundedness v2 with
  numeric-consistency + citation verification; cached/incremental
  conversation summaries; truthful escalation (no ticket claim without a
  ticket); verification-aware streaming (nothing shown before verification
  + persistence, Playground and widget); atomic usage reservations;
  allow-list observability logging; 128-case labelled eval dataset with a
  gated deterministic mock-pipeline runner (111/128, recall 0.964,
  escalation P/R 0.923/0.800, zero forbidden/isolation violations) and a
  separate still-BLOCKED live runner; mock performance benchmarks. Evidence:
  **250/250** unit tests, **94/94** PostgreSQL harness, typecheck clean,
  lint 0 errors, build OK, audit 0 vulns. Full detail:
  `docs/PHASE_04_LEDGER.md`, `docs/AI_EVALUATION_REPORT.md`,
  `docs/AI_PERFORMANCE_REPORT.md`. BLOCKED (unchanged): live provider/eval
  verification, hosted Supabase 0006–0009 apply + real Auth/SMTP/Stripe,
  Playwright/browser execution, Docker.

## Phase 06 — Enterprise Security, Privacy and Production Hardening

Defensive audit of the entire Phases 01–05 surface complete: **0 Critical /
0 High** findings; 4 Medium + 2 Low-Medium + 9 Low fixed with regression
tests (`tests/security-phase06.test.js`, 27 tests; suite **340/340**),
verify-postgres **107/107**, `npm audit` 0 vulnerabilities, SBOM generated
(394 components, `npm run sbom`). New docs: `THREAT_MODEL.md`,
`API_SECURITY_MATRIX.md`, `TENANT_ISOLATION_REPORT.md`,
`SECRET_MANAGEMENT.md`, `DATA_PRIVACY_ARCHITECTURE.md`,
`DATA_RETENTION_POLICY.md`, `DEPENDENCY_SECURITY_REPORT.md`,
`PHASE_06_LEDGER.md`. CI actions SHA-pinned; live static-server traversal
probes pass. BLOCKED (unchanged): hosted Supabase 0006–0010 + restore
drill, live SMTP/Stripe/AI/connector verification, Docker, Playwright.
Recommendation: Phase 07 (hosted staging verification + go-live) should
start only once the operator supplies a staging Supabase project and
provider credentials.

---

## Phase 07 overprint (2026-12-26) — production acceptance

RC `1.0.0-rc.1`, acceptance-tested at `b34a589`. Deterministic evidence:
388/388 tests, 85.07% statement coverage on critical backend (`api/_lib`),
107/107 disposable-PostgreSQL checks (PG 16.2/pgvector 0.8.0, migrations
0001–0010), mock AI eval 111/128 gates-pass (NOT live quality), lifecycle +
knowledge-format + reliability suites green, backup/restore rehearsal 12/12,
clean-room buyer install exit 0, **3 consecutive acceptance-battery PASS**,
`npm audit` high = 0, SBOM 395 components. Defects found & fixed: P07-D1
buyer-install test-env leakage (High), P07-D2 placeholder-config honesty,
P07-D3 PDF pooled-buffer extraction, P07-D11 Docker runtime COPY.

Still **BLOCKED (externally)** and not claimed: real-browser/responsive/
axe execution, Docker build/run, hosted Supabase Auth email flows, live AI
quality/embedding calls, live Stripe/SMTP/connector stores. Sale materials
must keep the pre-revenue disclosure and must not convert the above
BLOCKED items into claims. Full detail: `docs/PHASE_07_LEDGER.md`.

---

## Phase 08 overprint (2026-12-26) — commercial packaging complete

ResolveAI **1.0.0** packaged for source-code acquisition: full audit
(ledger 08), product specification (pre-revenue, stated plainly),
buyer installation guide (Windows/Linux/macOS/Docker/serverless),
one-command installers (POSIX `--dev` + Windows `.ps1`), user/
administrator/developer manuals, API documentation package, marketing
site accuracy pass (+ integrations section), verified demo seed
(10/10 rehearsal), technical due-diligence package, ownership/license
inventories + generated third-party notices (395 components), operating
cost model (variables only), acquisition handover framework, buyer FAQ,
draft listing/presentation, video production package (recording pending),
screenshot gallery manifest (capture BLOCKED — no browser), final buyer
delivery package with manifest + SHA-256 checksums.

Engineering fixes: migration 0011 (P08-D1 workspace-delete guard — real
PostgreSQL had rejected every workspace deletion), verify-postgres
harness complement-exclusion (107/107 restored). Zero unresolved
Critical/High in deterministic scope.

Remaining owner/counsel/external items: application licence selection
(F-08-01), commercial eligibility (F-08-02), domain/trademark (F-08-04),
and hosted verification (browsers/Docker/live providers). Commercial
readiness is conditional on those — see
`docs/FINAL_PRODUCT_READINESS_REPORT.md`. No listings, accounts,
agreements or transfers were executed by the agent.
