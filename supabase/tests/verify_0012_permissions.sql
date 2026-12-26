-- verify_0012_permissions.sql
-- Read-only post-apply verification for migration 0012
-- (0012_hosted_permissions_reconciliation.sql).
--
-- Run AFTER applying 0012, connected as the database owner / postgres role
-- (Supabase SQL Editor, or:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/verify_0012_permissions.sql
-- ).
-- This script modifies NOTHING. It checks the intended least-privilege
-- matrix (0006 as refined by 0007-0011): if any check fails it raises an
-- exception listing every failure; otherwise it notices PASS and returns
-- a one-row result set.

do $$
declare
  failures text[] := '{}';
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
  crud_privs text[] := array['SELECT','INSERT','UPDATE','DELETE'];
  anon_privs text[] := array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE'];
  all_tables text[];
  auth_execute_true text[] := array[
    'public.current_workspace_role(uuid)',
    'public.is_workspace_member(uuid)',
    'public.has_workspace_permission(uuid, text)',
    'public.create_workspace(text)',
    'public.accept_workspace_invite(text)',
    'public.transfer_workspace_ownership(uuid, uuid)',
    'public.leave_workspace(uuid)',
    'public.match_knowledge_chunks(uuid, vector, text, int, text, uuid)'
  ];
  auth_execute_false text[] := array[
    'public.consume_rate_limit(text, int, int)',
    'public.claim_knowledge_job(int)',
    'public.reserve_ai_message(uuid, timestamptz, int, jsonb)',
    'public.touch_updated_at()',
    'public.guard_last_owner()',
    'public.handle_new_user()',
    'public.sync_profile_email()'
  ];
  svc_execute_true text[] := array[
    'public.consume_rate_limit(text, int, int)',
    'public.claim_knowledge_job(int)',
    'public.reserve_ai_message(uuid, timestamptz, int, jsonb)',
    'public.match_knowledge_chunks(uuid, vector, text, int, text, uuid)'
  ];
  t text;
  priv text;
  sig text;
begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated')
     or not exists (select 1 from pg_roles where rolname = 'anon')
     or not exists (select 1 from pg_roles where rolname = 'service_role') then
    raise exception '0012 verification FAILED: expected Supabase roles authenticated/anon/service_role are missing';
  end if;

  all_tables := crud_tables || select_only_tables || array[
    'profiles','workspace_members','workspaces','messages','rate_limit_windows'];

  -- authenticated: full CRUD on application tables (RLS gates rows)
  foreach t in array crud_tables loop
    foreach priv in array crud_privs loop
      if not has_table_privilege('authenticated', 'public.' || t, priv) then
        failures := failures || format('authenticated missing %s on %s', priv, t);
      end if;
    end loop;
  end loop;

  -- authenticated: SELECT-only tables (writes are service-role/RPC only)
  foreach t in array select_only_tables loop
    if not has_table_privilege('authenticated', 'public.' || t, 'SELECT') then
      failures := failures || format('authenticated missing SELECT on %s', t);
    end if;
    foreach priv in array array['INSERT','UPDATE','DELETE'] loop
      if has_table_privilege('authenticated', 'public.' || t, priv) then
        failures := failures || format('authenticated must not have %s on %s', priv, t);
      end if;
    end loop;
  end loop;

  -- 0007 column restrictions
  if has_table_privilege('authenticated', 'public.profiles', 'UPDATE') then
    failures := failures || 'profiles table-level UPDATE must be revoked (column-only)';
  end if;
  if has_table_privilege('authenticated', 'public.profiles', 'DELETE') then
    failures := failures || 'profiles DELETE must be revoked';
  end if;
  if not has_column_privilege('authenticated', 'public.profiles', 'display_name', 'UPDATE') then
    failures := failures || 'profiles UPDATE(display_name) missing';
  end if;
  if has_column_privilege('authenticated', 'public.profiles', 'email', 'UPDATE') then
    failures := failures || 'profiles UPDATE(email) must be denied';
  end if;
  if has_table_privilege('authenticated', 'public.workspace_members', 'UPDATE') then
    failures := failures || 'workspace_members table-level UPDATE must be revoked (column-only)';
  end if;
  if not has_column_privilege('authenticated', 'public.workspace_members', 'role', 'UPDATE') then
    failures := failures || 'workspace_members UPDATE(role) missing';
  end if;
  if has_column_privilege('authenticated', 'public.workspace_members', 'workspace_id', 'UPDATE') then
    failures := failures || 'workspace_members UPDATE(workspace_id) must be denied';
  end if;
  if has_table_privilege('authenticated', 'public.workspaces', 'UPDATE') then
    failures := failures || 'workspaces table-level UPDATE must be revoked (column-only)';
  end if;
  if not has_column_privilege('authenticated', 'public.workspaces', 'name', 'UPDATE') then
    failures := failures || 'workspaces UPDATE(name) missing';
  end if;
  if has_column_privilege('authenticated', 'public.workspaces', 'created_at', 'UPDATE') then
    failures := failures || 'workspaces UPDATE(created_at) must be denied';
  end if;

  -- messages: immutable for clients (SELECT/INSERT only)
  if not has_table_privilege('authenticated', 'public.messages', 'INSERT') then
    failures := failures || 'authenticated missing INSERT on messages';
  end if;
  if has_table_privilege('authenticated', 'public.messages', 'UPDATE')
     or has_table_privilege('authenticated', 'public.messages', 'DELETE') then
    failures := failures || 'messages UPDATE/DELETE must be revoked for authenticated';
  end if;

  -- rate_limit_windows: server-only table
  foreach priv in array crud_privs loop
    if has_table_privilege('authenticated', 'public.rate_limit_windows', priv) then
      failures := failures || format('authenticated must not have %s on rate_limit_windows', priv);
    end if;
  end loop;

  -- service_role: full access everywhere (server-side only)
  foreach t in array all_tables loop
    foreach priv in array crud_privs loop
      if not has_table_privilege('service_role', 'public.' || t, priv) then
        failures := failures || format('service_role missing %s on %s', priv, t);
      end if;
    end loop;
  end loop;

  -- anon (including via PUBLIC): nothing anywhere
  foreach t in array all_tables loop
    foreach priv in array anon_privs loop
      if has_table_privilege('anon', 'public.' || t, priv) then
        failures := failures || format('anon must not have %s on %s', priv, t);
      end if;
    end loop;
  end loop;

  -- Function EXECUTE matrix (current signatures only)
  foreach sig in array auth_execute_true loop
    if not has_function_privilege('authenticated', sig, 'EXECUTE') then
      failures := failures || format('authenticated missing EXECUTE on %s', sig);
    end if;
    if has_function_privilege('anon', sig, 'EXECUTE') then
      failures := failures || format('anon must not have EXECUTE on %s', sig);
    end if;
  end loop;
  foreach sig in array auth_execute_false loop
    if has_function_privilege('authenticated', sig, 'EXECUTE') then
      failures := failures || format('authenticated must not have EXECUTE on %s', sig);
    end if;
  end loop;
  foreach sig in array svc_execute_true loop
    if not has_function_privilege('service_role', sig, 'EXECUTE') then
      failures := failures || format('service_role missing EXECUTE on %s', sig);
    end if;
  end loop;

  if cardinality(failures) > 0 then
    raise exception '0012 verification FAILED (% check(s)): %',
      cardinality(failures), array_to_string(failures, '; ');
  end if;
  raise notice 'PASS: 0012 permission matrix holds';
end $$;

select '0012 permission matrix verification passed' as result;
