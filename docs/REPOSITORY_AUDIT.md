# ResolveAI — Repository Audit (P1-001)

Date: 2026-12-25 · Base commit audited: `0150238` ("first commit", branch `main`)
Method: full read of every source file in the prototype, dependency/config review,
local production build of the original code (passed), and live probes after remediation.

## Executive summary

The prototype was a single-page React dashboard plus ten Vercel serverless
handlers backed by Supabase. It presented as a finished SaaS product but had
**no authentication, no tenancy, no real AI, and simulated billing**. Anyone on
the internet could read, edit and delete all business data, mark invoices paid,
and change subscription plans. The frontend hard-coded a fictional workspace
("Acme Inc Store") and user ("Maya Chen", Admin · Owner). The committed
`index.html` also contained third-party session-recording/editing scripts
(rrweb from a CDN, posting to `designarena.ai`) that were not part of the product.

Architecture, security model and remediation mapping are in
`docs/ARCHITECTURE.md`, `docs/SECURITY_MODEL.md` and
`docs/IMPLEMENTATION_LEDGER.md`.

## Findings by severity

### Critical

| # | Finding | Evidence (original code) | Remediation |
|---|---------|--------------------------|-------------|
| C-1 | **No authentication or authorization on any API route.** Every handler in `api/*.js` executed privileged queries for anonymous callers. | `api/agents.js`, `conversations.js`, `knowledge.js`, `messages.js`, `settings.js`, `billing.js`, `stats.js` — no token check anywhere | Supabase JWT verification + workspace membership + RBAC on every endpoint (`api/_lib/auth.js`, `api/_lib/rbac.js`); RLS in Postgres (`0003_rls.sql`). Verified live: all protected routes now return `401` anonymously. |
| C-2 | **Unconstrained service-role key use.** `api/db-client.js` created a single service-role client used for reads *and* writes of everything, bypassing any RLS. Leaking this client pattern = full DB compromise. | `api/db-client.js` | Per-user JWT clients for tenant data (RLS enforced); service role restricted to narrow server-only operations (webhooks, usage recording, chat persistence, indexing). Module deleted. |
| C-3 | **Fake billing.** `PUT /api/billing {invoice_id}` marked any invoice `paid`; `PUT {plan_name,...}` changed plan/price/quotas from the browser. | `api/billing.js:6`, `src/components/Billing.tsx` ("Pay now", plan switch) | Removed. Billing state changes only via signature-verified Stripe webhooks (`api/billing-webhook.js`). Browser can only start hosted checkout / portal. `PUT/DELETE` return `410`. |
| C-4 | **No tenant isolation.** No `workspace_id` anywhere; one global dataset, one "first" subscription/settings row (`limit(1)`). Any user would see every business's data. | all handlers | `workspace_id` on every tenant table + membership-verified resolution (`pickWorkspaceId`) + RLS policies + workspace-scoped retrieval. Cross-tenant tests: unit (`pickWorkspaceId`) + SQL script (`supabase/tests/rls_isolation.sql`, live run blocked — see ledger). |

### High

| # | Finding | Evidence | Remediation |
|---|---------|----------|-------------|
| H-1 | **Wildcard CORS** (`Access-Control-Allow-Origin: *` with `Authorization` allowed) on every route. | all handlers | Origin allowlist from `APP_ALLOWED_ORIGINS`/`APP_URL` (`api/_lib/http.js`); public widget endpoints echo concrete origin only. |
| H-2 | **Keyword matching presented as AI**, with an invented `confidence` percentage (`42 + score*9 …`) driving escalation, messaging to customers ("I've created a priority ticket… will reply by email shortly") that could not be true. | `api/chat.js` | Real provider abstraction (OpenAI/Anthropic/Gemini/OpenAI-compatible) with streaming, fallback, token/cost accounting. No provider ⇒ `503 ai_provider_not_configured`, never a fabricated answer. Invented confidence replaced by a documented groundedness heuristic (`docs/AI_EVALUATION_REPORT.md`). |
| H-3 | **Error messages leaked internals** (`res.json({error: err.message})` — raw Postgres/PostgREST errors to clients) and stack traces logged with request content. | all handlers | Sanitized errors `{error:{code,message}}`; server-side logging without content/secrets. |
| H-4 | **Hard-coded identity/workspace in UI** ("Acme Inc Store", "Maya Chen", "Growth plan"). | `src/App.tsx` | Real Supabase session + workspace from API; workspace switcher; sign-out. Unconfigured deployments show an explicit configuration notice instead of a fake demo. |
| H-5 | **Third-party recording scripts baked into production HTML** loading rrweb from jsDelivr and posting analytics to `designarena.ai`, plus a DOM element-picker. | `index.html` lines 8–692 | Removed; `index.html` rewritten as a clean Vite shell with SEO/OG meta. |
| H-6 | **SSRF surface by design** (website ingestion advertised with no fetch at all in the prototype; any future naive implementation would fetch arbitrary URLs server-side). | `src/components/Knowledge.tsx` | Ingestion now implemented with SSRF guards: https-only, DNS private-IP blocking, redirect re-validation, size/time caps, robots.txt respect (`api/_lib/ingest.js`, unit-tested). |

### Medium

| # | Finding | Evidence | Remediation |
|---|---------|----------|-------------|
| M-1 | No request validation, size limits, or rate limiting; mass-assignment via hand-picked fields was partial only. | handlers | `api/_lib/validate.js` allowlist validators, body size caps, per-IP/user/workspace rate limits, pagination bounds. |
| M-2 | No audit logging of sensitive actions. | — | `audit_logs` + `logAudit()` on mutations (ids/enums only, IP hashed). |
| M-3 | Stats endpoints loaded entire tables (`select('*')` unbounded) — cost/DoS risk. | `api/stats.js` | Scoped, ranged queries with limits; see `docs/PERFORMANCE_REPORT.md`. |
| M-4 | Random agent assignment (`Math.random`) with no ticket object; escalation promised email follow-up that did not exist. | `api/chat.js` | Real `tickets` table, status/priority/assignment/internal notes; no delivery promises unless the action succeeded. |
| M-5 | `vite.config.ts` copied every `VITE_`/`NEXT_PUBLIC_` env var into `process.env` defines — an easy foot-gun for leaking server values into the client bundle. | `vite.config.ts` | Removed; only `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` are browser-exposed, by design. |
| M-6 | `db-wake.js` restore trigger with opaque env (`FULLSTACK_*`) — platform-specific hack in product code. | `api/db-wake.js` | Deleted with `db-client.js`; Supabase free-tier pause handling belongs in deployment runbook (`docs/DEPLOYMENT_GUIDE.md`). |
| M-7 | No tests, no CI, no lockfile discipline, template README. `package.json` named `vite-react-ts-fullstack`, version `0.0.0`. | repo root | Vitest suite (46→76 tests), GitHub Actions CI, committed lockfile, real README/.env.example. Prototype components were minified one-liners (`any`-typed) — retained where functional, flagged as typed-debt warnings in lint. |

### Low / informational

- `vercel.json` used `npm install --ignore-scripts` despite a lockfile now being exercised; changed to `npm ci`.
- Chunk size warning at build (>500 kB) — code-splitting is future work (`docs/PERFORMANCE_REPORT.md`).
- `react-router-dom` was a dependency but unused (view-state navigation). Retained; routing migration is future work.
- Legacy `agents` table conflated human staff and AI agents in the UI. Schema now models AI agents in `agents` and humans via `workspace_members`/`profiles`; the Team view was rewritten accordingly.
- `favicon.svg` was empty (0 bytes served as a valid-looking file in `public/` listing — actually 468 bytes of Vite default). Replaced branding is launch work (`docs/LAUNCH_CHECKLIST.md`).

## Verified-good aspects of the prototype (preserved)

- Stack choices (React 19 + Vite + Tailwind 4 + Supabase) are sound and retained.
- Dashboard/Knowledge/Inbox/Analytics component functionality (CRUD UX, filters, chat UI) was real against the API and has been re-pointed at the authenticated API with minimal, surgical patches rather than rewritten.
- `npm run build` passed before and after remediation.

## Dependency audit

Runtime: `@supabase/supabase-js`, `react`, `react-dom`, `react-router-dom`,
`framer-motion`, `lucide-react`, `tailwindcss` (+ Vite plugin). New:
`mammoth` (DOCX), `pdf-parse@1.1.1` (PDF; pinned because v2 changed its API —
import via `pdf-parse/lib/pdf-parse.js`). Dev: `vitest`. Licenses are permissive
(MIT/Apache-2.0 family) — re-verify at launch (`docs/COMMERCIAL_READINESS.md`).
Run `npm audit` in CI/scheduled jobs before commercial launch; no critical
advisories were observed at install time in this sandbox (`found 0 vulnerabilities`).
