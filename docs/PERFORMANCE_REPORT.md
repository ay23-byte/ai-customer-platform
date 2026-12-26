# Performance Report — Phase 07 (07.15, 07.17, 07.18)

**Measured at commit:** `b34a58931526` (RC `1.0.0-rc.1`) ·
**evidence:** `docs/evidence-phase07/perf.json` · **tool:**
`scripts/perf-benchmark.mjs` (n=200/endpoint).
**Mode & honesty:** local loopback against `scripts/server.mjs` with
database/provider env stripped (app-overhead only). These numbers prove
the Node layer adds negligible latency; hosted/network/DB numbers are
**not** claimed and must be measured on staging.

## Endpoint latency (warm, loopback, DB-less)

| Endpoint | p50 | p95 | p99 | max | rps | errors |
|---|---|---|---|---|---|---|
| GET /api/health | 0.60ms | 1.05ms | 1.99ms | 2.25ms | 1239 | 0 |
| GET /api/openapi | 0.56ms | 1.02ms | 4.57ms | 9.63ms | 1190 | 0 |
| GET / (SPA html) | 0.75ms | 1.19ms | 3.77ms | 8.53ms | 931 | 0 |
| GET /widget.js | 0.60ms | 1.29ms | 7.10ms | 10.63ms | 1064 | 0 |
| GET /api/widget (unknown key) | 0.52ms | 0.74ms | 2.79ms | 3.92ms | 1516 | 110* |
| GET /api/me (unauthenticated) | 0.46ms | 0.63ms | 0.91ms | 5.30ms | 1750 | 0 |
| POST /api/widget-chat (unknown key) | 0.71ms | 0.95ms | 1.85ms | 4.62ms | 1223 | 20* |

\* In DB-less mode the widget paths take the honest `not_configured` 503
path (and per-IP rate-limit edges) instead of the production 404; the
latencies above are the overhead of those rejection paths. Production
404-path latency must be measured on staging with data.

## Budgets vs measured (local overhead portion)

| Budget (07.17) | Target | Local measured | Verdict |
|---|---|---|---|
| Warm health p95 | < 200ms | 1.05ms | ✅ (overhead only) |
| CRUD p95 | < 500ms | n/a DB-less — see note | ⚠️ staging measure required |
| Retrieval p95 | < 1s | mock-eval pipeline p95 5ms (in-process) | ✅ pipeline; DB RPC on staging |
| Chat overhead excl. inference p95 | < 1s | mock-eval p95 5ms incl. stub inference | ✅ pipeline |
| Success rate | ≥ 99% | 100% on DB-less-safe paths | ✅ local |
| 5xx rate | < 1% | 0% on DB-less-safe paths | ✅ local |

No budget is declared "met in production" from loopback data alone.

## Frontend bundle (production build, 07.18)

- JS total: **675.2KB raw / 204.1KB gzip**, 23 chunks (route-level lazy
  loading in `src/App.tsx`); largest chunk `index-*.js` 507KB raw /
  147KB gzip; `dist/` total 821KB.
- Phase 07 removed two unused dependencies (`framer-motion`,
  `react-router-dom` — zero imports): `node_modules` 318MB → 302MB,
  bundle unchanged (they were never bundled).
- **Core Web Vitals (LCP ≤2.5s, INP ≤200ms, CLS ≤0.1): NOT measured** —
  requires a browser; sandbox has none. Budgets are recorded here as the
  staging acceptance bar; measure with Playwright/Lighthouse on the
  staging deployment (workflow staged in `staging-e2e.yml`).

## Environment record

Node v22.22.3, Linux loopback, single process `scripts/server.mjs`,
no DB/provider env, n=200 sequential warm requests/endpoint after warmup.
Hosted/serverless cold-start behaviour is platform-specific and out of
scope for local numbers.
