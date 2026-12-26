# ResolveAI — Multi-Tenant Architecture

## Tenancy model

- **Workspace = tenant.** Every tenant-owned row carries `workspace_id`
  (NOT NULL since 0007 on fresh installs; legacy DBs: guarded — backfill
  then re-run 0007, see `DATABASE_SCHEMA.md`).
- Membership is the only authorization root: `workspace_members
  (workspace_id, user_id, role)`. There is no global admin bypass in
  application code; the service role is a transport-level privilege,
  always paired with explicit server-side membership/permission checks.
- Client-supplied workspace ids are hints, never proof
  (`pickWorkspaceId`: must match a membership row, else 403).

## Isolation layers (defence in depth)

1. **API gate** — `requireWorkspace()` verifies JWT + membership + RBAC
   permission for every workspace-scoped endpoint; privileged helpers
   (exports, widget public lookups, chat persistence) re-check
   membership or a widget public key before using the service client.
2. **RLS** — every public table has RLS enabled (0003/0005). Policies
   are `authenticated`-only and membership/permission-based via
   SECURITY DEFINER helpers; `processed_webhook_events` and
   `rate_limit_windows` have **no** client policies (service-role only).
3. **Grants/columns** — 0006 least-privilege table grants; 0007 column
   grants (identity columns immutable for clients) and write-grant
   removal on select-only tables.
4. **RPCs** — sensitive transitions (create/accept/transfer/leave,
   retrieval, rate limiting) are SECURITY DEFINER functions that
   re-verify auth.uid()/membership in SQL.
5. **Retrieval** — `match_knowledge_chunks` filters by workspace in SQL
   and requires membership for authenticated callers; service-role
   calls are issued only after server-side authorization (documented
   trust boundary in the function body).

## Workspace lifecycle

| Operation | Mechanism | Atomicity |
|---|---|---|
| Create | `create_workspace()` RPC | One transaction: workspace + owner membership + trial subscription + bot settings + widget config (public key) + audit row. Profile row repaired if missing (0007). |
| Rename/update | `PUT /api/workspaces` (`workspace:update`) | Single-row update; `owner_id` not client-writable |
| Transfer ownership | `transfer_workspace_ownership()` RPC | One transaction: promote target → demote caller → set `owner_id` → audit row |
| Leave | `leave_workspace()` RPC | Delete own membership; last-owner guard blocks stranding |
| Archive/restore | `deleted_at` set/clear (`workspace:update`) | Soft state; archived workspaces hidden from lists, data intact |
| Delete | Owner + exact-name confirmation | FK cascades remove all tenant rows (members, invites, chunks, conversations, messages, tickets, usage, audit, keys…) |
| Invite/accept | Token = random 24-byte hex, stored SHA-256 | Pending-unique index; single-use; expiry 7d; email must match |

## Data exports & deletion (TASK 02.11)

- **Workspace export** (`POST /api/me {action:'export'}`, `export:data`,
  rate-limited): all tenant tables incl. knowledge chunk *content*
  (embeddings excluded — re-embed on import), conversations, messages,
  tickets, billing, usage, audit logs. Secrets tables
  (API keys, webhook signing secrets, invite tokens) are **never**
  exported. Bounded batches (1k) with per-table truncation flags at
  20k rows. Audit-logged.
- **Profile export** (`export-profile`): own profile + memberships.
- **Account deletion**: sole-owner workspaces block deletion (409 +
  list) until transferred/deleted; then Auth-user deletion cascades
  profile + memberships. Audit-logged before and after.
- **Retention**: no automated pruning ships by default, except the
  documented operational note for `rate_limit_windows` (prune >2 days)
  and audit-log growth being the buyer's retention-policy decision.
  Nothing here claims legal/regulatory certification (GDPR/CCPA
  readiness: exports + deletion primitives exist; DPA/consent text is
  in `docs/legal/` drafts marked REQUIRES COUNSEL).

## Known architectural notes

- `usage_events.conversation_id` FK is `SET NULL` (0007): the usage
  ledger intentionally survives conversation deletion.
- Legacy (pre-workspace) rows upgraded in place keep building on the
  same tables; the guarded NOT NULL in 0007 documents the backfill.
- `workspaces.owner_id` = primary owner; co-owners can exist via role
  changes by an owner. The last-owner guard counts member rows, not
  `owner_id`, so the invariant “≥1 owner member” always holds.
