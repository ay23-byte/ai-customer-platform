# ResolveAI — Implementation Ledger

Branch: `arena/fe861821-ai-customer-platform` (from `main @ 0150238`).
Status legend: PASS = implemented + verified by named evidence · PARTIAL =
implemented with a named gap · BLOCKED = needs credentials/infra/approval
identified below · FAIL = not done.

Verification run (2026-12-25, sandbox without Supabase/AI/Stripe credentials):
`npm test` 76/76 pass (46 domain tests + 30 module-import tests) ·
`npm run lint` 0 errors (85 `any` warnings on legacy prototype components) ·
`npm run typecheck` clean · `npm run build` succeeds ·
all 4 migrations pass PostgreSQL grammar parsing (pglast) ·
live dev-server probes: `/api/health` 200, all 12 protected APIs `401`
unauthenticated, cross-origin request `403`, webhook without secret `503`.

## Phase 1 — Security & multi-tenant architecture

| ID | Status | Evidence / files | Remaining |
|---|---|---|---|
| P1-001 Audit | PASS | `docs/REPOSITORY_AUDIT.md` (C1–C4, H1–H6, M1–M7), ARCHITECTURE, SECURITY_MODEL, this ledger | — |
| P1-002 Auth | PARTIAL* | `src/lib/{supabase,auth,auth-state}`, `components/Auth.tsx`, `api/_lib/auth.js` | *Live account lifecycle BLOCKED: needs Supabase project + SMTP. Google OAuth button wired (enable in dashboard). |
| P1-003 Multi-tenancy | PARTIAL* | `supabase/migrations/0001–0002`, `api/workspaces.js`, workspace-scoped handlers | *Live apply BLOCKED (no DB in sandbox). |
| P1-004 RLS | PARTIAL* | `0003_rls.sql`, `0004` RPC membership guard, `supabase/tests/rls_isolation.sql` | *Live isolation proof BLOCKED (same). |
| P1-005 RBAC | PASS | `api/_lib/rbac.js` + SQL mirror, invites/roles UI in `TeamSettings.tsx`, last-owner trigger | Live 2-user flow with staging. |
| P1-006 API security | PASS | `api/_lib/{http,validate,audit}.js`, CORS/headers/rate-limit/audit on all routes | Durable (Redis) rate limiting for multi-instance prod. |

## Phase 2 — AI engine

| ID | Status | Evidence / files | Remaining |
|---|---|---|---|
| P2-001 Providers | PARTIAL* | `api/_lib/ai/providers.js` (OpenAI/Anthropic/Gemini/compatible, stream, retry, fallback, cost) | *Live inference BLOCKED (no keys). |
| P2-002 RAG | PARTIAL* | `rag.js`, `match_knowledge_chunks` RPC, HNSW+GIN indexes, `knowledge.js` indexing pipeline | *Live retrieval BLOCKED (no DB/keys). |
| P2-003 Ingestion | PASS | `api/_lib/ingest.js` (PDF/DOCX/TXT/MD/CSV/URL/FAQ), SSRF unit tests | Malware AV scanning (medium, tracked). |
| P2-004 Conversation | PARTIAL | `chat-service.js` history/tone/citations/multilingual-by-provider | Conversation summaries not built; live multilingual BLOCKED with provider. |
| P2-005 Safety | PASS | Untrusted-data prompt framing, injection screening, groundedness gate (`tests/rag.test.js`) | Live red-team eval BLOCKED with keys. |
| P2-006 Escalation | PARTIAL | `api/tickets.js`, Tickets UI, auto-ticket on escalation | Email notifications BLOCKED (SMTP). |
| P2-007 Evaluation | PARTIAL | `evals/cases.jsonl`, `scripts/eval-runner.mjs`, `docs/AI_EVALUATION_REPORT.md` | Live scoring BLOCKED (keys + staging). |

## Phase 3 — Commercial product

| ID | Status | Evidence / files | Remaining |
|---|---|---|---|
| P3-001 Widget | PARTIAL* | `public/widget.js`, `api/widget*.js`, Widget settings UI | *External-site embed test BLOCKED (needs deployed staging + provider). |
| P3-002 Onboarding | PASS | `components/Onboarding.tsx` | — |
| P3-003 Dashboard | PASS | 13 views incl. tickets/widget/integrations/account; demo data removed | Visual e2e checks with staging. |
| P3-004 Billing | PARTIAL* | `api/billing*.js`, `api/_lib/billing.js` (signature/idempotency unit-tested) | *Sandbox checkout BLOCKED (no Stripe keys); tax setup before live. |
| P3-005 Plans | PASS | `PLANS` catalogue, pre-provider allowance enforcement, caps | Validate prices vs measured costs (COST_ANALYSIS). |
| P3-006 Analytics | PASS | `api/stats.js` real aggregates + CSV; definitions in API_REFERENCE | SQL rollups at scale (PERFORMANCE_REPORT). |
| P3-007 Integrations | PARTIAL | Widget/REST/webhooks ready; others honestly `not_configured` | Each adapter needs vendor credentials + verification. |

## Phase 4 — Production engineering & QA

| ID | Status | Evidence / files | Remaining |
|---|---|---|---|
| P4-001 Testing | PARTIAL | 76 Vitest tests (`tests/`), import-graph test, SQL parse in CI | DB integration + Playwright e2e BLOCKED (no DB/browser runners here). |
| P4-002 CI/CD | PASS | `.github/workflows/ci.yml` (lint/type/test/build/sql/secret scan) | Deploy job per environment (separate, manual promotion). |
| P4-003 Security hardening | PASS* | `docs/SECURITY_AUDIT.md` OWASP table | *Open mediums: AV scanning, CSP, durable rate-limit, live RLS proof. |
| P4-004 Performance | PARTIAL | Indexes/pagination/timeouts/caps | Load test BLOCKED (needs staging). |
| P4-005 Observability | PARTIAL | `/api/health`, logs, audit+usage trails | External error tracking/uptime BLOCKED ( vendor account). |
| P4-006 Backup/recovery | BLOCKED | Procedures + restore checklist in INCIDENT_RESPONSE | Needs staging DB to execute restore test. |
| P4-007 Cost control | PASS | Metering per turn, allowance enforcement, COST_ANALYSIS | Provider-side spend caps (operator setting). |

## Phase 5 — Launch preparation

| ID | Status | Evidence | Remaining |
|---|---|---|---|
| P5-001 Marketing site | FAIL | — (app shell only; auth screen carries product copy) | Build public pages: home/features/demo/pricing/docs/FAQ/contact. |
| P5-002 Branding | PARTIAL | In-app brand (logo mark, tokens in Tailwind classes), favicon + OG tags | Brand kit, screenshots, social graphics. |
| P5-003 Documentation | PASS | README + docs/ set (19 files) + `docs/legal/` drafts | Keep in sync per change. |
| P5-004 Legal/privacy | PARTIAL | `docs/legal/*` drafts (REQUIRES COUNSEL); export/delete controls live | Counsel review; DPA execution flow; subprocessors finalization. |
| P5-005 Marketplace | FAIL | Checklist in `docs/LAUNCH_CHECKLIST.md` only | Assets + listings (needs authorization to submit). |
| P5-006 Pilot | BLOCKED | Feedback loop design in LAUNCH_CHECKLIST | Needs staging + 5–10 businesses. |
| P5-007 Readiness audit | PASS | `docs/COMMERCIAL_READINESS.md` | Re-run after blockers clear. |

Score (verified PASS only): Phase 1: 3 PASS / 3 PARTIAL(live-blocked) ·
Phase 2: 2 PASS / 5 PARTIAL · Phase 3: 3 PASS / 4 PARTIAL ·
Phase 4: 3 PASS / 3 PARTIAL / 1 BLOCKED · Phase 5: 2 PASS / 2 PARTIAL / 2 FAIL / 1 BLOCKED.
No BLOCKED item is counted as complete.
