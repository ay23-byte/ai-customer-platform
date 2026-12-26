-- Phase 05: integrations, omnichannel, events.
-- Additive only. Adds: API-key scopes (RA-01/02), encrypted webhook secrets
-- (WH-03), integration_connections, event_outbox (EV-01), webhook_deliveries
-- (WH-01/02), incoming_events dedupe ledger (IW-01), email_deliveries
-- (EM-01), sync_runs (SY-01), and omnichannel external-id unique indexes
-- (OM-01). Existing tables/columns are untouched except additive columns.

-- Re-assert least privilege on the Phase 04 jobs table (idempotent; keeps
-- anon/public holds at zero across migration order on managed Postgres).
revoke all on public.knowledge_jobs from public, anon;

-- --------------------------------------------------------------------- api_keys scopes
alter table public.api_keys
  add column if not exists scopes text[] not null default '{}';
-- Keys issued before scopes existed were advertised as a working REST API;
-- grant them the full non-admin scope catalog (all scopes are read/write
-- within the workspace, none are administrative — see api/_lib/integrations/scopes.js).
update public.api_keys
set scopes = array['agents:read','conversations:read','conversations:write','messages:write','tickets:read','tickets:write','knowledge:read','metrics:read']
where scopes = '{}';

-- ------------------------------------------------------------- webhook secrets at rest
alter table public.webhook_endpoints
  add column if not exists signing_secret_encrypted text,
  add column if not exists description text not null default '';

-- --------------------------------------------------------------------- integration_connections
create table if not exists public.integration_connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  connector text not null,
  status text not null default 'not_configured'
    check (status in ('not_configured','configured_unverified','connected_verified','degraded','synchronizing','failed','disconnected')),
  config jsonb not null default '{}'::jsonb,              -- non-secret config only
  credentials_encrypted text,                              -- AES-256-GCM blob (credentials.js); never plaintext secrets
  last_test_at timestamptz,
  last_test_ok boolean,
  last_error text,                                         -- sanitized, bounded
  last_event_at timestamptz,
  sync_cursor jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, connector)
);
alter table public.integration_connections enable row level security;
drop policy if exists integration_connections_all on public.integration_connections;
create policy integration_connections_all on public.integration_connections for all to authenticated
  using (public.has_workspace_permission(workspace_id, 'integrations:manage'))
  with check (public.has_workspace_permission(workspace_id, 'integrations:manage'));
revoke all on public.integration_connections from public, anon;
grant select, insert, update, delete on public.integration_connections to authenticated;
grant all on public.integration_connections to service_role;

-- --------------------------------------------------------------------- event_outbox
create table if not exists public.event_outbox (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  type text not null,
  schema_version int not null default 1,
  resource_type text,
  resource_id uuid,
  payload jsonb not null default '{}'::jsonb,              -- bounded, redacted snapshot (see events.js)
  idempotency_key text,
  created_at timestamptz not null default now(),
  dispatched_at timestamptz
);
create unique index if not exists event_outbox_idem_uidx
  on public.event_outbox (workspace_id, idempotency_key)
  where idempotency_key is not null;
create index if not exists event_outbox_ws_created_idx
  on public.event_outbox (workspace_id, created_at desc);
alter table public.event_outbox enable row level security;
drop policy if exists event_outbox_select on public.event_outbox;
create policy event_outbox_select on public.event_outbox for select to authenticated
  using (public.has_workspace_permission(workspace_id, 'integrations:manage'));
revoke all on public.event_outbox from public, anon;
grant select, insert, update, delete on public.event_outbox to authenticated;
grant all on public.event_outbox to service_role;

-- --------------------------------------------------------------------- webhook_deliveries
create table if not exists public.webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  endpoint_id uuid not null references public.webhook_endpoints(id) on delete cascade,
  event_id uuid references public.event_outbox(id) on delete set null,
  event_type text not null,
  payload_hash text,
  status text not null default 'pending'
    check (status in ('pending','delivered','failed','dead')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  response_status int,
  error text,                                              -- sanitized, bounded
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  delivered_at timestamptz
);
create unique index if not exists webhook_deliveries_event_uidx
  on public.webhook_deliveries (endpoint_id, event_id)
  where event_id is not null;
create index if not exists webhook_deliveries_due_idx
  on public.webhook_deliveries (next_attempt_at)
  where status in ('pending','failed');
alter table public.webhook_deliveries enable row level security;
drop policy if exists webhook_deliveries_select on public.webhook_deliveries;
create policy webhook_deliveries_select on public.webhook_deliveries for select to authenticated
  using (public.has_workspace_permission(workspace_id, 'integrations:manage'));
revoke all on public.webhook_deliveries from public, anon;
grant select, insert, update, delete on public.webhook_deliveries to authenticated;
grant all on public.webhook_deliveries to service_role;

-- --------------------------------------------------------------------- incoming_events (dedupe ledger)
create table if not exists public.incoming_events (
  id uuid primary key default gen_random_uuid(),
  connector text not null,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  external_event_id text not null,
  event_type text,
  status text not null default 'received'
    check (status in ('received','processed','duplicate','failed','unsupported')),
  payload_hash text,
  error text,
  created_at timestamptz not null default now(),
  unique (connector, workspace_id, external_event_id)
);
alter table public.incoming_events enable row level security;
-- No authenticated policy: service-role only (verified connector traffic).
revoke all on public.incoming_events from public, anon;
grant select, insert, update, delete on public.incoming_events to authenticated;
grant all on public.incoming_events to service_role;

-- --------------------------------------------------------------------- email_deliveries
create table if not exists public.email_deliveries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  template text not null,
  recipient text not null,                                 -- needed for delivery; never logged in bodies
  subject text not null default '',
  body_text text,                                          -- rendered at queue time (bounded templates)
  body_html text,
  dedupe_key text not null,
  status text not null default 'queued'
    check (status in ('queued','sent','failed','dead')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  transport text,
  error text,                                              -- sanitized, bounded
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (workspace_id, dedupe_key)
);
alter table public.email_deliveries enable row level security;
drop policy if exists email_deliveries_select on public.email_deliveries;
create policy email_deliveries_select on public.email_deliveries for select to authenticated
  using (public.has_workspace_permission(workspace_id, 'integrations:manage'));
revoke all on public.email_deliveries from public, anon;
grant select, insert, update, delete on public.email_deliveries to authenticated;
grant all on public.email_deliveries to service_role;

-- --------------------------------------------------------------------- sync_runs
create table if not exists public.sync_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  connector text not null,
  connection_id uuid references public.integration_connections(id) on delete set null,
  status text not null default 'running'
    check (status in ('running','complete','failed')),
  records_seen int not null default 0,
  records_created int not null default 0,
  records_updated int not null default 0,
  records_deleted int not null default 0,
  error text,                                              -- sanitized, bounded
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
alter table public.sync_runs enable row level security;
drop policy if exists sync_runs_select on public.sync_runs;
create policy sync_runs_select on public.sync_runs for select to authenticated
  using (public.has_workspace_permission(workspace_id, 'integrations:manage'));
revoke all on public.sync_runs from public, anon;
grant select, insert, update, delete on public.sync_runs to authenticated;
grant all on public.sync_runs to service_role;

-- --------------------------------------------------------------------- omnichannel external-id uniqueness
create unique index if not exists conv_external_uidx
  on public.conversations (workspace_id, channel, ((metadata->>'external_conversation_id')))
  where metadata->>'external_conversation_id' is not null;
create unique index if not exists msg_external_uidx
  on public.messages (workspace_id, ((metadata->>'external_message_id')))
  where metadata->>'external_message_id' is not null;
