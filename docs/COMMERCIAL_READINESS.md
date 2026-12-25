# ResolveAI — Commercial Readiness Audit (P5-007)

Classification per requirement: PASS (with evidence) / FAIL / BLOCKED / N/A.
Evidence standard: PASS requires a test, probe, or artifact — not an assertion.
This audit reflects the state after the P1–P4 hardening branch; items that
need credentials/infrastructure I do not have are BLOCKED, never PASS.

## Phase 1 — Security & multi-tenancy

| ID | Requirement | Class | Evidence |
|---|---|---|---|
| P1-001 | Repository audit + docs | PASS | `docs/REPOSITORY_AUDIT.md`, ARCHITECTURE, SECURITY_MODEL, this ledger |
| P1-002 | Supabase Auth (register/login/logout/reset/verify/OAuth button/protected routes) | PASS* | Auth UI + `auth.tsx` wired to Supabase; \*live account flow BLOCKED on a real Supabase project (no credentials in sandbox). Token verification proven by 401 probes. |
| P1-003 | Multi-tenant schema + migrations | PASS (code) / BLOCKED (live apply) | `supabase/migrations/0001–0004` parse-verified; live `db push` needs Supabase project |
| P1-004 | RLS tenant isolation | BLOCKED (live proof) | Policies + RPC shipped; `supabase/tests/rls_isolation.sql` ready; API-level isolation unit+probe tested. No Postgres available to execute. |
| P1-005 | RBAC (5 roles, invites, role changes) | PASS (code) | Matrix unit-tested; endpoints + UI implemented; live two-user flow BLOCKED (no DB) |
| P1-006 | API security (validation, authn/z, rate limits, CORS, headers, audit) | PASS | Live probes: 401s, CORS 403, health; unit tests for limiter/validators |
| P1 acceptance | "Two workspaces cannot access each other's records" | BLOCKED live | Unit-tested workspace resolution; SQL script prepared. Must run on staging before launch. |

## Phase 2 — AI engine

| ID | Requirement | Class | Evidence |
|---|---|---|---|
| P2-001 | Provider abstraction (OpenAI/Anthropic/Gemini/compatible, streaming, fallback, costs) | PASS (code) | `api/_lib/ai/providers.js`; honest no-key refusal unit-tested. Live inference BLOCKED (no provider keys). |
| P2-002 | RAG (pgvector hybrid, citations, dedupe, versioning, reindex, delete propagation) | PASS (code) | chunker/RPC/index pipeline implemented + unit tests; live retrieval BLOCKED (no DB/provider) |
| P2-003 | Ingestion (PDF/DOCX/TXT/CSV/MD/URL/FAQ/text, SSRF-safe) | PASS (code) | `ingest.js` + unit tests incl. SSRF cases; malware scanning open (SECURITY_AUDIT) |
| P2-004 | Conversation intelligence (history, tone, citations, multilingual via provider, summaries via provider on demand) | PARTIAL | History/citations/tone/config implemented; summaries not built (provider can do it — queued); multilingual depends on live provider |
| P2-005 | Safety (grounded answers, injection resistance, escalation) | PASS (code) | System-prompt framing + screening + groundedness gate; unit-tested |
| P2-006 | Human escalation (tickets, assignment, notes, status) | PASS (code) | `tickets` + API + UI; notification **email** BLOCKED (no SMTP) — in-app queue works without promising email |
| P2-007 | Evaluation framework | PARTIAL | Dataset + runner + unit evals in CI; live scoring BLOCKED (no keys/deployment) |

## Phase 3 — Commercial functionality

| ID | Requirement | Class | Evidence |
|---|---|---|---|
| P3-001 | Embeddable widget (+ streaming, persistence, customization, domain controls) | PASS (code) | `public/widget.js`, `/api/widget`, `/api/widget-chat`; live embed on external site BLOCKED (no deployed staging + provider) |
| P3-002 | Guided onboarding | PASS | `Onboarding.tsx` (workspace → agent → knowledge → done) wired to real APIs |
| P3-003 | Dashboard pages (14 listed) | PASS | All views exist with real data; loading/empty/error states; no demo stats (hardcoded identity removed) |
| P3-004 | Real billing (Stripe hosted checkout/portal/webhooks, idempotent) | PASS (code) | Signature/idempotency/entitlement logic unit-tested; sandbox checkout BLOCKED (no Stripe keys) |
| P3-005 | Plans + server-side enforcement | PASS (code) | `PLANS` catalogue; allowance checked pre-provider; agent/seat caps tested. Prices provisional pending COST_ANALYSIS validation. |
| P3-006 | Real analytics (+ CSV, definitions) | PASS | `/api/stats` computed from events; definitions documented; CSV export implemented |
| P3-007 | Integrations | PARTIAL | Widget/REST/webhooks ready; shopify/wordpress-plugin/woocommerce/slack/whatsapp/email honestly `not_configured` with missing-credential notes |

## Phase 4 — Production engineering

| ID | Requirement | Class | Evidence |
|---|---|---|---|
| P4-001 | Automated testing | PASS (unit/API-import) | 76 Vitest tests in CI; DB/E2E tests BLOCKED (no DB/browser infra in sandbox) — scripts/fixtures ready where possible |
| P4-002 | CI/CD | PASS | `.github/workflows/ci.yml`: lockfile install, lint, typecheck, tests, build, SQL parse, secret scan |
| P4-003 | Security hardening (OWASP) | PASS with open items | `docs/SECURITY_AUDIT.md`; medium items tracked (AV, durable rate-limit, CSP, live RLS proof) |
| P4-004 | Performance/scalability | PARTIAL | Indexes, pagination, caps in place; load test BLOCKED (no staging) — plan in PERFORMANCE_REPORT |
| P4-005 | Observability | PARTIAL | Health endpoint, structured logs, audit/usage trails; external error tracking/uptime BLOCKED (no vendor account) |
| P4-006 | Backup/recovery | BLOCKED | Procedures documented; restoration test needs a staging DB |
| P4-007 | Cost control | PASS (code) | Usage metering, allowance enforcement, cost estimates + overrides; unit-economics doc |

## Phase 5 — Launch preparation

| ID | Requirement | Class | Evidence |
|---|---|---|---|
| P5-001 | Marketing website | FAIL | Product is the app itself (auth-gated); no public marketing pages built yet — honest gap, see LAUNCH_CHECKLIST |
| P5-002 | Branding/design system | PARTIAL | Name/logo mark/colors consistent in-app; favicon/OG present; full brand kit + screenshots pending |
| P5-003 | Documentation | PASS | README + 16 docs + legal drafts (this set) |
| P5-004 | Legal/privacy drafts + data controls | PARTIAL | Drafts in `docs/legal/` marked REQUIRES COUNSEL; export/delete/retention controls implemented; no certification claimed |
| P5-005 | Marketplace materials | FAIL | Not prepared (AppSumo/Product Hunt assets) — checklist only |
| P5-006 | Pilot (5–10 businesses) | BLOCKED | Needs staging + billing live; feedback mechanism = in-app tickets/support email TBD |
| P5-007 | This readiness audit | PASS | This document |

## Definition-of-done gate

NOT commercially ready yet. Blocking items, in order:
1. Supabase staging/prod projects + migration apply + live RLS isolation proof (P1-004).
2. One AI provider account (keys in staging) + live eval run (P2-001/007).
3. Stripe sandbox → live activation decision + tax configuration (P3-004/005).
4. SMTP for auth/invite/escalation emails (P1-002/P2-006).
5. Load test + backup-restore test on staging (P4-004/006).
6. Marketing site + marketplace assets (P5-001/005).
7. Pilot with 5–10 real businesses (P5-006).
