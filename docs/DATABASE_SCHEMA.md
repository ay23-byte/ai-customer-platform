# ResolveAI — Database Schema

Postgres (Supabase) with `pgcrypto` + `pgvector`. Migrations in
`supabase/migrations/` apply in filename order (`0001` → `0012`) on fresh projects. Existing installations must apply only
pending migrations in order. Do not replay historical grants against newer RPC
signatures; see the hosted upgrade section in DEPLOYMENT_GUIDE.

> Verification status: all migration files pass PostgreSQL grammar
> parsing (pglast, also enforced in CI). > **`scripts/verify-postgres.py` executes all migrations on real PostgreSQL
> 16 + pgvector: 116/116 checks recorded after migration 0012** (fresh install, legacy upgrade, RLS
> isolation, rate limits, 0006 grants, dump/restore). Hosted-project
> execution (`supabase db push` + `supabase/tests/rls_isolation.sql`)
> remains the buyer's staging step. See IMPLEMENTATION_LEDGER / PHASE_01_LEDGER.

## Tables

| Table | Purpose | Key constraints |
|---|---|---|
| `profiles` | Mirror of `auth.users` (trigger-created) | PK → auth.users |
| `workspaces` | Tenant root | slug unique |
| `workspace_members` | Membership + role | PK(workspace_id,user_id); role CHECK; last-owner trigger |
| `workspace_invites` | Email invites (SHA-256 token hash, 7-day expiry) | accepted via definer RPC, email must match |
| `agents` | AI agents (provider/model/tone/prompts/threshold) | workspace FK |
| `bot_settings` | Per-workspace default bot settings | unique(workspace_id) |
| `knowledge_sources` | Ingested documents | unique(workspace_id, content_hash) partial (dedupe) |
| `knowledge_chunks` | Chunks: `vector(1536)` embedding + generated `tsvector` | unique(source, chunk_index); HNSW + GIN indexes |
| `conversations` | Chat/agent threads | workspace FK; status/priority CHECKs |
| `messages` | customer/ai/agent/system | workspace denormalized; groundedness 0..1 CHECK; citations jsonb |
| `tickets` | Human support queue | internal_notes jsonb; resolved_at |
| `subscriptions` | Plan state (webhook-written) | unique(workspace_id); provider ids indexed |
| `invoices` | Provider invoices | unique(provider_invoice_id) |
| `usage_events` | Metering source of truth | type CHECK; (workspace,type,created) index |
| `audit_logs` | Sensitive-action log | workspace FK |
| `integrations` | Adapter registry rows | unique(workspace,type,name) |
| `api_keys` | Workspace REST keys | SHA-256 hash unique; prefix for display; `scopes text[]` (0010, backfilled for legacy keys) |
| `webhook_endpoints` | Outbound webhooks | signing secret server-only; `signing_secret_encrypted` (0010, AES-256-GCM; legacy plaintext cleared on rotate) |
| `integration_connections` | Per-workspace connector state (0010) | unique(workspace, connector); credentials encrypted only; status CHECK |
| `event_outbox` | Durable event ledger (0010) | unique(workspace, idempotency_key) partial; redacted payloads |
| `webhook_deliveries` | Delivery attempts/ledger (0010) | unique(endpoint, event) partial; retry fields |
| `incoming_events` | Inbound dedupe ledger (0010) | unique(connector, workspace, external_event_id); service-role only (no authenticated policy) |
| `email_deliveries` | Email queue/ledger (0010) | unique(workspace, dedupe_key) |
| `sync_runs` | Sync attempt ledger (0010) | status CHECK (running/complete/failed) |
| `conversations`/`messages` (0010 indexes) | Omnichannel identity | partial uniques on `metadata->>external_conversation_id` / `external_message_id` |
| `widget_configurations` | Embed config per workspace | unique(workspace_id, public_key) |
| `processed_webhook_events` | Webhook idempotency | PK(provider,event_id) |

Every tenant-owned row carries `workspace_id` (FK → workspaces, cascade
delete). `messages.workspace_id` is denormalized from its conversation for
RLS/query simplicity and is always written by server code.

## Privileges (0006 — least privilege, reproducible)

Object privileges are declared in-repo (no dashboard-only state):

| Role | Tables | RPCs / functions |
|---|---|---|
| `authenticated` | SELECT/INSERT/UPDATE/DELETE on all app tables except `rate_limit_windows` (RLS still gates rows) | EXECUTE: `create_workspace`, `accept_workspace_invite`, `match_knowledge_chunks`, RLS helpers |
| `service_role` | ALL on every table incl. `rate_limit_windows` | EXECUTE: `consume_rate_limit` (+ all above) |
| `anon`, `PUBLIC` | none | none (`PUBLIC` revoked — PG grants EXECUTE to PUBLIC by default) |

Trigger functions (`touch_updated_at`, `guard_last_owner`, `handle_new_user`)
are executable by nobody directly; triggers still fire. Default privileges
for future `public` objects follow the same posture. The migration is
role-existence guarded, so it applies on Supabase and vanilla Postgres alike.

## Phase 02 hardening (0007)

- `profiles.avatar_url` (https-only check), `preferences` (object jsonb);
  `sync_profile_email` trigger keeps `profiles.email` in sync with
  `auth.users`.
- `workspace_invites.cancelled_at` + partial unique index
  `invites_pending_uniq` (one pending invite per workspace+email).
- `workspace_members.updated_at` (+ touch trigger).
- Tenant `workspace_id` NOT NULL on agents/bot_settings/subscriptions/
  invoices/knowledge_sources/conversations/messages — **guarded**: legacy
  DBs with NULLs get a NOTICE instead of a failure; backfill NULLs to a
  default workspace, then re-run 0007 to enforce (harness-proven).
- Legacy tables gain missing `created_at`/`updated_at` (0004 touch
  triggers previously broke UPDATEs on legacy-upgraded rows).
- `usage_events.conversation_id` FK → conversations `ON DELETE SET NULL`
  (added NOT VALID, validated when orphan-free).
- Indexes: `conv_ws_assignee_idx`, `tickets_ws_assignee_idx`,
  `ks_ws_status_created_idx`, `usage_conv_idx`, `kc_reindex_idx`.
- RPCs: `create_workspace`/`accept_workspace_invite` repair missing
  profile rows; accept rejects cancelled + owner-role invites; new
  `transfer_workspace_ownership` and `leave_workspace`;
  `guard_last_owner` serializes via `pg_advisory_xact_lock`.
- Column privileges: clients may update only
  `profiles(display_name, avatar_url, preferences)`,
  `workspace_members(role)`, `workspaces(name, slug, deleted_at, updated_at)`;
  select-only tables (subscriptions, invoices, usage_events, audit_logs,
  knowledge_chunks) have no client write grants; messages immutable.

## RLS (0003)

RLS enabled on all tables. Helpers (SECURITY DEFINER, `search_path=''`):
`current_workspace_role(ws)`, `is_workspace_member(ws)`,
`has_workspace_permission(ws, perm)` (mirrors `api/_lib/rbac.js`).
Policies: members read tenant content; writes gated per permission;
`subscriptions`/`invoices` read-only for billing roles and never client-writable;
`usage_events`/`audit_logs` server-written; `messages` authenticated INSERT
only as `sender='agent'` in a conversation of the same workspace;
`processed_webhook_events` has no authenticated policies.

## RPCs (0004)

- `create_workspace(p_name)` — atomic workspace bootstrap (owner membership,
  trial subscription, bot settings, widget config with `rw_pub_…` key).
- `accept_workspace_invite(p_token_hash)` — joins workspace iff token valid,
  unexpired, and the signed-in profile email matches the invite.
- `match_knowledge_chunks(p_workspace_id, p_query_embedding, p_query_text, p_match_count)` —
  hybrid retrieval: `0.7·(1−cosine_distance) + 0.3·ts_rank` (tsvector-only
  when embedding null). Authenticated callers must be members of
  `p_workspace_id`; service-role calls (auth.uid() null) are issued only by
  our server after authorization (membership or widget key).

## Embedding dimension

`knowledge_chunks.embedding` is `vector(1536)` (`EMBEDDING_DIM` in
`api/_lib/ai/providers.js`), matching OpenAI `text-embedding-3-small`.
Gemini `text-embedding-004` natively returns 768 dims: those vectors are
rejected by the dimension check and retrieval falls back to tsvector until a
dimension-matching model/migration is chosen. Changing dimension requires a
new migration (`ALTER TABLE … ALTER COLUMN embedding TYPE vector(N)`) plus
re-indexing (`POST /api/knowledge?action=reindex`).

## Legacy upgrade procedure (prototype DB → this schema)

1. Back up (Supabase dashboard → Database → Backups / `pg_dump`).
2. Apply 0001–0006. Legacy rows keep `workspace_id = NULL` initially.
3. Create the owner workspace via the app (sign up → onboarding), then in SQL
   assign legacy rows: `update public.agents set workspace_id = '<ws>' …`
   per table (agents, knowledge_sources, conversations→messages via
   conversation, bot_settings, subscriptions, invoices), rebuild chunks by
   re-saving each knowledge source (Knowledge → Edit/Retrain) so embeddings
   exist, and set `conversations.workspace_id` + denormalized
   `messages.workspace_id`.
4. Rotate any previously shared keys; verify with `supabase/tests/rls_isolation.sql`.

Rollbacks: migrations are additive; rollback = restore backup taken in step 1.
There is no destructive `down` migration by design (see DEPLOYMENT_GUIDE).
