-- 0012_hosted_permissions_reconciliation.sql
-- FINAL HOTFIX: database permission reproducibility (hosted installs).
--
-- AUDIT (intended posture from 0006 as refined by 0007-0011):
--
--   authenticated (RLS still gates every row):
--     SELECT/INSERT/UPDATE/DELETE on:
--       workspace_invites, agents, bot_settings, integrations, api_keys,
--       webhook_endpoints, widget_configurations, processed_webhook_events,
--       knowledge_sources, conversations, tickets,
--       integration_connections, event_outbox, webhook_deliveries,
--       incoming_events, email_deliveries, sync_runs
--     profiles:          SELECT/INSERT + UPDATE(display_name, avatar_url,
--                        preferences) only (0007 column restriction)
--     workspace_members: SELECT/INSERT/DELETE + UPDATE(role) only (0007)
--     workspaces:        SELECT/INSERT/DELETE + UPDATE(name, slug,
--                        deleted_at, updated_at) only (0007)
--     messages:          SELECT/INSERT only (immutable; 0007/0008)
--     SELECT-only:       subscriptions, invoices, usage_events, audit_logs,
--                        knowledge_chunks, knowledge_jobs (0007/0009 —
--                        writes are service-role/RPC only)
--     EXECUTE:           current_workspace_role(uuid), is_workspace_member(uuid),
--                        has_workspace_permission(uuid, text), create_workspace(text),
--                        accept_workspace_invite(text),
--                        transfer_workspace_ownership(uuid, uuid), leave_workspace(uuid),
--                        match_knowledge_chunks(uuid, vector, text, int, text, uuid)
--                        (0011's six-parameter match from 0009; the original
--                        0006 four-parameter signature was dropped in 0009
--                        and is deliberately NOT referenced here)
--   service_role (server-side only, bypasses RLS):
--     ALL on every table above incl. rate_limit_windows; EXECUTE on all
--     client RPCs plus consume_rate_limit(text,int,int),
--     claim_knowledge_job(int), reserve_ai_message(uuid,timestamptz,int,jsonb).
--   anon / PUBLIC: no table or function privileges anywhere (the widget
--     talks to server APIs, never directly to tables).
--   rate_limit_windows: service_role only (0005/0006).
--   Trigger functions (touch_updated_at, guard_last_owner, handle_new_user,
--     sync_profile_email): EXECUTE revoked from PUBLIC/anon/authenticated
--     (triggers fire regardless of caller EXECUTE).
--   Sensitive integration credentials: integration_connections keeps its
--     0010 posture exactly (authenticated CRUD under RLS, service_role ALL,
--     credentials encrypted at rest and decrypted server-side only);
--     nothing is widened to ALL/TRUNCATE for authenticated, and anon/PUBLIC
--     stay revoked.
--
-- WHY NEEDED: hosted installs applied through SQL editors/psql without
-- platform creation-time default privileges (or with partial statement
-- failures) ended up missing parts of this matrix and required manual
-- dashboard repairs. This migration re-asserts the FULL intended matrix
-- idempotently, with current signatures only, so fresh installs (with or
-- without automatic table grants) and existing hosted installs converge
-- to the same least-privilege state. RLS policies are NOT altered.
-- Future-object default privileges from 0006 are re-asserted too.

do $$
declare
  crud_tables text[] := array[
    'workspace_invites','agents','bot_settings','integrations','api_keys',
    'webhook_endpoints','widget_configurations','processed_webhook_events',
    'knowledge_sources','conversations','tickets',
    'integration_connections','event_outbox','webhook_deliveries',
    'incoming_events','email_deliveries','sync_runs'
  ];
  select_only_tables text[] := array[
    'subscriptions','invoices','usage_events','audit_logs',
    'knowledge_chunks','knowledge_jobs'
  ];
  all_tables text[];
  t text;
  has_auth boolean := exists (select 1 from pg_roles where rolname = 'authenticated');
  has_anon boolean := exists (select 1 from pg_roles where rolname = 'anon');
  has_svc  boolean := exists (select 1 from pg_roles where rolname = 'service_role');
begin
  raise notice '0012 reconciliation: authenticated=%, anon=%, service_role=%', has_auth, has_anon, has_svc;
  all_tables := crud_tables || select_only_tables || array[
    'profiles','workspace_members','workspaces','messages','rate_limit_windows'];

  -- Schema usage
  if has_auth then execute 'grant usage on schema public to authenticated'; end if;
  if has_svc  then execute 'grant usage on schema public to service_role'; end if;

  -- Baseline: PUBLIC and anon hold nothing on any application table.
  foreach t in array all_tables loop
    execute format('revoke all on public.%I from public', t);
    if has_anon then execute format('revoke all on public.%I from anon', t); end if;
  end loop;

  -- Authenticated: full CRUD on application tables (RLS gates rows).
  if has_auth then
    foreach t in array crud_tables loop
      execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    end loop;
  end if;

  -- Authenticated: SELECT-only tables (writes are service-role/RPC only).
  if has_auth then
    foreach t in array select_only_tables loop
      execute format('revoke insert, update, delete on public.%I from authenticated', t);
      execute format('grant select on public.%I to authenticated', t);
    end loop;
  end if;

  -- Column-restricted tables (0007): table-level UPDATE/DELETE revoked
  -- first, then the exact column grants re-asserted.
  if has_auth then
    execute 'revoke update, delete on public.profiles from authenticated';
    execute 'grant select, insert on public.profiles to authenticated';
    execute 'grant update (display_name, avatar_url, preferences) on public.profiles to authenticated';

    execute 'revoke update on public.workspace_members from authenticated';
    execute 'grant select, insert, delete on public.workspace_members to authenticated';
    execute 'grant update (role) on public.workspace_members to authenticated';

    execute 'revoke update on public.workspaces from authenticated';
    execute 'grant select, insert, delete on public.workspaces to authenticated';
    execute 'grant update (name, slug, deleted_at, updated_at) on public.workspaces to authenticated';

    execute 'revoke update, delete on public.messages from authenticated';
    execute 'grant select, insert on public.messages to authenticated';
  end if;

  -- Server-only table.
  if has_auth then execute 'revoke all on public.rate_limit_windows from authenticated'; end if;

  -- Service role: full access everywhere (server-side only).
  if has_svc then
    foreach t in array all_tables loop
      execute format('grant all on public.%I to service_role', t);
    end loop;
    execute 'grant all on all sequences in schema public to service_role';
  end if;
  if has_auth then
    execute 'grant usage, select, update on all sequences in schema public to authenticated';
  end if;

  -- Client-callable RPCs: authenticated EXECUTE (current signatures only).
  execute 'revoke all on function public.current_workspace_role(uuid) from public';
  execute 'revoke all on function public.is_workspace_member(uuid) from public';
  execute 'revoke all on function public.has_workspace_permission(uuid, text) from public';
  execute 'revoke all on function public.create_workspace(text) from public';
  execute 'revoke all on function public.accept_workspace_invite(text) from public';
  execute 'revoke all on function public.transfer_workspace_ownership(uuid, uuid) from public';
  execute 'revoke all on function public.leave_workspace(uuid) from public';
  execute 'revoke all on function public.match_knowledge_chunks(uuid, vector, text, int, text, uuid) from public';
  if has_anon then
    execute 'revoke all on function public.current_workspace_role(uuid) from anon';
    execute 'revoke all on function public.is_workspace_member(uuid) from anon';
    execute 'revoke all on function public.has_workspace_permission(uuid, text) from anon';
    execute 'revoke all on function public.create_workspace(text) from anon';
    execute 'revoke all on function public.accept_workspace_invite(text) from anon';
    execute 'revoke all on function public.transfer_workspace_ownership(uuid, uuid) from anon';
    execute 'revoke all on function public.leave_workspace(uuid) from anon';
    execute 'revoke all on function public.match_knowledge_chunks(uuid, vector, text, int, text, uuid) from anon';
  end if;
  if has_auth then
    execute 'grant execute on function public.current_workspace_role(uuid) to authenticated';
    execute 'grant execute on function public.is_workspace_member(uuid) to authenticated';
    execute 'grant execute on function public.has_workspace_permission(uuid, text) to authenticated';
    execute 'grant execute on function public.create_workspace(text) to authenticated';
    execute 'grant execute on function public.accept_workspace_invite(text) to authenticated';
    execute 'grant execute on function public.transfer_workspace_ownership(uuid, uuid) to authenticated';
    execute 'grant execute on function public.leave_workspace(uuid) to authenticated';
    execute 'grant execute on function public.match_knowledge_chunks(uuid, vector, text, int, text, uuid) to authenticated';
  end if;

  -- Server-side RPCs: service_role EXECUTE only (never authenticated).
  execute 'revoke all on function public.consume_rate_limit(text, int, int) from public';
  execute 'revoke all on function public.claim_knowledge_job(int) from public';
  execute 'revoke all on function public.reserve_ai_message(uuid, timestamptz, int, jsonb) from public';
  if has_anon then
    execute 'revoke all on function public.consume_rate_limit(text, int, int) from anon';
    execute 'revoke all on function public.claim_knowledge_job(int) from anon';
    execute 'revoke all on function public.reserve_ai_message(uuid, timestamptz, int, jsonb) from anon';
  end if;
  if has_auth then
    execute 'revoke all on function public.consume_rate_limit(text, int, int) from authenticated';
    execute 'revoke all on function public.claim_knowledge_job(int) from authenticated';
    execute 'revoke all on function public.reserve_ai_message(uuid, timestamptz, int, jsonb) from authenticated';
  end if;
  if has_svc then
    execute 'grant execute on function public.consume_rate_limit(text, int, int) to service_role';
    execute 'grant execute on function public.claim_knowledge_job(int) to service_role';
    execute 'grant execute on function public.reserve_ai_message(uuid, timestamptz, int, jsonb) to service_role';
    execute 'grant execute on function public.match_knowledge_chunks(uuid, vector, text, int, text, uuid) to service_role';
  end if;

  -- Trigger functions: no direct EXECUTE for anyone (triggers still fire).
  execute 'revoke all on function public.touch_updated_at() from public';
  execute 'revoke all on function public.guard_last_owner() from public';
  execute 'revoke all on function public.handle_new_user() from public';
  execute 'revoke all on function public.sync_profile_email() from public';
  if has_anon then
    execute 'revoke all on function public.touch_updated_at() from anon';
    execute 'revoke all on function public.guard_last_owner() from anon';
    execute 'revoke all on function public.handle_new_user() from anon';
    execute 'revoke all on function public.sync_profile_email() from anon';
  end if;
  if has_auth then
    execute 'revoke all on function public.touch_updated_at() from authenticated';
    execute 'revoke all on function public.guard_last_owner() from authenticated';
    execute 'revoke all on function public.handle_new_user() from authenticated';
    execute 'revoke all on function public.sync_profile_email() from authenticated';
  end if;

  -- Default privileges for FUTURE objects (re-asserts 0006): same posture.
  execute 'alter default privileges in schema public revoke all on tables from public';
  execute 'alter default privileges in schema public revoke all on sequences from public';
  execute 'alter default privileges in schema public revoke all on functions from public';
  if has_auth then
    execute 'alter default privileges in schema public grant select, insert, update, delete on tables to authenticated';
    execute 'alter default privileges in schema public grant usage, select, update on sequences to authenticated';
  end if;
  if has_svc then
    execute 'alter default privileges in schema public grant all on tables to service_role';
    execute 'alter default privileges in schema public grant all on sequences to service_role';
    execute 'alter default privileges in schema public grant all on functions to service_role';
  end if;
end $$;
