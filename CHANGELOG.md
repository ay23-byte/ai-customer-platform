# Changelog

## 1.0.0 — Phase 08: Commercial Source-Code Packaging & Buyer Handover (2026-12-26)

Final commercial release. RC 1.0.0-rc.1 (Phase 07) promoted after the
Phase 08 packaging pass; see `docs/PHASE_08_LEDGER.md` and
`docs/FINAL_PRODUCT_READINESS_REPORT.md`.

- Packaging: versioned source archive + buyer delivery package
  (`scripts/build-buyer-package.sh`, SHA-256 manifest in
  `docs/marketplace/PACKAGE_MANIFEST.md`); THIRD_PARTY_NOTICES generated
  from the SBOM; license inventory refreshed.
- Product/demo: fictional [DEMO] workspace seed + reset
  (`supabase/demo/`, rehearsal-verified 10/10); one-command installers
  (POSIX `--dev`, Windows `install.ps1`).
- Fixes: migration 0011 — real PostgreSQL rejected every workspace
  deletion through the last-owner guard cascade (P08-D1); verify-postgres
  harness creation-time-defaults modelling fix (107/107 restored).
- Docs: product specification, buyer installation guide, user/
  administrator/developer manuals, API documentation package, technical
  due-diligence package, ownership/license inventories, operating cost
  model, acquisition framework, buyer FAQ/listing/presentation drafts,
  demo-video production package, screenshot gallery manifest (capture
  BLOCKED — no browser in seller sandbox; no mockups substituted),
  final readiness report, roadmap.
- Marketing: accuracy pass (hero claim, integrations section); pricing
  verified against the in-code plan catalogue.
- Status: pre-revenue product; hosted/browser/Docker/live verification
  items remain BLOCKED-external as documented. No licence file ships —
  owner selection required (flag F-08-01).


## Unreleased — Phase 07: Full End-to-End Acceptance & Production Release Verification (2026-12-26)

Release candidate **1.0.0-rc.1** (acceptance-tested at `b34a589`; see
`docs/PHASE_07_LEDGER.md`, `docs/MASTER_TEST_REPORT.md`).

- Verification: 388/388 tests; coverage on `api/_lib` 85.07% statements
  (from 77.29%); disposable-PostgreSQL 107/107 (PG 16.2, pgvector 0.8.0,
  migrations 0001–0010); mock AI eval 111/128 gates pass; lifecycle,
  knowledge-format (crafted PDF/DOCX), reliability suites added; backup /
  restore rehearsal 12/12 via shipped scripts; clean-room install exit 0;
  three consecutive deterministic acceptance runs PASS.
- Fixes: hermetic Vitest config (buyer-install `.env` leakage, P07-D1);
  placeholder env values count as not configured (`looksPlaceholder`,
  P07-D2); PDF extraction hardened against pooled Buffers (P07-D3);
  Dockerfile runtime COPY completeness (P07-D11); health readiness probe
  (`database_reachable`, version); graceful SIGTERM drain; `check-env`
  validator; Playwright firefox/webkit projects; credential-gated
  staging-E2E + tag-release CI workflows.
- Removed unused deps `framer-motion`, `react-router-dom`.
- BLOCKED (not claimed): real-browser/responsive/axe runs, Docker build,
  hosted Supabase, live AI/Stripe/SMTP/connector verification.


## Unreleased — Phase 06: Enterprise Security, Privacy & Production Hardening (2026-12-25)

Defensive audit + remediation across the whole platform (see
`docs/PHASE_06_LEDGER.md`): 0 Critical/High findings; fixed Mediums —
X-Forwarded-For trust (rate-limit/audit spoofing), raw DB/RPC error leakage
to clients, Host-header poisoning of Stripe return URLs, unlimited
knowledge-write/reindex abuse paths — plus SSRF IPv6-literal bypass,
robots.txt timeout/redirect hardening, extraction caps, separator-aware
static-path traversal fix, Stripe-webhook IP rate limit, CORS
Idempotency-Key allowance, malformed-APP_URL availability guard, unified
https URL validation for avatar/logo, CI actions SHA-pinned, installer
migration range corrected, `.env.example` completed for Phase-05
variables. New: threat model, API security matrix, tenant isolation
report, secret management, privacy/retention/dependency reports, SBOM
(`docs/SOFTWARE_BILL_OF_MATERIALS.json` via `npm run sbom`), and
`tests/security-phase06.test.js` (27 tests; suite 340/340).
Hosted/live verification items remain BLOCKED (no sandbox credentials).

## Unreleased — Phase 05: Secure REST API, Webhooks & Omnichannel Integrations (2026-12-26)

Scoped public REST API at `/api/v1` (SHA-256-hashed, revocable, expirable
API keys with least-privilege scopes, per-key rate limits, pagination
envelopes, `Idempotency-Key` creates backed by the event outbox, OpenAPI
3.1 at `GET /api/openapi` guarded against route drift). Reliable internal
event system: every business mutation appends a redacted snapshot to the
new `event_outbox` (migration `0010_phase05_integrations.sql`) and fans
out automatically to signed outbound webhooks — HMAC-SHA256 `t=/v1=`
scheme, SSRF guards, delivery ledger, bounded exponential retries with
`Retry-After`, manual retry, secret rotation; secrets AES-256-GCM
encrypted at rest (fail-closed without `INTEGRATION_ENCRYPTION_KEY`,
legacy plaintext migrates on rotate). Secure incoming receiver
(`POST /api/webhooks/incoming`): signature-first verification,
insert-first dedupe ledger, per-event outcomes, WhatsApp hub handshake.
Unified omnichannel ingestion (normalized messages, find-or-create
conversations, external-id uniqueness) behind Slack and WhatsApp
connectors plus a generic signed connector. Provider connectors with
fixture-tested contracts — Shopify/WooCommerce/WordPress-posts catalog
sync into versioned knowledge via the reusable sync engine (run ledger,
resume cursor advances only on completed runs, partial failures never
roll back valid records), Slack notifications, opt-in-gated WhatsApp
messaging (no broadcast path), WordPress widget plugin package, and a
provider-independent email queue on the mock transport. Widget
completed: dashboard kill-switch/launcher position now reach the embed,
optional lead name/email persisted and sent, drafts survive failed
sends, Escape/aria hardening. Background recovery via
`scripts/integrations-worker.mjs`; network-free contract smoke via
`scripts/verify-integrations.mjs`. Dashboard rewritten around computed
per-workspace statuses — stored credentials never count as connected,
and every live provider verification remains operator-BLOCKED and
labelled as such. Evidence: 313/313 tests, 107/107 PostgreSQL harness
checks, typecheck clean, lint 0 errors, audit 0, local verification 20/20.

## Unreleased — Phase 04: Production-Grade AI Engine & RAG Architecture (2026-12-26)

Providers normalized (categorized `ProviderError`s, capped `Retry-After`
retries, response-shape validation, CRLF-tolerant SSE, dimension registry,
deterministic mock embeddings). Ingestion hardened (structure-preserving
HTML, RFC-4180 CSV, friendly PDF/DOCX errors, unicode normalization,
streaming-capped URL fetch) with structured chunking (headings/lists/
tables/FAQ, number-safe sentences, overlap, full per-chunk metadata).
Versioned indexing + migration `0009_phase04_ai_rag.sql`: per-chunk
`doc_version`/`embedding_model`/`embedding_dim`, space-safe retrieval RPC
v2, `knowledge_jobs` with lease-claim worker, atomic `reserve_ai_message`,
message idempotency index, conversation-summary cache. Chat turns reserve
before generation and settle/release exactly once; streaming is
verification-aware (buffered until grounded + persisted, Playground and
widget); escalation never claims a ticket that was not created; citations
distinguish verified vs provenance-only; groundedness v2 separates lexical
and numeric signals. Allow-list structured logging with correlation ids.
Evaluation: deterministic 128-case dataset (`evals/`, EN/Hindi/Hinglish)
+ mock-pipeline runner with regression gates (111/128 pass, zero
forbidden/isolation violations) — live runner remains BLOCKED without
staging; mock performance benchmarks added. Evidence: 250/250 tests,
94/94 PostgreSQL harness checks, typecheck clean, lint 0 errors, audit 0.


## Unreleased — Phase 03: Professional ResolveAI Frontend and Complete UI/UX (2026-12-26)

Full frontend audit + completion (tasks 03.1–03.23). Design system
(`src/components/ui.tsx` primitives, `@theme` tokens) applied across every
page; shell gained pushState URL routing with focus deep-links
(`?view=&conv=&kb=&inv=&ticket=`), collapsible persisted sidebar, mobile
drawer, breadcrumbs, Ctrl+K grouped search with tickets + highlighting,
real notifications deep-linking to records, role-aware nav, account menu.
Pages completed: Dashboard (period selector, accessible charts, honest
all-time vs period labeling, CSAT only when collected), Inbox (full
filter/sort/pagination, 3-panel + mobile sequential, citations, linked
tickets, **reply drafts preserved on send failure**), Tickets (create,
detail, internal notes, `pending` status end-to-end), AI Agents (full
CRUD incl. instructions/tone/provider config UI), Knowledge (drag-drop,
validated uploads, duplicate-409 handling, honest indexing states),
Playground (SSE streaming, agent selector, copy/retry, classified errors),
Widget Settings (faithful live preview; new `launcher_position`/`enabled`
in migration 0008 + `public/widget.js`), Analytics (period filters, CSV
export, clickable escalations), Integrations (verified / not-configured /
not-implemented honesty, one-time-secret handling), Team/Settings
(save-failure honesty fix, modal confirmations replacing prompt()),
Onboarding (saved progress, back nav), AccountSecurity (load-guarded
profile save). Backend bands: tickets `q`/priority/sort + conversation
filter, conversations channel/sort, 4-state integration catalog.
Migration `0008_tickets_pending_widget_options.sql` (additive).
Route-level code splitting (main chunk 671KB → 519KB). 21 new frontend
tests (157 total); `verify-postgres.py` grant simulation made
per-privilege + column-ACL faithful (79/79 through 0008). Playwright
execution, genuine screenshots, hosted 0008/Auth verification remain
BLOCKED pending browser/staging — see `docs/PHASE_03_LEDGER.md`.

## Unreleased — Phase 02: Database, Authentication & Multi-Tenant Architecture (2026-12-26)

Full schema audit repairs (migration `0007`): guarded NOT NULL tenancy,
legacy timestamp columns, invite cancellation + pending-unique index,
usage FK, query indexes, column-level least privilege, atomic
ownership-transfer/leave RPCs, advisory-locked last-owner guard,
profile repair + email sync. Auth: password-reset dead-end fixed,
friendly error mapping with resend-confirmation, session hardening.
API: export scoping bug fixed with batched bounded exports, profile
management (PUT /api/me), sole-owner-safe account deletion, invite
list/cancel/replace, archive/restore, SQL-count analytics. Ops:
guarded backup/restore scripts (`scripts/backup-db.sh`,
`scripts/restore-db.sh`). Evidence: 136/136 unit tests, 79/79
PostgreSQL harness checks, typecheck/lint/build/audit clean. Hosted
Supabase/Auth/SMTP verification, Playwright execution, and Docker build
remain BLOCKED pending staging credentials — see
`docs/PHASE_02_LEDGER.md`, `docs/AUTHENTICATION_GUIDE.md`,
`docs/RBAC_PERMISSION_MATRIX.md`, `docs/MULTI_TENANT_ARCHITECTURE.md`,
`docs/BACKUP_AND_RECOVERY.md`.

## Unreleased — Phase 01: Code Consolidation & Engineering Stabilization (2026-12-26)

Branch consolidation (main PR #5/#6 integrated with PR #4, no functional loss);
cross-platform startup fixed (dependency-free `.env` loader, plain-`vite` dev
scripts, `pathToFileURL`, `.gitattributes`, `.nvmrc`); chat message persistence
hardened (groundedness/citations/metadata normalization, idempotency-key dedupe,
explicit insert errors) with regression tests; knowledge reindex refactored into
a guarded, workspace-scoped admin utility (`--workspace` + `--confirm`,
dimension-checked, dry-run); migration `0006` declares least-privilege grants
reproducibly (anon/PUBLIC nothing, service_role-only rate limits); `.env.example`
completed against a full code audit; CI gains a Windows matrix job and a
cross-platform SQL parse script. Evidence: 119/119 unit tests, 49/49 PostgreSQL
checks, typecheck/lint/build/audit clean. Hosted Supabase apply, Windows CI run,
Docker build and browser checks remain BLOCKED pending external evidence — see
`docs/PHASE_01_LEDGER.md`.

## 1.0.0 — Source-code release package (2026-12-25)

Buyer-ready source release: production Node server + Docker packaging,
install/release scripts, marketing website (`marketing/`), marketplace
listing drafts (`docs/marketplace/`), `docs/SALE_READINESS_LEDGER.md`,
conversation summarization in the chat service, and the full document set
(deployment, admin, troubleshooting, known limitations, license
inventory, ownership transfer). Database migrations 0001–0005 verified
end-to-end on real PostgreSQL 16 + pgvector (39 checks). Live-service
verification (hosted auth, AI providers, Stripe sandbox) remains
credential-gated — see the sale ledger for exact blockers.


## Unreleased — Platform hardening (P1–P4, launch prep drafts)

### Security & multi-tenancy (Phase 1)
- Supabase Auth end-to-end: register/login/logout, email verification links,
  password reset, Google OAuth button, session-expiry handling. Removed all
  hard-coded identities ("Acme Inc", "Maya Chen").
- Every API endpoint now requires a valid session + verified workspace
  membership + RBAC permission; workspace ids supplied by clients are never
  trusted without a membership row.
- New schema (`supabase/migrations/0001–0004`): workspaces, members, invites,
  agents, knowledge sources/chunks (pgvector), conversations, messages,
  tickets, subscriptions, invoices, usage events, audit logs, integrations,
  API keys, webhook endpoints, widget configurations — all with `workspace_id`,
  FKs, indexes, and **Row Level Security** policies + definer RPCs
  (`create_workspace`, `accept_workspace_invite`, `match_knowledge_chunks`).
- API hardening: origin-allowlist CORS, security headers, body size caps,
  allowlist validation, rate limiting, sanitized errors, audit logging,
  hashed-IP audit trail. Deleted the unconstrained service-role client
  (`db-client.js`) and the `db-wake.js` hack.
- Removed third-party session-recording/editing scripts baked into
  `index.html`; removed the Vite env-copy foot-gun.

### AI engine (Phase 2)
- Replaced the keyword chatbot (and its invented confidence %) with a real
  provider abstraction: OpenAI, Anthropic, Gemini, OpenAI-compatible —
  streaming SSE, timeouts, retry/backoff, fallback chain, embeddings, token
  and cost accounting. No provider key ⇒ honest `503`, never a fake answer.
- Full RAG pipeline: parsing (PDF/DOCX/TXT/MD/CSV/URL/FAQ/text), SSRF-guarded
  URL ingestion, sentence-aware chunking, SHA-256 dedupe, pgvector + tsvector
  hybrid retrieval scoped per workspace, citations, reindexing, versioning.
- Answer safety: untrusted-data prompt framing, prompt-injection screening,
  groundedness gate with human escalation + tickets (no invented confidence).
- Evaluation dataset (`evals/cases.jsonl`) + runner script; live scoring
  documented as BLOCKED pending provider/staging (no fabricated metrics).

### Product (Phase 3)
- Embeddable Shadow-DOM widget (`public/widget.js`) with streaming, theming,
  logo, suggested questions, allowed-domain control, key rotation.
- Guided onboarding (workspace → agent → knowledge), full dashboard views:
  overview, AI agents, knowledge, playground, inbox, tickets, analytics,
  team, widget, integrations, billing, settings, profile & security.
- Real Stripe billing: hosted checkout + portal; invoice/plan state changes
  **only** via signature-verified idempotent webhooks. Browser "mark paid"
  and "switch plan" removed (`410`).
- Plan entitlements enforced server-side (messages/agents/seats); analytics
  computed from real events with CSV export and documented definitions.
- Integrations: widget/REST API keys/outbound webhooks functional; vendor
  adapters report `not_configured` with the missing credential named.

### Engineering (Phase 4–5 drafts)
- Vitest suite (76 tests: RBAC, workspace resolution, RAG, ingestion/SSRF,
  billing signatures, rate limiting, provider honesty, full API import graph).
- GitHub Actions CI: lockfile install → lint → typecheck → tests → build →
  SQL parse → secret scan.
- Documentation set: audit, architecture, security model/audit, API reference,
  database schema, deployment, user guide, billing guide, AI evaluation,
  performance, cost analysis, incident response, readiness audit, launch
  checklist, and legal drafts marked REQUIRES COUNSEL.
- Honest status tracking in `docs/IMPLEMENTATION_LEDGER.md`: anything needing
  Supabase/AI/Stripe/SMTP credentials or a staging environment is explicitly
  BLOCKED, not claimed complete.

## 1.0.1 — unreleased (post-1.0.0 hotfix)

- **Migration 0012** (`0012_hosted_permissions_reconciliation.sql`): permission reproducibility for hosted installs — idempotently re-asserts the intended least-privilege grant matrix with current signatures only (six-parameter `match_knowledge_chunks`), preserves RLS and 0007 column restrictions, and never grants anon/PUBLIC. Fixes installs that previously needed manual dashboard GRANT repairs when automatic table grants were disabled. Verified by `scripts/verify-postgres.py` (116/116; defaults-off fresh install + damaged-upgrade repair).
- Operators: `scripts/apply-hosted-0012.sh` (guarded, dry-run first) +
  `supabase/tests/verify_0012_permissions.sql` (read-only) cover the
  hosted-upgrade path for existing installs; see DEPLOYMENT_GUIDE.
- Vitest discovery pinned to `tests/` (buyer-package staging trees no longer duplicate the suite in-tree).
