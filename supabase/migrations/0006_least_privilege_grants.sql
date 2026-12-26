-- 0006_least_privilege_grants.sql
-- TASK 01.6: reproducible least-privilege grants.
--
-- Migrations 0001-0005 create the schema and enable RLS + policies, but
-- object-level privileges were left to platform defaults (Supabase grants
-- broad defaults on `public`). This migration declares the intended
-- posture explicitly so a fresh database — Supabase or vanilla PostgreSQL —
-- reaches the same security state with no manual dashboard changes:
--
--   * authenticated : SELECT/INSERT/UPDATE/DELETE on application tables
--                     (RLS policies still gate every row), EXECUTE on the
--                     client-callable RPCs and RLS helper functions.
--   * service_role  : full access (server-side only; bypasses RLS, so its
--                     key must never reach a browser — see .env.example).
--   * anon / PUBLIC : no table or function privileges. The public widget
--                     talks to server APIs, never directly to tables.
--   * rate_limit_windows + consume_rate_limit: service_role ONLY (0005).
--   * Trigger functions: EXECUTE revoked from everyone (triggers fire
--                     regardless of the caller's EXECUTE privilege).
--
-- RLS is NOT altered here. All statements are idempotent and guarded by
-- role existence so the file also applies on vanilla Postgres where the
-- Supabase roles may not have been bootstrapped yet.

do $$
declare
  app_tables text[] := array[
    'profiles','workspaces','workspace_members','workspace_invites',
    'agents','bot_settings','subscriptions','invoices','usage_events',
    'audit_logs','integrations','api_keys','webhook_endpoints',
    'widget_configurations','processed_webhook_events',
    'knowledge_sources','knowledge_chunks','conversations','messages','tickets'
  ];
  t text;
  has_auth boolean := exists (select 1 from pg_roles where rolname = 'authenticated');
  has_anon boolean := exists (select 1 from pg_roles where rolname = 'anon');
  has_svc  boolean := exists (select 1 from pg_roles where rolname = 'service_role');
begin
  raise notice '0006 grants: authenticated=%, anon=%, service_role=%', has_auth, has_anon, has_svc;

  -- Schema usage (needed to resolve objects; grants nothing by itself)
  if has_auth then execute 'grant usage on schema public to authenticated'; end if;
  if has_svc  then execute 'grant usage on schema public to service_role'; end if;

  -- Application tables
  foreach t in array app_tables loop
    execute format('revoke all on public.%I from public', t);
    if has_anon then execute format('revoke all on public.%I from anon', t); end if;
    if has_auth then execute format('grant select, insert, update, delete on public.%I to authenticated', t); end if;
    if has_svc  then execute format('grant all on public.%I to service_role', t); end if;
  end loop;

  -- rate_limit_windows: service_role only (created by 0005)
  execute 'revoke all on public.rate_limit_windows from public';
  if has_anon then execute 'revoke all on public.rate_limit_windows from anon'; end if;
  if has_auth then execute 'revoke all on public.rate_limit_windows from authenticated'; end if;
  if has_svc  then execute 'grant all on public.rate_limit_windows to service_role'; end if;

  -- Client-callable RPCs + RLS helpers: authenticated only.
  -- (PostgreSQL grants EXECUTE to PUBLIC by default at CREATE FUNCTION;
  --  0003/0004 granted to authenticated without revoking PUBLIC.)
  execute 'revoke all on function public.current_workspace_role(uuid) from public';
  execute 'revoke all on function public.is_workspace_member(uuid) from public';
  execute 'revoke all on function public.has_workspace_permission(uuid, text) from public';
  execute 'revoke all on function public.create_workspace(text) from public';
  execute 'revoke all on function public.accept_workspace_invite(text) from public';
  execute 'revoke all on function public.match_knowledge_chunks(uuid, vector, text, int) from public';
  if has_anon then
    execute 'revoke all on function public.current_workspace_role(uuid) from anon';
    execute 'revoke all on function public.is_workspace_member(uuid) from anon';
    execute 'revoke all on function public.has_workspace_permission(uuid, text) from anon';
    execute 'revoke all on function public.create_workspace(text) from anon';
    execute 'revoke all on function public.accept_workspace_invite(text) from anon';
    execute 'revoke all on function public.match_knowledge_chunks(uuid, vector, text, int) from anon';
  end if;
  if has_auth then
    execute 'grant execute on function public.current_workspace_role(uuid) to authenticated';
    execute 'grant execute on function public.is_workspace_member(uuid) to authenticated';
    execute 'grant execute on function public.has_workspace_permission(uuid, text) to authenticated';
    execute 'grant execute on function public.create_workspace(text) to authenticated';
    execute 'grant execute on function public.accept_workspace_invite(text) to authenticated';
    execute 'grant execute on function public.match_knowledge_chunks(uuid, vector, text, int) to authenticated';
  end if;

  -- Rate-limit RPC: service_role only (re-asserts 0005)
  execute 'revoke all on function public.consume_rate_limit(text, int, int) from public';
  if has_anon then execute 'revoke all on function public.consume_rate_limit(text, int, int) from anon'; end if;
  if has_auth then execute 'revoke all on function public.consume_rate_limit(text, int, int) from authenticated'; end if;
  if has_svc  then execute 'grant execute on function public.consume_rate_limit(text, int, int) to service_role'; end if;

  -- Trigger functions: no direct EXECUTE for anyone (triggers still fire)
  execute 'revoke all on function public.touch_updated_at() from public';
  execute 'revoke all on function public.guard_last_owner() from public';
  execute 'revoke all on function public.handle_new_user() from public';
  if has_anon then
    execute 'revoke all on function public.touch_updated_at() from anon';
    execute 'revoke all on function public.guard_last_owner() from anon';
    execute 'revoke all on function public.handle_new_user() from anon';
  end if;
  if has_auth then
    execute 'revoke all on function public.touch_updated_at() from authenticated';
    execute 'revoke all on function public.guard_last_owner() from authenticated';
    execute 'revoke all on function public.handle_new_user() from authenticated';
  end if;

  -- Default privileges for FUTURE objects created in public by the
  -- migration role: same posture, no PUBLIC access by default.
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
