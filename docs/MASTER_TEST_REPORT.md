# Master Test Report — Phase 07 End-to-End Acceptance

**Tested commit:** `b34a58931526` (code); release candidate `1.0.0-rc.1`.
**Environment:** Linux sandbox, Node v22.22.3, disposable pgserver
PostgreSQL 16.2 + pgvector 0.8.0, mock inference/transport only.
Live/hosted/browser/Docker legs are reported as BLOCKED where credentials
or browsers are required — never as passes. Machine-readable evidence:
`docs/evidence-phase07/*.json`, `evals/results/mock-phase07.json`.

## Headline results

| Suite | Result |
|---|---|
| Unit + integration + frontend + security (Vitest, 35 files) | **388 passed / 0 failed** |
| TypeScript typecheck (`tsc -b`) | clean |
| ESLint | **0 errors**, 185 warnings (pre-existing baseline) |
| Production build (Vite) | OK (23 JS chunks, 675.2KB raw / 204.1KB gzip) |
| `npm audit --audit-level=high` | **0 vulnerabilities** |
| SQL static check (`scripts/check-sql.py`) | all migrations OK |
| Disposable PostgreSQL (`scripts/verify-postgres.py`) | **107/107** fresh-install checks |
| Integrations vs mock receivers (`scripts/verify-integrations.mjs`) | **20/20** |
| Mock AI eval (`scripts/eval-mock.mjs`, dataset `phase04-v1`) | **111/128**, gates pass |
| Synthetic lifecycle E2E (07.6) | **pass — all legs** |
| Knowledge format fixtures (07.7) | **6/6** |
| Reliability/failure-recovery (07.19) | **8/8** |
| Backup/restore rehearsal (07.26) | **12/12** |
| Clean-room install (07.28) | **exit 0; 388/388 in extracted tree** |
| Deterministic acceptance battery (07.29) | **3 consecutive PASS** (run-1/2/3 JSON) |
| Browser E2E / responsive screenshots (07.9, 07.10) | **BLOCKED** — browsers unavailable in sandbox |
| Docker build/run (07.22) | **BLOCKED** — Docker unavailable |
| Live AI quality (07.8 live leg) | **BLOCKED** — no provider keys (mock-only by design here) |
| Hosted Supabase verification | **BLOCKED** — no project credentials |

## Coverage (07.3) — `api/_lib/**/*.js`, v8 provider

| Metric | Phase 07 baseline | Final | 
|---|---|---|
| Statements | 77.29% | **85.07%** (2206/2593) |
| Branches | 65.68% | **73.93%** |
| Functions | 80.32% | **88.11%** |
| Lines | 83.88% | **91.21%** |

Critical modules (statements): `audit.js` 100% (was 37.5%), `ratelimit.js`
100% (was 50%), `auth.js` 97.36% (was 47.36%), `validate.js` 92.59% (was
44.44%), `env.js` 91.22%, `db.js` 90.9% (was 9.09% — infra factories now
contract-tested), `billing.js` 90.38% (was 50%), `http.js` 87.61%,
`connectors/wordpress.js` 92% (was 28%), `connectors/woocommerce.js` 94.6%
(was 40.5%), `connectors/website.js` 100% (was 0%). `connectors/index.js`
contains zero executable statements (pure import barrel; registration is
asserted behaviorally — all 8 connector types listed). Remaining uncovered
code is concentrated in provider error-mapping branches and infra fallbacks;
see `npm run test:coverage` HTML report. No superficial coverage padding:
new tests assert contracts (status codes, error codes, row effects), not
merely execute lines.

## Layer-by-layer detail

### 1. Unit / integration / frontend (Vitest)
35 files, 388 tests. Phase 07 additions: `coverage-phase07` (33 tests:
validators, env incl. placeholder semantics, http helpers, billing form
posts, auth token/workspace guards, ratelimit DB+memory paths, audit,
real `db.js` factories, wordpress/woocommerce/website contracts, connector
registry), `lifecycle-phase07` (1 full-flow test, 20+ steps),
`reliability-phase07` (8), `knowledge-formats-phase07` (6).
Run: `npm test` (hermetic — local `.env` cannot leak in; see
`vitest.config.mjs`, defect P07-D1).

### 2. Database integration (07.4)
Fresh disposable PostgreSQL **16.2** with **pgvector 0.8.0**; all migration
files applied verbatim in order: `0001_core`, `0002_knowledge_conversations`,
`0003_rls`, `0004_rpcs_and_triggers`, `0005_rate_limits`,
`0006_least_privilege_grants`, `0007_phase02_hardening`,
`0008_tickets_pending_widget_options`, `0009_phase04_ai_rag`,
`0010_phase05_integrations`. 107/107 checks: schema creation, RLS policies
(≥20; 40 after Phase 05), tenant isolation with `auth.uid()` GUC stub,
RBAC, invites, last-owner guard, hybrid retrieval RPC, legacy-id upgrade,
pg_dump→restore cycle. Command: `python3 scripts/verify-postgres.py`.

### 3. API integration
Covered through handler-level suites (lifecycle, reliability, security,
phase02/05 API suites) with in-memory fake DB implementing the Supabase
query-builder surface + RPC semantics. Every `api/*.js` handler is imported
by `tests/api-imports.test.js` inventory.

### 4. Auth lifecycle (07.5)
Handler/service-level: registration-shaped flows are exercised against the
fake auth boundary (token verification, workspace resolution, member
guards, 403 cross-tenant). **Hosted** Supabase Auth email flows (confirm
mail, reset, real JWT issuance) are env-dependent — staged via
`staging-e2e.yml` secrets, labelled separately, not executed here.

### 5. Synthetic-business lifecycle (07.6) — see `END_TO_END_ACCEPTANCE_REPORT.md`
Register-shaped workspace → agent → knowledge upload/index (stubbed
embeddings, deterministic) → playground supported answer + follow-up
memory → unsupported escalation to ticket → inbox assign/human reply/resolve
→ usage counters → widget customize/embed answer → tenant isolation →
persistence. Every leg asserted; no step skipped.

### 6. Knowledge acceptance (07.7)
Crafted binary fixtures generated in-test: PDF (valid xref; pdf-parse),
DOCX (mammoth), TXT, MD (incl. Hindi passthrough), CSV→labelled lines,
500KB TXT; rejections: empty, binary-in-.txt, `.exe`, corrupt PDF, fake
DOCX. Failed processing leaves prior valid knowledge intact (reliability
suite: job retry/dead-letter + source version preserved; duplicate content
→ 409 single row).

### 7. AI evaluation (07.8)
Mock-pipeline eval over the Phase 04 framework: 128 cases (dataset
`phase04-v1`), **111 pass / 17 fail**, retrieval candidate recall 0.964,
escalation recall 0.80 / precision 0.923, unsupported answers 6, forbidden
violations 0, isolation violations 0, mock latency p50 3ms / p95 5ms,
**gates_pass = true**. Identical to Phase 04 (deterministic). This is
mock-inference engineering acceptance, **not** live model quality;
`evals/results/mock-phase07.json` carries dataset version + commit SHA.

### 8. Integrations (07.12)
Classification: all eight connectors **implemented**; website/generic/
email/slack/shopify/woocommerce/wordpress/whatsapp **contract-tested** with
stubbed fetch/transports; **integration-tested** (mock receivers, end-to-end
delivery engine) via `verify-integrations.mjs` 20/20; **live-verified:
none** (requires operator stores/accounts — externally blocked, by policy
mock-only in automation).

### 9. Security (07.13)
Phase 06 suite (27 tests) + full regression green; `npm audit` high: 0;
secret scan clean (Phase 06 + CI `gitleaks`-equivalent grep steps);
no Critical/High findings open. See `docs/PHASE_06_LEDGER.md`,
`docs/SECURITY_AUDIT.md`.

### 10. Billing/usage (07.14)
Mocked Stripe: form-post construction, signature verification, entitlement
limits (`>=` semantics), checkout/portal error mapping (503 unconfigured /
502 provider), usage metering assertions in lifecycle. No live payments.

### 11. Performance / load (07.15–07.18)
Local loopback, DB-less app-overhead benchmarks with capped closed-loop
load (1/10/25/50 VU, abort >20% errors): **0 errors at every level**, health
p95 ≤ 39ms at 50 VU. Budgets (warm health p95 <200ms etc.) met locally with
wide margin; hosted/network numbers explicitly not claimed.
`docs/PERFORMANCE_REPORT.md`, `docs/LOAD_TEST_REPORT.md`.

### 12. Failure/recovery (07.19)
8/8: hanging DB → liveness 200 + `database_reachable:false` <5s; no
provider key → chat 503, no fabricated answer; indexing embedder failure →
job pending/retry, serving version intact; max attempts → dead-letter.

### 13. CI/CD (07.20)
`ci.yml`: pull_request + push(main) + weekly schedule + manual dispatch;
jobs: cross-OS verify matrix (install/lint/typecheck/test/coverage
artifact/build/dev-server smoke/SQL check/secret scan/audit) +
`postgres-verify`. `staging-e2e.yml`: manual, credential-gated, fails loud
(BLOCKED) without staging secrets. `release.yml`: semver-tag packaging.
Missing config is reported BLOCKED, never disabled-green.

### 14. Install / packaging / deployment (07.21–07.30)
Clean-room: **pass** (Linux). Docker: **BLOCKED** (unavailable).
Backup/restore: **12/12**. Release archive + checksum + extraction
verification: see `docs/RELEASE_RUNBOOK.md`. Three consecutive runs: **pass**.

## How to reproduce

```bash
npm ci --ignore-scripts
npm run typecheck && npm run lint   # 0 errors expected
npm test                            # 388 passed expected
npm run test:coverage               # ~85% statements on api/_lib
npm run build
npm audit --audit-level=high        # 0 vulnerabilities
python3 scripts/verify-postgres.py  # 107/107 (needs pip: pgserver psycopg[binary])
node scripts/verify-integrations.mjs
node scripts/eval-mock.mjs --json evals/results/mock-phase07.json --md evals/results/mock-phase07.md
bash scripts/acceptance-run.sh final   # full battery + JSON evidence
```
