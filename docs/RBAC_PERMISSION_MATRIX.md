# ResolveAI — RBAC Permission Matrix

Single source of truth: `PERMISSIONS` in `api/_lib/rbac.js`, mirrored
function-for-function in SQL (`public.has_workspace_permission`, 0003).
Frontend visibility mirrors this table for UX only — authorization is
always enforced server-side (API gate) **and** at the database (RLS
policies + column privileges + SECURITY DEFINER RPC checks).

Roles (highest → lowest): **owner > admin > agent / analyst > viewer**.
Agent and analyst are peers with disjoint scopes (agent: conversations/
tickets; analyst: analytics/tickets-read).

## Permission matrix

✓ = allowed · — = denied · (API) = enforced mainly at API layer, DB backstop noted

| Permission | Owner | Admin | Agent | Analyst | Viewer | Covers |
|---|---|---|---|---|---|---|
| `workspace:read` | ✓ | ✓ | ✓ | ✓ | ✓ | Workspace row visibility (RLS `is_workspace_member`) |
| `workspace:update` | ✓ | ✓ | — | — | — | Rename workspace (name/slug only; owner_id is RPC-only since 0007) |
| `workspace:delete` | ✓ | — | — | — | — | Hard-delete workspace (owner + exact-name confirmation); also gates ownership transfer at API layer |
| `members:read` | ✓ | ✓ | ✓ | ✓ | ✓ | Member list (profiles embedded via RLS: only own profile row resolves for direct PostgREST reads) |
| `members:manage` | ✓ | ✓ | — | — | — | Invite/cancel invites, change roles, remove members (last-owner guard trigger at DB) |
| `agents:read` | ✓ | ✓ | ✓ | ✓ | ✓ | List AI agents |
| `agents:manage` | ✓ | ✓ | — | — | — | Create/update/delete AI agents |
| `knowledge:read` | ✓ | ✓ | ✓ | ✓ | ✓ | List sources/chunks (`match_knowledge_chunks` RPC re-checks membership) |
| `knowledge:manage` | ✓ | ✓ | — | — | — | Ingest/update/delete knowledge (chunks written service-role only) |
| `conversations:read` | ✓ | ✓ | ✓ | ✓ | ✓ | List/read conversations + messages |
| `conversations:reply` | ✓ | ✓ | ✓ | — | — | Create conversations, reply (staff messages `sender='agent'`), update status/priority (API), INSERT policy |
| `conversations:assign` | ✓ | ✓ | ✓ | — | — | Assign/unassign conversations (API checks assignee is a member) |
| `conversations:delete` | ✓ | ✓ | — | — | — | Delete conversations (API) |
| `tickets:read` | ✓ | ✓ | ✓ | ✓ | — | List/read tickets (viewer excluded — intentional) |
| `tickets:manage` | ✓ | ✓ | ✓ | — | — | Create/update/resolve tickets (RLS `for all`) |
| `analytics:read` | ✓ | ✓ | — | ✓ | — | `/api/stats` (agent/viewer denied at API gate) |
| `billing:read` | ✓ | ✓ | — | — | — | Subscriptions/invoices/usage select policies |
| `billing:manage` | ✓ | — | — | — | — | Checkout/portal initiation only; state changes come from Stripe webhooks (service role) |
| `settings:manage` | ✓ | ✓ | — | — | — | Bot settings (`bot_settings` write policy) |
| `widget:manage` | ✓ | ✓ | — | — | — | Widget configuration writes (read = any member) |
| `integrations:manage` | ✓ | ✓ | — | — | — | Integrations, API keys, webhook endpoints (`for all` policies) |
| `audit:read` | ✓ | ✓ | — | — | — | Audit log reads (service-role writes only) |
| `export:data` | ✓ | ✓ | — | — | — | Full workspace export (service-role read after API gate; rate-limited 5/h) |

## Enforcement layers

| Layer | Mechanism | Failure mode it prevents |
|---|---|---|
| API gate | `requireWorkspace(req, {permission})` verifies JWT → membership → `can(role, perm)` | Direct calls with forged `workspace_id` (never trusted; must match a membership) |
| RLS policies | `has_workspace_permission()` in policies (0003), `WITH CHECK` hardened in 0007 | Direct PostgREST access bypassing the API |
| Column privileges | 0007: `profiles.email`, `workspace_members.user_id/workspace_id`, `workspaces.owner_id` not client-updatable | Privilege escalation via direct column updates |
| RPC checks | `transfer_workspace_ownership` / `leave_workspace` / `accept_workspace_invite` re-verify role/membership in SQL | TOCTOU and API-bypass on sensitive transitions |
| Guard trigger | `guard_last_owner` (advisory-lock serialized since 0007) | Stranding a workspace with zero owners, incl. concurrent demotions |
| Frontend | Buttons/menus hidden by role | UX only — never relied upon for security |

## Lifecycle operations

| Operation | Who | Path | Guards |
|---|---|---|---|
| Transfer ownership | Current owner only | `POST /api/workspaces?action=transfer-ownership` → RPC | Target must be member; promote-then-demote in one transaction; audit row in same txn |
| Grant co-owner (role change) | Owner (API) | `PUT ?action=member` | `workspaces.owner_id` unchanged (primary owner); multiple `owner` members allowed, last-owner guard counts them |
| Leave workspace | Any member (self) | `POST ?action=leave` → RPC | Last owner refused by guard trigger |
| Remove member | `members:manage` | `DELETE ?action=member` | Last owner refused (API count check + DB trigger) |
| Change role | `members:manage` (owner-only to grant `owner`) | `PUT ?action=member` | Last-owner guard on demotion |
| Invite | `members:manage` | `POST ?action=invite` | Roles exclude `owner`; token SHA-256 hashed; 7-day expiry; duplicate pending cancelled-and-replaced; email must match on accept |
| Cancel invite | `members:manage` | `POST ?action=invite-cancel` | Only pending invites |
| Accept invite | Invited user (matching email) | `POST ?action=accept-invite` → RPC | Single-use, expiry, cancelled rejected, owner-role invites rejected |
| Delete workspace | Owner | `DELETE /api/workspaces` | Exact `confirm_name` required; cascades all tenant data |
| Archive/restore | `workspace:update` | `POST ?action=archive\|restore` | Sets/clears `deleted_at`; hidden from workspace lists while archived |

## Verification evidence

- PostgreSQL harness (`scripts/verify-postgres.py`, real PG16+pgvector):
  role-denial checks per table, last-owner guard, transfer/leave/invite
  RPC behavior, column-privilege denials — see Phase 02 ledger.
- Unit tests: `tests/rbac.test.js` (permission table mirrors SQL),
  `tests/auth.test.js` (workspace picking never trusts client ids).
- Hosted PostgREST behavior with real JWTs: **BLOCKED** pending a
  staging Supabase project (see `docs/PHASE_02_LEDGER.md`).
