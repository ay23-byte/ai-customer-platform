# ResolveAI — Phase 02 Ledger

**Phase 02 — Database, Authentication and Multi-Tenant Architecture**
Branch: `arena/fe861821-ai-customer-platform` (session-pinned; carries
open PR #4 with a Phase 02 addendum — the requested
`release/phase-02-database-authentication` branch cannot be created
from this session, same constraint as Phase 01).
Date: 2026-12-26 (UTC). Protocol: audit → implement → test → evidence →
ledger. Hosted-service claims are never made without executed evidence.

Status key: **COMPLETE** = implemented + locally verified ·
**PARTIAL** = implemented, verification limited · **BLOCKED** = needs
external credentials/environment (exact evidence listed) ·
**FAILED** = attempted and failing (none open) · **N/A** with justification.

---

## 1. Audit findings (TASK 02.1) — what was actually wrong

Schema/code inspection of 0001–0006 + every API + auth frontend found:

| # | Severity | Finding |
|---|---|---|
| F-1 | **High** | `POST /api/me {export}` called `.eq('workspace_id')` **without the value** — export queries unscoped/broken (service-role client ⇒ potential cross-tenant exposure class) |
| F-2 | **High** | Password-reset dead end: recovery emails land with a live session + `?reset=1`, but the App gate rendered the dashboard, so the update-password screen was unreachable; post-reset flow also never signed out the recovery session |
| F-3 | **High** | No ownership-transfer path (`workspaces.owner_id` immutable by clients yet nothing could change it); no self-service leave; invite cancel/list missing; duplicate pending invites unrestricted |
| F-4 | **Medium** | Tenant `workspace_id` columns nullable on fresh installs (agents, bot_settings, subscriptions, invoices, knowledge_sources, conversations, messages) — orphan rows invisible to members but writable by bugs |
| F-5 | **Medium** | Legacy-upgraded tables (agents/conversations/…) lack `created_at`/`updated_at` (0001 ALTER lists omitted them) while 0004 touch triggers assign `updated_at` — **any UPDATE on a legacy row fails** |
| F-6 | **Medium** | `usage_events.conversation_id` had no FK (orphans possible); several FK/filter columns unindexed (`assigned_to` filters, usage conversation lookups) |
| F-7 | **Medium** | Column-level escalation surface: clients could UPDATE `profiles.email` (invite-match identity!), `workspace_members.user_id`, `workspaces.owner_id` via direct PostgREST (RLS `USING` without equivalent `WITH CHECK`) |
| F-8 | **Medium** | `guard_last_owner` race: two concurrent demotions could both pass the count check and strand a workspace ownerless |
| F-9 | **Medium** | `create_workspace`/accept-invite failed for pre-trigger legacy users with missing profile rows (FK violation on `owner_id`/membership) |
| F-10 | **Medium** | Account deletion deleted memberships first, then profile, then Auth user — sole-owner users hit the guard trigger mid-sequence with a raw error; partial states possible |
| F-11 | **Low** | `deleteWorkspace` name confirmation was optional (checked only if sent); archived-workspace column (`deleted_at`) existed but was unused |
| F-12 | **Low** | `getSession()` rejection could stick the loading screen forever; raw provider auth errors shown to users (incl. enumeration-revealing variants); unverified-account path had no resend affordance |
| F-13 | **Low** | `/api/stats` pulled up to 5k/10k oldest rows per dashboard hit and derived “totals” from truncated sets |

## 2. Requirement tracking

| Task | Requirement | Status | Evidence |
|---|---|---|---|
| 02.1 | Full schema audit + repair inconsistencies | **COMPLETE** | Findings F-1…F-13; repairs in 0007; harness 79/79 |
| 02.2 | Reproducible install (fresh/upgrade/re-run/recovery/restore); harness reproduces real permissions | **COMPLETE** (hosted apply BLOCKED) | Fresh 0001–0007 + legacy serial→uuid upgrade + backfill→re-run 0007 → NOT NULL enforced; dump/restore; creation-time-defaults simulation with per-grantee exclusion tracking (no blanket-grant masking). Hosted `supabase db push`: **BLOCKED** (no project creds) |
| 02.3 | Complete authentication system | **PARTIAL** | All flows implemented; friendly-error mapping + resend unit-tested (7 tests); reset dead-end fixed; session expiry/restore hardened. Hosted registration/login/confirm/reset/OAuth execution: **BLOCKED** (no staging project/SMTP) |
| 02.4 | Profile management | **COMPLETE** (avatar upload N/A) | Auto-create trigger + repair paths; PUT /api/me (name/avatar-URL/preferences, no mass assignment); initials fallback UI; export-profile; guarded account deletion. File-upload avatars **N/A** — no storage buckets ship; URL avatar + initials is the supported path (documented) |
| 02.5 | Workspace lifecycle | **COMPLETE** | Create (atomic RPC incl. subscription/settings/widget/audit), rename, switch (membership-verified), transfer (atomic RPC), leave (RPC + guard), archive/restore, delete (owner + exact-name). Profiles repaired on create (F-9) |
| 02.6 | Multi-tenant isolation | **COMPLETE** (hosted JWT paths BLOCKED) | API gate + RLS + column grants + RPC re-checks; harness: two-workspace isolation, cross-tenant denials, RPC membership checks, restored-DB isolation. Real-JWT PostgREST paths need hosted project |
| 02.7 | RBAC (5 roles, matrix, 3-layer enforcement) | **COMPLETE** | `docs/RBAC_PERMISSION_MATRIX.md`; JS↔SQL permission mirror unchanged & consistent; role-change/remove/last-owner/transfer/expiry semantics tested in harness; frontend visibility documented as UX-only |
| 02.8 | Invitations & member management | **COMPLETE** (SMTP BLOCKED) | Hashed tokens, 7-day expiry, duplicate pending impossible (partial unique index) + cancel-and-replace, cancel endpoint+UI, single-use accept, email-match enforced in RPC, owner invites rejected, manual token delivery honest (`email_status: not_sent_configure_smtp`). Real SMTP delivery: **BLOCKED** |
| 02.9 | Performance optimization | **COMPLETE** | 5 justified indexes (0007); stats.js → SQL COUNTs + windowed fetches (F-13); list endpoints already paginated ≤100 (`pagination()`); EXPLAIN evidence in harness for retrieval. No speculative indexes added |
| 02.10 | Transactions & integrity | **COMPLETE** | Workspace create/transfer/leave are single-tx RPCs; chat persistence idempotent (Phase 01); ingest marks sources `failed` on partial error (pre-existing, verified); concurrent demotion serialized via advisory lock (F-8); sole-owner deletion pre-check (F-10) |
| 02.11 | Export/deletion/retention | **COMPLETE** | Workspace export (fixed F-1, batched, secrets excluded, embeddings excluded-by-design), profile export, conversation/ticket/knowledge deletion via existing owner-gated endpoints, account deletion guarded, retention documented (`MULTI_TENANT_ARCHITECTURE.md`). No legal-certification claims |
| 02.12 | Audit logging | **COMPLETE** | `logAudit` (hashed IP, ids/enums only) wired across workspace/member/invite/profile/settings/export/delete events; RPC-internal audit for transfer/leave/create; failure returns flag (best-effort by design, critical paths audited inside the same transaction) |
| 02.13 | Backup & disaster recovery | **COMPLETE** (hosted drill BLOCKED) | `scripts/backup-db.sh` + guarded `restore-db.sh`; sandbox round-trip verified (backup→dry-run→restore→row check; refusal paths); harness dump/restore on every run; `docs/BACKUP_AND_RECOVERY.md` |
| 02.14 | Automated testing | **COMPLETE** (hosted suites BLOCKED) | +30 PG harness checks (79 total), +17 unit tests (136 total): auth errors, export scoping/batching, sole-owner logic, profile validation. Hosted auth/E2E suites: **BLOCKED** (see §4) |
| 02.15 | Documentation | **COMPLETE** | This ledger + AUTHENTICATION_GUIDE + RBAC_PERMISSION_MATRIX + MULTI_TENANT_ARCHITECTURE + BACKUP_AND_RECOVERY (new); DATABASE_SCHEMA/SECURITY_MODEL/TROUBLESHOOTING/DEPLOYMENT_GUIDE/SALE_READINESS_LEDGER/CHANGELOG updated |

## 3. Verification evidence (2026-12-26, sandbox)

| Gate | Result |
|---|---|
| `npm ci --ignore-scripts` (clean copy) | ✅ (CI + local repro) |
| `npm run typecheck` | ✅ clean |
| `npm run lint` | ✅ 0 errors (123 pre-existing warnings) |
| `npm test` | ✅ **136/136** (14 files; Phase 01 baseline 119 → +17) |
| `npm run build` | ✅ OK |
| `npm audit --audit-level=high` | ✅ 0 vulnerabilities |
| `python3 scripts/verify-postgres.py` (real PG16 + pgvector) | ✅ **79/79** (fresh 0001–0007, legacy upgrade + backfill/re-run, RLS isolation, 0006+0007 grant posture, invites/transfer/leave/profile-repair/FK/index behaviors, dump/restore isolation) |
| `python3 scripts/check-sql.py` | ✅ 7/7 migrations parse |
| Backup/restore scripts | ✅ round-trip on disposable PG; guard refusals verified |
| GitHub CI (PR #4) | ✅ runs `51902741586`, `51903200460`, head run — ubuntu + windows + postgres all green (re-run required for Phase 02 head; see PR) |

## 4. BLOCKED items (exact missing evidence)

| Item | Missing | Unblocks |
|---|---|---|
| Hosted Supabase: `supabase db push` 0001–0007, `supabase/tests/rls_isolation.sql`, real-JWT PostgREST paths | Staging project URL/keys + service-role key | 02.2/02.6 hosted evidence |
| Hosted Auth: register/confirm/login/reset/OAuth execution, SMTP delivery | Staging Auth + SMTP config + test mailbox | 02.3/02.8 hosted evidence |
| Playwright E2E execution + screenshots | Browser binary + staging env | `e2e/visual.e2e.ts` |
| Docker image build | Docker host/CLI | Buyer packaging rehearsal |

## 5. New migrations

- **0007_phase02_hardening.sql** (only new migration): profiles
  avatar/preferences + email-sync trigger; invite `cancelled_at` +
  pending-unique index; members `updated_at`; guarded NOT NULL tenancy;
  legacy timestamp columns; usage FK; 5 indexes; RPC v2 + transfer/leave
  RPCs; advisory-lock guard; column privileges; `WITH CHECK` policies.
  Additive/idempotent; legacy DBs with NULLs skip NOT NULL with a NOTICE
  and enforce on re-run after backfill (harness-proven).

## 6. Completion status

**Substantially complete in-sandbox.** Every locally achievable
acceptance criterion passes with executed evidence (79/79 PG, 136/136
unit, CI green). Phase 02 is **not** declared fully verified:
hosted-Auth/Supabase execution, SMTP delivery, Playwright, and Docker
build remain BLOCKED (§4) — claiming otherwise would violate the
evidence protocol.

## 7. Phase 03 recommendation

1. Attach §4 hosted evidence (staging Supabase + SMTP + one Playwright
   run + Docker build) to PR #4, then merge.
2. Phase 03 candidates: storage-backed avatars/KB files with signed
   URLs, automated retention jobs (rate-limit pruning, audit archival),
   email delivery via a provider adapter (invite/password mails with
   honest status), and a pg_trgm-backed global search index once
   conversation volume justifies it.
