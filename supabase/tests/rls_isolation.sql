-- Tenant-isolation test script (run against a LOCAL Supabase stack only).
-- Usage:
--   supabase start
--   supabase db reset        (applies migrations in order)
--   psql "$LOCAL_SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls_isolation.sql
-- Simulates two authenticated users (A in workspace A, B in workspace B) via
-- PostgREST-style JWT claims and asserts cross-tenant reads/writes fail.
-- This script is NOT run in CI without a database; see docs/SECURITY_AUDIT.md.

\set ON_ERROR_STOP on
begin;

-- Fixture users A/B and workspaces. auth.users rows are inserted directly;
-- profiles are created by the handle_new_user trigger.
insert into auth.users (id, email, aud, role, encrypted_password, created_at, updated_at, email_confirmed_at)
values
  ('11111111-1111-1111-1111-111111111111', 'a@example.test', 'authenticated', 'authenticated', '', now(), now(), now()),
  ('22222222-2222-2222-2222-222222222222', 'b@example.test', 'authenticated', 'authenticated', '', now(), now(), now())
on conflict (id) do nothing;

-- Act as A and create workspace via RPC
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
set local role authenticated;
select public.create_workspace('Workspace A') as ws_a \gset
select public.create_workspace('Workspace B') as ws_b \gset
reset role;

-- As A: insert a knowledge source in A
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
set local role authenticated;
insert into public.knowledge_sources (workspace_id, title, content, status)
values (:'ws_a', 'A secret doc', 'refund policy for A', 'ready')
returning id as src_a \gset
reset role;

-- As B: must NOT see A's knowledge source
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
set local role authenticated;
do $$
begin
  if exists (select 1 from public.knowledge_sources where id = :'src_a') then
    raise exception 'FAIL: B can read A knowledge via RLS';
  end if;
  raise notice 'PASS: cross-tenant knowledge read blocked';
end $$;

-- As B: must NOT insert into A's workspace
do $$
begin
  begin
    insert into public.knowledge_sources (workspace_id, title, content) values (:'ws_a', 'injected', 'x');
    raise exception 'FAIL: B inserted into A workspace';
  exception when insufficient_privilege then
    raise notice 'PASS: cross-tenant insert blocked';
  end;
end $$;

-- As B (viewer role downgrade check is covered by API tests): retrieval RPC
-- for A's workspace must return nothing for B even with A's embedding slot.
do $$
declare n int;
begin
  select count(*) into n from public.match_knowledge_chunks(:'ws_a', null, 'refund', 5);
  if n > 0 then raise exception 'FAIL: retrieval RPC leaked chunks across tenants'; end if;
  raise notice 'PASS: retrieval RPC is workspace-scoped';
end $$;
reset role;

rollback; -- fixtures are disposable
