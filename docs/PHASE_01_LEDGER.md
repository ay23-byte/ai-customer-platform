# ResolveAI — Phase 01 Ledger

**Phase 01 — Code Consolidation and Engineering Stabilization**
Branch: `arena/fe861821-ai-customer-platform` (carries open PR #4; the
session cannot create the requested `release/phase-01-stabilization`
branch, so Phase 01 lands through PR #4 — see §6 Delivery notes).
Base: `main` @ `bec929f` (PR #6) merged locally as `8348629`.
Date: 2026-12-26 (UTC).

Protocol: audit → identify gaps → implement → test → CI evidence →
ledger. Nothing below is claimed beyond executed evidence; items the
sandbox cannot execute are marked **BLOCKED** with the exact evidence
required. No requirement is silently dropped.

---

## 1. Repository & branch audit (TASK 01.1)

| Ref | State found | Disposition |
|---|---|---|
| `main` | PR #5 (UI polish) + PR #6 (`bec929f`: chat persistence, providers, reindex script, vite plugin) merged; CI green | Merged into branch (`8348629`); conflicts in `src/App.tsx`, `src/components/Analytics.tsx` resolved preserving both sides' functionality |
| PR #4 (this branch) | Open; head `437b701`; remote CI run `51766959016` PASS (both jobs) | Phase 01 work continues here; PR #4 updated on push |
| `bec929f` changes | Adopted with fixes (chat persistence hardening §3.4, providers BOM/mojibake cleanup, **rejected** brittle `node --env-file=.env` dev scripts, **rejected** hardcoded-workspace reindex script in favour of §3.5 refactor) | No legitimate improvement lost; unsafe parts replaced, not blindly merged |

## 2. Issues discovered (consolidated)

| # | Severity | Issue | Found in |
|---|---|---|---|
| I-1 | **High** | `npm run dev/preview` used `node --env-file=.env …` → hard failure on any fresh clone without `.env` (Windows/Linux/macOS) | `bec929f` |
| I-2 | **High** | Chat persistence could still fail inserts: finite-but-out-of-range groundedness vs `numeric CHECK 0..1`; non-object metadata/citation elements unvalidated; no retry dedupe; silent-success risk | `chat-service.js` |
| I-3 | **High** | `reindex-knowledge.mjs`: hardcoded workspace UUID, BOM, no confirmation, service-role client with no guards, sequential unguarded embedding loop | `bec929f` |
| I-4 | **Medium** | Object privileges relied on Supabase platform defaults — not reproducible from the repo on a fresh database; functions executable by `PUBLIC` (PG default) incl. `create_workspace` | migrations 0001–0005 |
| I-5 | **Medium** | `.env.example` missing documented vars (`AI_EVAL_*`, legacy aliases, `PORT`) | TASK 01.7 audit |
| I-6 | **Medium** | CI: no Windows job; SQL check inline heredoc (PowerShell-incompatible); stale "(34 checks)" label | `ci.yml` |
| I-7 | Low | UTF-8 BOM + mojibake em-dash in `api/_lib/ai/providers.js`, `reindex-knowledge.mjs` | encoding scan |
| I-8 | Low | No `.nvmrc`/`.gitattributes` → Node version + line-ending drift across Windows/macOS/Linux | repo root |

## 3. Work completed

### 3.1 TASK 01.2 — Branch consolidation ✅
`origin/main` merged (`8348629`): PR #5 design tokens + PR #6 persistence
changes integrated with PR #4 functionality (search, menus, deep-links,
DemoWorkspace, emerald analytics). Typecheck clean, 92/92 tests at merge
point before Phase 01 edits.

### 3.2 TASK 01.3 — Cross-platform startup ✅ (Windows execution BLOCKED, see §5)
- `scripts/env-file.mjs` (new): dependency-free `.env` loader — BOM/CRLF/
  quotes/comments tolerant, never overrides real environment variables,
  silently no-ops when `.env` is absent.
- `scripts/vite-api-plugin.js` loads `.env` for local API handlers and
  resolves modules via `pathToFileURL` (correct Windows file URLs).
- `scripts/server.mjs` (production server) uses the same loader + `pathToFileURL`.
- `package.json` dev/preview normalized to plain `vite` / `vite preview`
  (works with or without `.env`, all platforms).
- `.gitattributes` (LF for text files) + `.nvmrc` (Node 22) added.
- **Live-proven in sandbox**: dev server boots with no `.env` (SPA 200,
  `/api/health` → structured `database_configured:false`); boots with a
  BOM+CRLF dummy `.env` (health flips to configured, provider detected);
  dummy `.env` removed after the test. True-Windows execution remains
  BLOCKED pending windows-latest CI (now configured, §3.7).

### 3.3 TASK 01.4 — Chat message persistence ✅
Extracted `persistTurnMessages` + normalizers into
`api/_lib/ai/chat-service.js` (exported, unit-tested):
- groundedness: `number | {score}` → finite, clamped `[0,1]`, else `null`
  (can never violate the `numeric CHECK 0..1` column).
- citations: non-array/non-object elements → filtered/`[]` (`NOT NULL jsonb` safe).
- metadata: non-plain-object → `{}`; injection screen recorded on customer row.
- Duplicate protection: SHA-256 idempotency key over
  `workspace:conversation:question` stored in `metadata->>idem`, checked
  within a 5-minute window — retries return `{deduped:true}` without inserting.
- Insert errors **throw** `message persistence failed: …` — a turn never
  reports success when its messages were not saved.
- Retrieval rows null-filtered (`safeChunks`) — malformed RAG rows cannot
  crash the turn with null dereferences.
- Regression suite: `tests/chat-persistence.test.js` (11 tests: normal,
  escalation, invalid shapes, dedupe, DB failure, missing ids).
Preserves `bec929f`'s normalization intent; closes its remaining gaps.

### 3.4 TASK 01.5 — Knowledge reindex utility ✅
`reindex-knowledge.mjs` refactored; core logic in `scripts/reindex-lib.mjs`:
- Explicit authorization: `--workspace <uuid>` **and** `--confirm <same-uuid>`
  required; mismatch/missing/invalid → refusal before any DB work.
- Reads `SUPABASE_URL`/`VITE_SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`
  from env/`.env`; missing config → clear error, **credentials never printed**.
- Only missing/malformed-embedding chunks selected by default; `--force`
  re-embeds all; `--dry-run` writes nothing; `--batch-size`, `--retries`
  (backoff) validated.
- Dimension guard: every vector validated against `EMBEDDING_DIM` (1536,
  matches `vector(1536)` schema) before any write.
- Workspace-scoped writes: `UPDATE … WHERE id = ? AND workspace_id = ?` —
  cross-workspace modification impossible.
- Failures counted per chunk with reasons; existing embeddings never nulled;
  exit code 1 if any chunk failed.
- Correct paging for force/dry-run/live modes with an anti-loop guard.
- Tests: `tests/reindex.test.js` (arg parsing, deterministic mock embedder,
  batch planning, scoped writes, dimension guard, retry/failure handling).

### 3.5 TASK 01.6 — Database permissions reproducibility ✅ (hosted run BLOCKED)
Migration `supabase/migrations/0006_least_privilege_grants.sql` (new,
idempotent, role-existence guarded → safe on Supabase and vanilla PG):
- `authenticated`: SELECT/INSERT/UPDATE/DELETE on all 20 app tables
  (RLS still gates rows); EXECUTE on `create_workspace`,
  `accept_workspace_invite`, `match_knowledge_chunks`, and the three RLS
  helpers.
- `service_role`: full access on app tables + `rate_limit_windows` +
  `consume_rate_limit` (server-only).
- `anon`/`PUBLIC`: **nothing** on tables; PUBLIC/anon EXECUTE revoked on
  all client RPCs/helpers (PG grants EXECUTE to PUBLIC by default — the
  pre-0006 gap); trigger functions executable by nobody directly.
- `rate_limit_windows`: service_role only (re-asserts 0005).
- Default privileges for future `public` objects: same posture, no PUBLIC.
- RLS policies unchanged (never disabled).
- Harness (`scripts/verify-postgres.py`) now simulates Supabase
  creation-time defaults *before* each migration file (faithful ordering)
  and asserts the 0006 posture (10 new checks) on real PostgreSQL.

### 3.6 TASK 01.7 — Configuration & dependency audit ✅
- Every `process.env.*` / `env.*` reference across `api/`, `src/`,
  `scripts/` traced (38 vars). `.env.example` completed: legacy
  `NEXT_PUBLIC_SUPABASE_*` aliases, `GOOGLE_AI_API_KEY` alias line,
  `PORT`, `NODE_ENV`/`VERCEL_ENV` platform note, `AI_EVAL_BASE_URL/TOKEN`
  section. Zero undocumented code vars remain.
- `AI_PROVIDER`/`AI_FALLBACK_PROVIDERS` verified wired via
  `parseProviderChain` in `api/_lib/env.js`.
- `npm audit --audit-level=high`: **0 vulnerabilities** (also a CI gate).
- `engines.node >=20`; `.nvmrc` = 22 (CI + local parity).

### 3.7 TASK 01.9 — CI hardening ✅ (evidence pending first run, §5)
- `verify` job is now a matrix: **ubuntu-latest + windows-latest**
  (lint · typecheck · test · build · SQL parse · secret scan · audit).
- SQL parse check extracted to `scripts/check-sql.py` (cross-platform;
  heredoc removed). Secret-scan/audit steps pinned to `shell: bash`.
- `postgres-verify` job unchanged in shape; now exercises 49 checks incl.
  0006 grants (auto-discovered migrations).

### 3.8 TASK 01.10 — Documentation ✅
README (migrations 0001–0006, Node/.nvmrc, Windows fresh-clone note,
reindex usage, ledger link), `docs/DATABASE_SCHEMA.md` (0005/0006 +
grant model), `docs/DEPLOYMENT_GUIDE.md` (0001..0006), `docs/TROUBLESHOOTING.md`
(fresh-clone boot, reindex refusals), `CHANGELOG.md`,
`docs/SALE_READINESS_LEDGER.md` (Phase 01 entry), this ledger.

## 4. Verification evidence (run 2026-12-26, sandbox)

| Gate | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | ✅ clean |
| Lint | `npm run lint` | ✅ 0 errors (110 pre-existing warnings) |
| Unit tests | `npm test` | ✅ **119/119** (12 files; +27 Phase 01: env-file 5, chat-persistence 11, reindex 11) |
| Build | `npm run build` | ✅ OK |
| SQL parse | `python3 scripts/check-sql.py` | ✅ 6/6 migrations |
| PostgreSQL harness | `python3 scripts/verify-postgres.py` | ✅ **49/49** (fresh 0001–0006, legacy upgrade, RLS isolation, 0005 rate limits, **0006 grants**, restore) |
| Dependency audit | `npm audit --audit-level=high` | ✅ 0 vulnerabilities |
| Secret scan | CI-equivalent `git grep` | ✅ clean; `.env` untracked |
| Runtime smoke | `npm run dev` ± `.env` | ✅ boots both modes; health endpoint correct |

*File-level counts: `tests/env-file.test.js`, `tests/chat-persistence.test.js`,
`tests/reindex.test.js` are new this phase; suite grew 92 → 119.

## 5. Blocked items (require external evidence — not fabricated)

| Item | Why blocked here | Evidence required to unblock |
|---|---|---|
| Windows *interactive* dev boot | Sandbox is Linux-only; CI proves the pipeline but not a desktop session | **PARTIAL → mostly proven 2026-12-26:** CI runs `51902741586` (windows-latest full pipeline green) and `51903200460` (all three jobs green incl. the dev-smoke step booting `npm run dev` with no `.env` on windows-latest + ubuntu and asserting `/api/health` + SPA). Remaining: a human clicking through the UI on a Windows desktop. |
| Hosted Supabase apply of 0006 + `supabase/tests/rls_isolation.sql` | No hosted project credentials | `supabase db push` output + isolation script run against the hosted project |
| Docker image build | No Docker CLI in sandbox | `docker build` + container smoke on a Docker host (Dockerfile/compose unchanged this phase) |
| Browser/visual (Playwright `e2e/visual.e2e.ts`, screenshots) | No browser binary in sandbox | `npx playwright test` on a browser-equipped host |
| Live AI/Stripe/email flows | No provider credentials | Sandbox keys per `.env.example`; eval runner remains BLOCKED-by-design without them |

## 6. Delivery notes

- Session branch is pinned; the requested
  `release/phase-01-stabilization` branch could not be created from this
  session. Phase 01 therefore lands on `arena/fe861821-ai-customer-platform`
  through the already-open PR #4 (updated in place). **No separate
  Phase 01 PR exists** — merge/no-merge remains a reviewer decision on PR #4.
- No force-pushes, no protected-branch writes, no RLS disabling, no live
  payments, no marketplace submission, no credential printing at any point.

## 7. Phase 01 completion status

**Substantially complete; Windows CI evidence attached (runs `51902741586` + `51903200460`, incl. dev-boot smoke on windows-latest). Formal completion still needs the hosted-Supabase 0006 apply (§5) — a buyer/staging step, not a code gap.**
All code-level tasks (01.1–01.10) are implemented with passing local
gates (119/119 unit, 49/49 PostgreSQL). Declaring unconditional
completion before the Windows CI job and hosted-migration evidence
exist would violate the evidence protocol — hence "substantially".

## 8. Phase 02 recommendation

1. **Close §5 evidence first** (attach Windows CI + hosted Supabase runs
   to PR #4; rebuild release archive from the new head).
2. Then Phase 02 hardening: staged rollout of 0006 to hosted (apply in
   staging, run isolation script, watch auth logs), live-provider evals
   (`scripts/eval-runner.mjs`) once keys exist, Playwright execution +
   genuine screenshots for the marketplace package, and a Docker build
   in CI (hosted runner) to replace the manual step.
3. Do not start feature work on top of Phase 01 until PR #4 merges —
   consolidation is the point of this phase.

## 9. Modified files (Phase 01)

New: `.gitattributes`, `.nvmrc`, `scripts/env-file.mjs`,
`scripts/reindex-lib.mjs`, `scripts/check-sql.py`,
`supabase/migrations/0006_least_privilege_grants.sql`,
`tests/env-file.test.js`, `tests/chat-persistence.test.js`,
`tests/reindex.test.js`, `docs/PHASE_01_LEDGER.md`.
Changed: `package.json`, `scripts/server.mjs`,
`scripts/vite-api-plugin.js`, `scripts/verify-postgres.py`,
`api/_lib/ai/chat-service.js`, `api/_lib/ai/providers.js`
(BOM/mojibake cleanup), `reindex-knowledge.mjs`, `.env.example`,
`.github/workflows/ci.yml`, `README.md`, `CHANGELOG.md`,
`docs/DATABASE_SCHEMA.md`, `docs/DEPLOYMENT_GUIDE.md`,
`docs/TROUBLESHOOTING.md`, `docs/SALE_READINESS_LEDGER.md`.
Merged (no content loss): `src/App.tsx`, `src/components/Analytics.tsx`
(conflict resolution at `8348629`).
