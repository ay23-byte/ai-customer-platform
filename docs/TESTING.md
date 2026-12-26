# Testing Architecture & Execution Guide (07.2)

One map from test layer → command → evidence. Everything is deterministic
and credential-free unless explicitly labelled staging/live.

## Layers

| # | Layer | Command | Evidence |
|---|---|---|---|
| 1 | Unit (backend libs) | `npm test` | Vitest output; `docs/MASTER_TEST_REPORT.md` |
| 2 | Coverage (critical backend ≥85% stmts target) | `npm run test:coverage` | text-summary + `coverage/index.html` |
| 3 | Frontend component/jsdom | `npm test` (included) | Vitest output |
| 4 | API handler integration | `npm test` (included) | Vitest output |
| 5 | Auth/RBAC/API-key contract | `npm test` (included) | Vitest output |
| 6 | E2E lifecycle (handler-level, deterministic) | `npx vitest run tests/lifecycle-phase07.test.js` | `docs/END_TO_END_ACCEPTANCE_REPORT.md` |
| 7 | Browser E2E | `npm run test:e2e` (needs browsers + staging env) | Playwright report; **BLOCKED in sandbox** |
| 8 | Responsive/visual | Playwright specs in `e2e/` (staging) | screenshots artifact; BLOCKED in sandbox |
| 9 | Accessibility (jsdom automated) | `npm test` (included) | `docs/ACCESSIBILITY_ACCEPTANCE_REPORT.md` |
| 10 | Database integration (real PostgreSQL) | `python3 scripts/verify-postgres.py` | 107/107; PG 16.2 / pgvector 0.8.0 |
| 11 | AI fixture eval (mock pipeline) | `node scripts/eval-mock.mjs` | `evals/results/mock-phase07.json` |
| 12 | AI live eval | `node scripts/eval-runner.mjs` (operator keys) | BLOCKED without keys |
| 13 | Integration contracts (mock receivers) | `node scripts/verify-integrations.mjs` | 20/20 |
| 14 | Security regression | `npm test` (security-phase06) + `npm audit --audit-level=high` | 27 tests; audit 0 |
| 15 | Performance / load (local, capped) | `node scripts/perf-benchmark.mjs`, `node scripts/load-test.mjs` | `docs/evidence-phase07/*.json` |
| 16 | Reliability / failure injection | `npx vitest run tests/reliability-phase07.test.js` | 8/8 |
| 17 | Backup/restore rehearsal | `python3 scripts/backup-rehearsal.py` | `docs/evidence-phase07/backup-restore.json` |
| 18 | Full deterministic battery (×3 gate) | `bash scripts/acceptance-run.sh <label>` | `docs/evidence-phase07/acceptance-<label>.json` |

## Environment rules

- **Hermetic unit tests:** `vitest.config.mjs` pins config-discovery env
  vars to empty in `test.env`, so a developer/buyer `.env` (even full of
  placeholders) can never leak into tests. Individual tests stub what they
  need (`vi.stubEnv`, direct `process.env` writes restored in `afterEach`).
- **Disposable only:** database tests spin an ephemeral pgserver instance;
  lifecycle tests use an in-memory fake DB mimicking the Supabase builder
  + RPC surface. No real customer data, no production endpoints.
- **Secrets:** Playwright staging specs hard-require `E2E_*` env; CI
  `staging-e2e.yml` fails loud (BLOCKED) without them. Never point E2E at
  production.
- **Load tests:** loopback only, closed-loop caps (`LOAD_MAX_VU`, default
  50; abort level if error rate >20%). k6 is not required; the Node harness
  is the maintainable equivalent (documented in `docs/LOAD_TEST_REPORT.md`).

## Standard pre-merge battery

```bash
npm ci --ignore-scripts
npm run typecheck && npm run lint && npm test && npm run build
npm audit --audit-level=high
python3 scripts/verify-postgres.py
node scripts/verify-integrations.mjs
bash scripts/acceptance-run.sh final
```
