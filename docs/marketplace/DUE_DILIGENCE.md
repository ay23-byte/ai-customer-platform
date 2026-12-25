# Due Diligence Index — ResolveAI

Everything a buyer needs to verify the listing claims, and where to find it.

## Verify the claims yourself (commands, from repo root)

```bash
./scripts/install.sh                     # clean install: deps, .env seed, typecheck, tests, build
npm test                                 # 89 unit tests
python3 scripts/verify-postgres.py       # 39 checks on real PostgreSQL + pgvector (~seconds)
npm run build                            # production bundle
npm audit --audit-level=high             # dependency gate (0 expected)
./scripts/package-release.sh             # clean versioned archive + SHA-256
```

Postgres harness prerequisites: Python `pgserver` + `psycopg` and a
pgvector extension available to the server (documented in
`docs/SALE_READINESS_LEDGER.md`); on Supabase both extensions are native.

## Evidence map

| Claim | Evidence |
|---|---|
| Migrations apply fresh; schema + RLS correct | `scripts/verify-postgres.py` checks 1–4; CI job "postgres · migrations + RLS" |
| Tenant isolation, all five roles enforced | Harness RLS/RPC checks (cross-workspace reads/writes, viewer/agent denials, last-owner guard) |
| Legacy (prototype) DB upgrades in place | Harness legacy section: serial→uuid conversion, FK remap, rows survive 0001–0005 |
| Backup/restore works | Harness `pg_dump`→restore row-count + isolation checks |
| Distributed rate limiting enforced | Migration 0005 + harness RPC checks; `tests/ratelimit.test.js` |
| Chat history + summarization logic | `tests/chat-service.test.js`; `api/_lib/ai/chat-service.js` |
| Billing logic (webhook verify, plans, entitlements) | `tests/billing.test.js`; `api/_lib/billing.js` — live sandbox round-trip is buyer-verified (no seller credentials) |
| Clean-room install from supplied docs | Rehearsed: extracted `resolveai-1.0.0.tar.gz` → `scripts/install.sh` green (see ledger) |
| Dependency hygiene | `docs/LICENSE_INVENTORY.md` (247 packages), `npm audit` gate in CI |
| Security posture | `docs/SECURITY_MODEL.md`, `docs/SECURITY_AUDIT.md` |

## CI references (seller: paste fresh links before listing)

- Latest main-branch CI: [PASTE RUN URL]
- Postgres verification job: [PASTE RUN URL]

## Open items (disclosed, not hidden)

Hosted-auth/AI/Stripe live checks, genuine screenshots/video, AV malware
scanning, platform-specific integration verification — see
`docs/KNOWN_LIMITATIONS.md`. Each item names the exact buyer-side step
that closes it (`docs/ADMIN_MANUAL.md` §7 smoke tests).

## Financials

Pre-revenue. Cost model: `docs/COST_ANALYSIS.md`. No revenue, customer,
or valuation representations are made anywhere in the data room.
