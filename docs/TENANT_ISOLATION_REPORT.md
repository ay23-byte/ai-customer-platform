# Tenant Isolation Report (Phase 06.5)

Evidence that workspace (tenant) boundaries hold across Phases 01–05.
Companions: MULTI_TENANT_ARCHITECTURE.md, DATABASE_SCHEMA.md.

## Isolation layers (defence in depth)

1. **Authentication → membership-verified workspace selection.**
   `requireWorkspace()` verifies the Supabase JWT remotely (`getUser`),
   loads memberships, and only accepts a client-supplied workspace id that
   matches a membership row (`pickWorkspaceId`, `api/_lib/auth.js`).
   Multi-workspace users must name their workspace explicitly.
2. **Application RBAC.** `api/_lib/rbac.js` is the single source of truth;
   every handler declares its permission (`tickets:read`, …). Viewer is
   excluded from tickets/analytics/billing by matrix design.
3. **Postgres RLS (deny-by-default).** Migration 0003 enables RLS on all
   tenant tables with policies via `has_workspace_permission()`; Phases
   04–05 migrations keep the house style *revoke-all-then-grant* per table
   (e.g. `incoming_events` is service-role only). Dashboard handlers use
   the caller's JWT client (`userDb`) so RLS applies even if an app-layer
   check were missed.
4. **Service-role call sites are explicit.** Where handlers use
   `serviceDb()` (billing reads, stats aggregates, indexing writes,
   exports, webhook processing, widget lookups), every query carries an
   explicit `workspace_id` filter derived from the verified context —
   never from client input. Phase 06 re-audited each call site (see
   API_SECURITY_MATRIX.md).
5. **API keys bind one workspace.** `rw_live_…` keys resolve server-side to
   exactly one `workspace_id` + scope set; there is no workspace parameter
   to spoof (`api/_lib/integrations/auth-api-key.js`).
6. **Widget public keys bind one workspace.** `rw_pub_…` resolves to a
   single widget configuration; chat continuation additionally requires
   the original `visitor_id` (Phase 06 re-verified), and conversations
   are forced to the widget channel of that workspace.
7. **Uniqueness backstops.** Omnichannel partial-unique indexes on
   `conversations/messages.metadata->>external_*_id`, outbox/delivery/
   email idempotency uniques — all per-workspace scoped (0010).

## SECURITY DEFINER inventory (SEC-22)

| Function | Migration | search_path | Purpose |
|---|---|---|---|
| `has_workspace_permission` helpers | 0003 | `''` (fully qualified) | RLS policy predicates without recursion |
| `create_workspace` | 0003/0004 | `public, extensions, pg_catalog` | atomic workspace + owner + trial + defaults |
| `accept_workspace_invite` | 0004 | pinned | token-hash redemption |
| `transfer_workspace_ownership` | 0007 | pinned | promote-then-demote + owner_id + audit row |
| `leave_workspace` | 0007 | pinned | self-exit with last-owner guard |
| `consume_rate_limit` | 0005 | pinned | atomic fixed-window limiter |

19 `search_path` settings across migrations; no DEFINER function runs
with an attacker-controllable search path.

## Verification evidence

- `scripts/verify-postgres.py` — **107/107** on a real Postgres+pgvector
  instance (harness in CI + locally): RLS owner-vs-viewer behaviour per
  table, service-only `incoming_events`, uniqueness constraints,
  `pg_dump`/restore preserving row counts **and** tenant isolation on the
  restored DB, post-upgrade uuid defaults, NOT NULL backfill idempotence.
- Unit suite (340 tests): `pickWorkspaceId` cross-workspace refusal,
  sole-membership default, multi-workspace explicit-id requirement
  (extended in `tests/security-phase06.test.js`); handler-level FakeDb
  cross-tenant cases from Phases 02–05 remain green.
- Export path (`/api/me` export): every table query includes
  `workspace_id = ctx.workspaceId`; secret-bearing tables excluded by
  design (documented in `api/me.js`).
- Phase 06 code re-audit: grep-verified that every `.from(...)` call in
  handlers either runs under the JWT client (RLS) or carries an explicit
  workspace filter; no unscoped tenant-table reads found.

## Residual notes

- Service-role usage concentrates trust in handler code review; the
  matrix in API_SECURITY_MATRIX.md is the checklist for future handlers.
- The widget surface is intentionally public per workspace; its data
  minimization (public config fields only) is enforced in `api/widget.js`
  and was re-verified in Phase 06.
- Hosted-environment RLS behaviour is verified against local Postgres
  16 + pgvector; hosted confirmation awaits operator migration of
  0006–0010 (SEC-27 BLOCKED).
