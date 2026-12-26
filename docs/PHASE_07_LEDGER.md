# Phase 07 Ledger — Full End-to-End Acceptance, CI/CD and Production Release Verification

- **Release candidate:** `1.0.0-rc.1`
- **Code commit acceptance-tested:** `b34a58931526` (three consecutive
  deterministic runs — see `docs/evidence-phase07/acceptance-run-*.json`)
- **Base:** Phase 06 head `cbe1461` (PR #9 merged)
- **Branch note:** this session is pinned by the platform to
  `arena/fe861821-ai-customer-platform`; the requested
  `release/phase-07-production-acceptance` branch cannot be created in this
  session. Work is pushed on the pinned branch; PR title:
  *PHASE-07: Full End-to-End Acceptance, CI/CD and Production Release Verification*
  (not merged by the agent).

## 1. Subsystem audit (07.1)

Status vocabulary: **implemented-verified** (exercised by passing automated
evidence in this phase) · **implemented-unverified** (exists, no Phase 07
execution possible here) · **partial** · **broken** (found broken, fixed in
phase) · **env-dependent** (needs operator credentials/hosting) ·
**missing**.

| Subsystem | Status | Phase 07 evidence |
|---|---|---|
| Frontend SPA (auth, dashboard, inbox, knowledge, billing, settings) | implemented-verified (unit/jsdom) / env-dependent (real browsers, hosted Supabase) | 388 Vitest tests incl. frontend suites; production build OK; Playwright staging suite exists but browsers/secrets unavailable here → BLOCKED (07.9/07.10) |
| REST API handlers (`api/*.js`) | implemented-verified | handler-level lifecycle + reliability + coverage suites; API-import inventory test |
| Auth (Supabase Auth JWT, workspace RBAC, API keys) | implemented-verified (mocked boundary) / env-dependent (real Supabase Auth) | auth/rbac/auth-api-key suites; security-phase06 regression |
| Database (migrations 0001–0010, RLS, RPCs, pgvector) | implemented-verified on disposable PostgreSQL 16.2 + pgvector 0.8.0 | `scripts/verify-postgres.py` 107/107 fresh-install; backup rehearsal 12/12 |
| Knowledge ingestion (PDF/DOCX/TXT/MD/CSV/FAQ/manual/web) | implemented-verified | crafted binary fixtures: `tests/knowledge-formats-phase07.test.js` 6/6 |
| AI chat/RAG pipeline (mock inference) | implemented-verified (mock) | lifecycle suite end-to-end; mock eval 111/128, gates pass (dataset `phase04-v1`) |
| AI live model quality | env-dependent | no provider keys in sandbox; live runner `scripts/eval-runner.mjs` documented, not executed — never claimed |
| Connectors (website/generic/email/slack/shopify/woocommerce/wordpress/whatsapp) | implemented; contract-tested / integration-tested (mock receivers) | `verify-integrations.mjs` 20/20; connector contract tests; live-verified: **none** (operator-blocked, needs real stores/keys) |
| Billing (Stripe checkout/portal/webhooks) | implemented-verified with mocks; live payments env-dependent | signature/entitlement tests; unconfigured → honest 503; no live payments in automation |
| Email delivery | implemented (queue + transports) / env-dependent (real SMTP) | contract tests; webhook HMAC tests |
| Widget (embeddable chat) | implemented-verified | widget suites in 388; lifecycle widget-chat leg |
| Workers (knowledge indexing, integrations sync) | implemented-verified (in-process) | reliability suite job retry/dead-letter |
| CI (`.github/workflows/`) | implemented-verified after PR runs | `ci.yml` (OS matrix + postgres + coverage artifact + weekly/dispatch), `staging-e2e.yml` (manual, credential-gated, BLOCKED-loud), `release.yml` (tag packaging) |
| Docker packaging | implemented-unverified | Dockerfile/compose exist, reviewed; Docker unavailable in sandbox → BLOCKED with exact procedure (`docs/DOCKER_DEPLOYMENT.md`) |
| Browser E2E (Playwright) | env-dependent | chromium/firefox/webkit projects configured; browsers cannot download in sandbox; staging workflow staged for operator |
| Accessibility | implemented-verified (automated jsdom) / partial (browser axe + screen readers) | Phase 06 a11y report + suites; browser axe run BLOCKED — see `docs/ACCESSIBILITY_ACCEPTANCE_REPORT.md` (no certification claim) |
| Performance/load | implemented-verified (local loopback, DB-less overhead) | `docs/PERFORMANCE_REPORT.md`, `docs/LOAD_TEST_REPORT.md` + JSON evidence |

## 2. Defects found and fixed in Phase 07

| ID | Severity | Defect | Root cause | Fix | Evidence |
|---|---|---|---|---|---|
| P07-D1 | **High** (buyer install broken) | Clean-room `install.sh` run failed its own test step (2 failures) | Vite test env loading injected the seeded `./.env` placeholder keys into Vitest workers, flipping `*_configured` negative-path assertions | New `vitest.config.mjs`: merges production Vite config and pins all config-discovery vars to `''` in `test.env` (hermetic tests), commit `3c4fedb` | Clean-room rerun exit 0, 388/388 with seeded `.env` present; full suite green with and without `.env` |
| P07-D2 | Medium | `/api/health` reported `database_configured:true`, `billing_configured:true` on fresh-buyer placeholder seed; APIs attempted calls to fake project (widget bootstrap returned confusing 401) | `*_configured` predicates were mere presence checks | `looksPlaceholder()` in `api/_lib/env.js` (single source, shared by `scripts/check-env.mjs`); predicates require real-looking values, commit `7d402c4` | Health in clean-room: `configured:false` + honest 503 `database_not_configured`; regression test in `reliability-phase07.test.js` |
| P07-D3 | Medium | PDF extraction intermittently threw "bad XRef entry" → 400 for valid PDFs (failed under coverage, passed plain — order-dependent) | pdf.js v1.10.100 mishandles pooled `Buffer` views with `byteOffset != 0`; upload parsers may supply pooled slices | `ingest.js` passes an exact-size `Uint8Array` copy to pdf-parse (bounded by 10MB cap); fixture returns exact-size buffer, commit `18b494e` | Allocation-offset trials (offset 5488 fails, exact buffers pass 6/6); format suite 6/6 plain **and** under coverage |
| P07-D4 | Medium | No DB readiness signal: health always 200 with no `database_reachable` | health endpoint pre-Phase-07 was liveness-only, zero tests | Rewrote `api/health.js`: version (package.json/`APP_VERSION`), `database_reachable` 2s-bounded probe, provider names only; covered by reliability suite, commit `8401238` | Hanging-DB test: live 200 + `reachable:false` < 5s |
| P07-D5 | Medium | Standalone server had no graceful shutdown (Docker/systemd deploys) | `scripts/server.mjs` never handled SIGTERM/SIGINT | Drain via `server.close` + 5s forced exit, commit `8401238` | Clean-room lifecycle: SIGTERM → "[server] SIGTERM received, draining…", port closed, process exited |
| P07-D6 | Low | `.env.example` omitted 9 vars the code reads; no env validator | documentation drift | Phase 07 `.env.example` additions + `scripts/check-env.mjs` (mandatory/feature/optional, values never printed, `--strict`), commits `8401238`/`7d402c4` | `check-env` report exit 0 / `--strict` exit 1 verified with and without seeded `.env` |
| P07-D7 | Low | `framer-motion` + `react-router-dom` installed but imported nowhere (supply-chain/install surface) | dependencies added speculatively in early phases | Removed (lockfile regenerated), commit `8401238` | `node_modules` 318MB → 302MB; build byte-identical JS total (675.2KB raw) |
| P07-D8 | Low | Playwright config chromium-only; no Firefox/WebKit projects | initial E2E scaffolding | Added firefox/webkit projects (07.10), commit `8401238` | Config loads; execution BLOCKED (no browsers in sandbox) |
| P07-D9 | Low | Acceptance harness miscounted tests (`tests_passed:null`) due to ANSI codes in Vitest log | regex over raw log | Strip ANSI before counting, commit `b34a589` | Regenerated JSONs show `tests_passed: 388` |

Test-hygiene note: one lint error in a new test file (unused variable,
P07-D10, fixed `8bffafc`) was caught by acceptance run-1 — the three-run
count was correctly restarted after the fix.

| P07-D11 | Medium | Docker runtime image would crash on boot: `scripts/server.mjs` imports `./env-file.mjs`, but the Dockerfile runtime stage copied only `server.mjs` | incomplete COPY list vs module graph | Dockerfile now copies `server.mjs` + `env-file.mjs`; runtime deps verified in `dependencies` (supabase-js/mammoth/pdf-parse) | Static review (Docker unavailable → image build itself remains BLOCKED, `docs/DOCKER_DEPLOYMENT.md`) |

## 3. Blocked items (never claimed as tested)

| Item | Why blocked | Unblock procedure |
|---|---|---|
| Browser execution (07.9 screenshots/viewports, 07.10 Firefox/WebKit) | Playwright browsers absent in sandbox; `npx playwright install chromium` fails (download blocked) | `docs/BROWSER_COMPATIBILITY_REPORT.md` + `.github/workflows/staging-e2e.yml` on a disposable staging deployment |
| Docker build/run (07.22) | `docker` binary absent in sandbox | `docs/DOCKER_DEPLOYMENT.md` exact commands |
| Live AI quality eval (07.8 live leg) | no provider API keys (by design — secrets never in sandbox) | `scripts/eval-runner.mjs` with operator keys on staging |
| Hosted Supabase verification (auth email flows, real RLS with real JWTs) | no hosted project/credentials | staging procedure in `docs/DEPLOYMENT_GUIDE.md` |
| Live Stripe, real SMTP, live connector stores | paid/real services; automation uses mocks only (by policy) | operator verification checklists in `docs/INTEGRATIONS_ARCHITECTURE.md` + `docs/BILLING_GUIDE.md` |
| Core Web Vitals field/lab measurement (07.18) | needs browser | budgets + bundle evidence in `docs/PERFORMANCE_REPORT.md`; measure on staging |
| macOS runner | CI matrix is Ubuntu+Windows; macOS covered by POSIX/Linux paths | add `macos-latest` to matrix if desired (documented tradeoff) |

## 4. Acceptance summary (detail in `docs/MASTER_TEST_REPORT.md`)

- Unit/integration/frontend/security suites: **388/388, 35 files**
- Coverage (`api/_lib/**`, v8): statements **85.07%** (baseline 77.29%),
  branches 73.93%, functions 88.11%, lines 91.21%; critical modules
  audit 100%, ratelimit 100%, auth 97.36%, validate 92.59%, billing 90.38%,
  db 90.9%, env 91.22%, wordpress 92%, woocommerce 94.6%, website 100%
- Disposable PostgreSQL 16.2 + pgvector 0.8.0: **107/107** (fresh install,
  migrations 0001–0010)
- Mock AI eval: **111/128**, gates pass (mock pipeline only — NOT live quality)
- Synthetic lifecycle E2E (handler-level, deterministic): **pass, every leg**
- Knowledge formats incl. crafted PDF/DOCX: **6/6**
- Integrations (mock receivers): **20/20**
- Backup/restore rehearsal (shipped scripts): **12/12**
- Clean-room buyer install (docs + `install.sh` only): **exit 0, 388/388**
- Deterministic acceptance battery: **3 consecutive PASS** on `b34a589`
- `npm audit --audit-level=high`: **0 vulnerabilities**; lint **0 errors**;
  typecheck clean; SBOM 395 components, 0 unresolved licenses
- Release archive `resolveai-1.0.0-rc.1.tar.gz` with SHA-256 (see
  `docs/RELEASE_RUNBOOK.md`); extraction verified secret-free

**Zero unresolved Critical/High defects.** Hosted acceptance is NOT declared
complete (hosted/browser/Docker/live legs above remain env-dependent).
