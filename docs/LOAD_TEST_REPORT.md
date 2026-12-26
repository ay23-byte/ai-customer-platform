# Load Test Report — Phase 07 (07.16)

**Measured at commit:** `b34a58931526` (RC `1.0.0-rc.1`) ·
**evidence:** `docs/evidence-phase07/load.json` · **tool:**
`scripts/load-test.mjs` (maintainable Node closed-loop harness; k6 is not
installed in the sandbox and not required — loopback only, explicit caps,
safe shutdown).

## Method & safety caps

- Target: `GET /api/health` on loopback `scripts/server.mjs` (DB-less:
  measures app overhead / liveness path, **not** database capacity).
- Closed-loop virtual users at 1 / 10 / 25 / 50, 20 requests per VU.
- Hard cap `LOAD_MAX_VU` (default 50; 100 VU requires explicit opt-in).
- A level aborts early if its error rate exceeds 20%.
- Loopback only — never run against production or third-party hosts.

## Results

| VU | Requests | Throughput | p50 | p95 | p99 | Errors |
|---|---|---|---|---|---|---|
| 1 | 20/20 | 608 rps | 1.01ms | 2.49ms | 2.81ms | 0 |
| 10 | 200/200 | 1605 rps | 5.17ms | 11.97ms | 13.59ms | 0 |
| 25 | 500/500 | 1786 rps | 9.59ms | 32.76ms | 54.49ms | 0 |
| 50 | 1000/1000 | 2375 rps | 17.75ms | 39.12ms | 45.06ms | 0 |

No level aborted; error rate 0% at all levels; latency grows roughly
linearly with concurrency (single-process Node event loop), p95 at 50 VU
(39ms) is ~20% of the 200ms warm-health budget — for the health path only.

## What this does and does not prove

✅ The standalone server sustains ≥50 concurrent health clients locally
with zero errors and graceful behaviour.
❌ Does **not** establish production capacity: no database, no auth DB
calls, no inference, single loopback host. Before any hosted capacity
claim, repeat against staging with seeded data (procedure:
`LOAD_MAX_VU=100 node scripts/load-test.mjs` with `LOAD_BASE_URL` pointed
at disposable staging only).
