# ResolveAI — Database Schema

Postgres (Supabase) with `pgcrypto` + `pgvector`. Migrations in
`supabase/migrations/` apply in filename order (`0001` → `0004`) and are
idempotent (`IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`) so they can run over
the legacy prototype database as well as a clean project.

> Verification status: all four migration files pass PostgreSQL grammar
> parsing (pglast, also enforced in CI). **Live execution against Postgres is
> BLOCKED in the authoring sandbox** (no Postgres/Supabase available there) —
> run `supabase db push` (or paste into the SQL editor) on a staging project,
> then `supabase/tests/rls_isolation.sql` via psql. See IMPLEMENTATION_LEDGER.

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
| `api_keys` | Workspace REST keys | SHA-256 hash unique; prefix for display |
| `webhook_endpoints` | Outbound webhooks | signing secret server-only |
| `widget_configurations` | Embed config per workspace | unique(workspace_id, public_key) |
| `processed_webhook_events` | Webhook idempotency | PK(provider,event_id) |

Every tenant-owned row carries `workspace_id` (FK → workspaces, cascade
delete). `messages.workspace_id` is denormalized from its conversation for
RLS/query simplicity and is always written by server code.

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
2. Apply 0001–0004. Legacy rows keep `workspace_id = NULL` initially.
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
