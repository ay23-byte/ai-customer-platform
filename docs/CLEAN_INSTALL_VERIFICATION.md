# Clean-Install Verification — Phase 07 (07.28)

**Method:** `git archive HEAD` (final tree, RC `1.0.0-rc.1`) extracted to a
fresh directory with **no** `node_modules`, **no** `.env`, **no** `dist`;
installed and exercised using only documented commands
(`scripts/install.sh`, `npm run build`, `node scripts/server.mjs`).

## Results

| Step | Result |
|---|---|
| Precheck: no node_modules / .env / dist | ✅ |
| `bash scripts/install.sh` (seeds `.env` from example, `npm ci`, test, build) | ✅ **exit 0** |
| Test suite in clean tree | ✅ **388/388 passed** (35 files) |
| `dist/` produced; rebuild | ✅ |
| `npm run check:env` on seeded placeholders | ✅ reports 5 mandatory missing/placeholder; honest degraded mode |
| Server boot on seeded placeholders | ✅ `/api/health` → `version:"1.0.0-rc.1"`, `database_configured:false`, `database_reachable:false`, `billing_configured:false` |
| `GET /` SPA, `GET /widget.js` | ✅ 200 |
| `GET /api/widget?key=<unknown>` (placeholder env) | ✅ honest **503** `database_not_configured` (pre-fix behaviour was a misleading 401 — P07-D2) |
| `GET /api/me` unauthenticated | ✅ 401 |
| SIGTERM | ✅ `[server] SIGTERM received, draining…`; port closed; process exited |

## Defect found by this rehearsal (fixed before sign-off)

The **first** clean-room attempt failed: `install.sh` exited 1 with 2 test
failures because the seeded placeholder `.env` leaked into Vitest workers
(P07-D1, High). Fixed via hermetic `vitest.config.mjs`; the rerun above is
on the fixed tree and passes end-to-end. This is precisely why the buyer
flow is rehearsed, not assumed.

## Platform scope

Verified on Linux (sandbox). Windows/macOS installs are covered by CI
matrix legs (Ubuntu + Windows) for the test/build steps; an interactive
buyer install on macOS/Windows remains operator-verifiable (documented
commands are POSIX shell — `scripts/install.sh` requires a POSIX shell).
