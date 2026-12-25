# Final Production Ledger — ResolveAI

Mission: FINAL-001 … FINAL-012. Protocol: implement → test → verify with
evidence → focused commits/PRs → update this ledger. Items that need
credentials, paid services, or human authorization are marked **BLOCKED**
with the exact dependency; nothing is marked complete without evidence.

Branch: `arena/fe861821-ai-customer-platform` (PR #1 from prior five-phase
work, commit `c1810de`, CI run 51744425606 PASS — that work is **not merged**
and passing unit tests alone was never claimed as commercial readiness).

## Status board

| ID | Milestone | Status | Evidence / blocker |
|----|-----------|--------|--------------------|
| FINAL-001 | Database & auth verification | **PARTIAL** — DB layer verified; hosted-auth flows BLOCKED | 34/34 real-PostgreSQL checks (below). Blocked: no Supabase project credentials in environment (`SUPABASE_*` unset), so hosted email confirmation / password recovery / session expiry against a real Supabase Auth instance cannot be exercised yet. |
| FINAL-002 | Live AI / RAG verification | **BLOCKED** | No `OPENAI_*`/`ANTHROPIC_*`/`GEMINI_*` credentials. Eval runner exits 2 (BLOCKED) by design until `AI_EVAL_BASE_URL` + token exist. No results fabricated. |
| FINAL-003 | Real subscription verification (Stripe sandbox) | **BLOCKED** | No `STRIPE_*` sandbox credentials. Webhook-only billing code exists from prior phases; live sandbox checkout/webhook round-trip not yet exercised. |
| FINAL-004 | Missing integrations (email, Shopify, Slack, WhatsApp…) | **BLOCKED** (code framework exists) | No Resend/SMTP/Shopify/Slack/WhatsApp credentials. Email + website embedding prioritized when credentials land. |
| FINAL-005 | Production security hardening | In progress (2026-12-25 batch landed) | Done this batch: persistent DB-backed rate limiting (migration 0005, RPC verified 39/39 harness checks; in-memory fallback), CSP header in vercel.json, vitest 3→5 clearing 2 critical tinypool advisories (npm audit: 0 vulnerabilities) + CI audit gate. Remaining: upload malware scanning (no AV service configured — mitigation is type/size allowlist + parse-only handling; ClamAV sidecar documented as deployment requirement), hosted-environment verification of CSP. |
| FINAL-006 | Playwright E2E | Scaffolded; execution **BLOCKED** on staging credentials + browser download | `e2e/` suite (auth + cross-tenant isolation specs, 5 tests) parses/lists cleanly (`playwright test --list`); `.github/workflows/e2e.yml` (manual dispatch) fails loudly when `E2E_*` secrets are absent. Not run green anywhere yet — see `e2e/README.md`. |
| FINAL-007 | Performance & reliability | Partially blocked | Local EXPLAIN ANALYZE recorded (FINAL-001). Load tests need staging; Sentry/uptime need accounts. Backup/restore verified locally (FINAL-001). |
| FINAL-008 | Marketing website | Not started | Independent of credentials; scheduled after FINAL-005/006 scaffolding. No fabricated testimonials/stats permitted. |
| FINAL-009 | Packaging / marketplace assets | Not started | Blocked in part on FINAL-008 + licensing review; no submissions without authorization. |
| FINAL-010 | Legal & commercial | Drafts exist, counsel review pending | `docs/legal/*` are drafts marked REQUIRES COUNSEL. Real per-plan cost calculation pending live provider pricing/usage. |
| FINAL-011 | Pilot readiness (5–10 businesses) | **BLOCKED** | Needs authorization + verified staging security (FINAL-001 hosted part, FINAL-005). No pilot results exist or are claimed. |
| FINAL-012 | Final acceptance | Not started | Depends on FINAL-001…011. Requires two-business full-lifecycle run in staging. |

## FINAL-001 evidence (2026-12-25)

Harness: `scripts/verify-postgres.py` — real PostgreSQL 16.2 (pgserver bundle)
+ pgvector 0.8.0 built from source into that bundle. Sandbox-only installs;
the harness is committed so anyone with Postgres+pgvector can rerun it.
Prerequisites: `pip install pgserver "psycopg[binary]"` and a pgvector
extension available to the server (Supabase provides pgcrypto + pgvector
natively; the harness stubs only `auth.*` and `gen_random_bytes` because the
pgserver bundle lacks Supabase's auth schema and contrib pgcrypto).

**34/34 checks passed**, including:

- Fresh install: migrations 0001–0004 apply cleanly; ≥20 tables; ≥20 RLS
  policies; RLS enabled on core tables.
- `profiles` auto-created by trigger; `create_workspace` RPC bootstraps
  tenant (owner member, widget config with public key, trial subscription).
- Cross-tenant isolation: B cannot read A's knowledge/conversations (RLS),
  cannot insert into A's workspace, retrieval RPC blocked for non-members.
- Retrieval: member vector + keyword (tsvector) hits, service-role path
  after server-side authz; membership guard inside `match_knowledge_chunks`.
- Roles at RLS layer: viewer read-only (cannot create agents/conversations/
  subscriptions), agent can create conversations and post agent messages,
  agent cannot spoof `ai` sender, any client cannot write subscriptions.
- Last-owner demotion guard; invitation rejected for wrong email, accepted
  for matching email with invited role applied.
- `EXPLAIN ANALYZE` on retrieval RPC produced a plan (~1.5–2.6 ms on tiny
  local data — not a load result).
- Backup/restore: `pg_dump` → restore into a fresh database preserves row
  counts and tenant isolation still holds on the restored copy.
- Legacy upgrade: `supabase/legacy/convert_legacy_ids.sql` converts legacy
  serial/bigint PKs to uuid in place, remaps `messages.conversation_id`,
  clears legacy `conversations.assigned_to` (it pointed at agent rows, not
  members), rows survive the full 0001–0004 migration afterwards, legacy
  tables gain `workspace_id`, post-upgrade inserts get uuid defaults.
  Idempotent; no-op on fresh databases. **Take a verified backup before
  running it anywhere real.**

### Production bug found by execution (fixed)

Migration 0004 pinned `search_path = ''` on `create_workspace*` and
`match_knowledge_chunks`. On a real database that breaks: pgcrypto's
`gen_random_bytes` and pgvector's `<=>` operator live outside `pg_catalog`
(on Supabase they live in the `extensions` schema), so workspace creation
and retrieval would have failed at runtime despite SQL parsing cleanly.
Fixed: those functions now pin `search_path = public, extensions, pg_catalog`.
Trigger/guard functions keep `search_path = ''` (they only touch `public`).
This is exactly why unit tests / SQL parsing were never accepted as proof.

### FINAL-001 remaining (blocked on Supabase credentials)

- Apply 0001–0004 (+ legacy conversion if upgrading) to a hosted staging
  project; confirm `extensions`-schema objects resolve there too.
- Hosted Auth: registration, email confirmation, login/logout, password
  recovery, session expiry — against the real Supabase Auth instance.
- Membership removal through the real API (DB-layer guards verified above).
- Invitation emails end-to-end (depends on FINAL-004 email credentials).

## Credential blockers (single source of truth)

As of 2026-12-25 the environment contains **none** of: `SUPABASE_*`,
`STRIPE_*`, `OPENAI_*`, `ANTHROPIC_*`, `GEMINI_*`, `RESEND_*`/`SMTP_*`,
`SHOPIFY_*`, `SLACK_*`, `WHATSAPP_*`, `DATABASE_URL`. Every BLOCKED item
above traces to this list. Provide sandbox/staging credentials (never
production) to unblock FINAL-001 (hosted part), 002, 003, 004, 006, 007.

## Verification commands

```bash
npm test            # 76 unit tests
npm run typecheck
npm run lint
npm run build
python3 scripts/verify-postgres.py   # 39 real-PostgreSQL checks (needs pgvector)
```

## Change log

- 2026-12-25 — FINAL-006 scaffold: Playwright config + auth/isolation specs
  against disposable staging accounts, manual-dispatch workflow that fails
  loudly without `E2E_*` secrets (never a fake pass). Execution BLOCKED on
  staging credentials/browser download in this environment.
- 2026-12-25 — FINAL-005 batch: persistent distributed rate limiting
  (`0005_rate_limits.sql` + `api/_lib/ratelimit.js`, fallback retained),
  CSP header, vitest upgrade clearing critical audit advisories, CI
  `npm audit --audit-level=high` gate. Harness now 39/39; unit tests 80/80.
- 2026-12-25 — FINAL-001 DB layer: real-PostgreSQL harness (34/34), legacy
  serial→uuid conversion script executed in harness, `search_path` runtime
  bug in 0004 found and fixed. Hosted-auth portion BLOCKED (no credentials).
