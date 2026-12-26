-- 0007_phase02_hardening.sql
-- TASK 02.1/02.2/02.5/02.6/02.9 schema hardening (additive, non-destructive).
--
-- What this migration does (each item traces to a Phase 02 audit finding):
--  1. profiles gains avatar_url (https-only) + preferences (object jsonb),
--     and an auth.users email-change sync trigger keeps profiles.email fresh.
--  2. workspace_invites gains cancelled_at + a partial unique index that
--     makes duplicate *pending* invites for (workspace, email) impossible.
--  3. workspace_members gains updated_at (+ touch trigger).
--  4. Tenant columns that were accidentally nullable on fresh installs
--     (agents/bot_settings/subscriptions/invoices/knowledge_sources/
--     conversations/messages .workspace_id) become NOT NULL — guarded: if a
--     legacy database still has NULLs the column stays nullable and a NOTICE
--     tells the operator to backfill, then re-run this file (idempotent).
--  5. usage_events.conversation_id gains a real FK (ON DELETE SET NULL) so
--     the usage ledger survives conversation deletion without orphans.
--  6. Query-justified indexes (assigned_to filters, knowledge status list,
--     usage FK lookups, reindex NULL-embedding scan).
--  7. RPC v2: create_workspace/accept_workspace_invite repair a missing
--     profile row instead of failing on the FK; accept rejects cancelled
--     and owner-role invites. NEW: transfer_workspace_ownership (atomic,
--     promote-then-demote so the last-owner guard never blocks it) and
--     leave_workspace (self-service exit; guard trigger still protects the
--     last owner). guard_last_owner serializes per workspace with an
--     advisory lock so concurrent demotions cannot strand a workspace.
--  8. Column-level least privilege: authenticated may update only
--     profiles(display_name, avatar_url, preferences),
--     workspace_members(role), workspaces(name, slug, deleted_at, updated_at);
--     select-only tables (subscriptions/invoices/usage/audit/chunks) lose
--     write grants entirely (writes are service-role/RPC only, as RLS assumes).
-- RLS policies are not weakened; members_update gains an explicit WITH CHECK.

-- --------------------------------------------------------------------- profiles
alter table public.profiles add column if not exists avatar_url text
  check (avatar_url is null or (char_length(avatar_url) <= 2048 and avatar_url like 'https://%'));
alter table public.profiles add column if not exists preferences jsonb not null default '{}'::jsonb
  check (jsonb_typeof(preferences) = 'object');

create or replace function public.sync_profile_email()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update public.profiles set email = new.email, updated_at = now()
  where id = new.id and email is distinct from new.email;
  return new;
end;
$$;
drop trigger if exists trg_sync_profile_email on auth.users;
create trigger trg_sync_profile_email
  after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function public.sync_profile_email();
revoke all on function public.sync_profile_email() from public, anon, authenticated;

-- --------------------------------------------------------------------- invites
alter table public.workspace_invites add column if not exists cancelled_at timestamptz;
create unique index if not exists invites_pending_uniq
  on public.workspace_invites(workspace_id, lower(email))
  where accepted_at is null and cancelled_at is null;

-- ------------------------------------------- legacy tables missing timestamps
-- 0001/0002 CREATE TABLE defines created_at/updated_at, but the legacy
-- ALTER .. ADD COLUMN lists omitted them, so legacy-upgraded tables lack
-- updated_at while 0004's touch triggers assign to it (any UPDATE on a
-- legacy agents/conversations row fails). Add both columns where missing.
alter table public.agents add column if not exists created_at timestamptz not null default now();
alter table public.agents add column if not exists updated_at timestamptz not null default now();
alter table public.bot_settings add column if not exists created_at timestamptz not null default now();
alter table public.bot_settings add column if not exists updated_at timestamptz not null default now();
alter table public.subscriptions add column if not exists created_at timestamptz not null default now();
alter table public.subscriptions add column if not exists updated_at timestamptz not null default now();
alter table public.invoices add column if not exists created_at timestamptz not null default now();
alter table public.invoices add column if not exists updated_at timestamptz not null default now();
alter table public.knowledge_sources add column if not exists created_at timestamptz not null default now();
alter table public.knowledge_sources add column if not exists updated_at timestamptz not null default now();
alter table public.conversations add column if not exists created_at timestamptz not null default now();
alter table public.conversations add column if not exists updated_at timestamptz not null default now();

-- --------------------------------------------------------------------- members
alter table public.workspace_members add column if not exists updated_at timestamptz not null default now();
drop trigger if exists trg_touch_workspace_members on public.workspace_members;
create trigger trg_touch_workspace_members
  before update on public.workspace_members
  for each row execute function public.touch_updated_at();

-- ------------------------------------------------- guarded NOT NULL (tenancy)
do $$
declare
  t text;
  has_nulls boolean;
begin
  foreach t in array array['agents','bot_settings','subscriptions','invoices','knowledge_sources','conversations','messages'] loop
    execute format('select exists(select 1 from public.%I where workspace_id is null)', t) into has_nulls;
    if has_nulls then
      raise notice '0007: public.% still has NULL workspace_id rows; backfill them (see docs/DATABASE_SCHEMA.md legacy procedure) and re-run 0007 to enforce NOT NULL', t;
    else
      execute format('alter table public.%I alter column workspace_id set not null', t);
    end if;
  end loop;
end $$;

-- ------------------------------------------------------------- usage_events FK
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'usage_events_conversation_fk' and conrelid = 'public.usage_events'::regclass
  ) then
    execute 'alter table public.usage_events add constraint usage_events_conversation_fk
             foreign key (conversation_id) references public.conversations(id) on delete set null not valid';
  end if;
  -- Validate when possible (legacy-orphan-free DBs). If orphans exist the
  -- constraint stays NOT VALID (FK still enforced for new writes) and the
  -- operator cleans up + validates manually; recorded as a NOTICE, not a failure.
  begin
    execute 'alter table public.usage_events validate constraint usage_events_conversation_fk';
  exception when others then
    raise notice '0007: usage_events_conversation_fk left NOT VALID (%); clean orphan conversation_id rows and VALIDATE CONSTRAINT', sqlerrm;
  end;
end $$;

-- --------------------------------------------------------------------- indexes
create index if not exists conv_ws_assignee_idx on public.conversations(workspace_id, assigned_to);
create index if not exists tickets_ws_assignee_idx on public.tickets(workspace_id, assigned_to);
create index if not exists ks_ws_status_created_idx on public.knowledge_sources(workspace_id, status, created_at desc);
create index if not exists usage_conv_idx on public.usage_events(conversation_id);
create index if not exists kc_reindex_idx on public.knowledge_chunks(workspace_id, created_at) where embedding is null;

-- ------------------------------------------- last-owner guard: serialize races
create or replace function public.guard_last_owner()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_owners int;
begin
  -- Serialize owner-count checks per workspace: without this, two concurrent
  -- demotions could both observe count=2 and strand the workspace ownerless.
  perform pg_advisory_xact_lock(hashtextextended(coalesce(old.workspace_id, new.workspace_id)::text, 0));
  select count(*) into v_owners from public.workspace_members
  where workspace_id = coalesce(old.workspace_id, new.workspace_id) and role = 'owner';
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner') and v_owners <= 1 then
    raise exception 'cannot remove or demote the last owner of a workspace';
  end if;
  return coalesce(new, old);
end;
$$;

-- --------------------------------------------- create_workspace: repair profile
create or replace function public.create_workspace(p_name text)
returns public.workspaces language plpgsql security definer set search_path = public, extensions, pg_catalog
as $$
declare
  v_ws public.workspaces;
  v_slug text;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  if char_length(trim(p_name)) < 1 or char_length(p_name) > 120 then
    raise exception 'workspace name must be 1..120 characters'; end if;
  -- Repair legacy accounts created before the profile trigger existed:
  -- owner_id references profiles(id), so a missing profile would fail here.
  insert into public.profiles (id, email, display_name)
  select u.id, u.email, coalesce(u.raw_user_meta_data ->> 'display_name', '')
  from auth.users u where u.id = auth.uid()
  on conflict (id) do nothing;
  v_slug := lower(regexp_replace(trim(p_name), '[^a-zA-Z0-9]+', '-', 'g')) || '-' || substr(gen_random_uuid()::text, 1, 8);
  insert into public.workspaces (name, slug, owner_id)
  values (trim(p_name), v_slug, auth.uid()) returning * into v_ws;
  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_ws.id, auth.uid(), 'owner');
  insert into public.subscriptions (workspace_id, provider, plan_name, status, monthly_fee, included_messages, current_period_start)
  values (v_ws.id, 'stripe', 'trial', 'trialing', 0, 100, now())
  on conflict (workspace_id) do nothing;
  insert into public.bot_settings (workspace_id, bot_name)
  values (v_ws.id, 'Resolve AI')
  on conflict (workspace_id) do nothing;
  insert into public.widget_configurations (workspace_id, public_key, bot_name, welcome_message)
  values (v_ws.id, 'rw_pub_' || encode(gen_random_bytes(24), 'hex'), 'Support', 'Hi! How can I help you today?')
  on conflict (workspace_id) do nothing;
  insert into public.audit_logs (workspace_id, actor_id, action, target_type, target_id)
  values (v_ws.id, auth.uid(), 'workspace.created', 'workspace', v_ws.id::text);
  return v_ws;
end;
$$;

-- --------------------------------------------- accept invite: cancelled/owner
create or replace function public.accept_workspace_invite(p_token_hash text)
returns public.workspaces language plpgsql security definer set search_path = public, extensions, pg_catalog
as $$
declare
  v_invite public.workspace_invites;
  v_ws public.workspaces;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  select * into v_invite from public.workspace_invites
  where token_hash = p_token_hash and accepted_at is null and cancelled_at is null and expires_at > now()
  limit 1;
  if not found then raise exception 'invalid or expired invite'; end if;
  if v_invite.role = 'owner' then raise exception 'owner invites are not permitted; ownership transfers require the owner'; end if;
  -- Repair a missing profile row (pre-trigger legacy accounts) so the
  -- email-match check below uses the authoritative auth email.
  insert into public.profiles (id, email, display_name)
  select u.id, u.email, coalesce(u.raw_user_meta_data ->> 'display_name', '')
  from auth.users u where u.id = auth.uid()
  on conflict (id) do nothing;
  if exists (select 1 from public.profiles p where p.id = auth.uid()
             and p.email is not null and lower(p.email) <> lower(v_invite.email)) then
    raise exception 'invite was issued for a different email address';
  end if;
  insert into public.workspace_members (workspace_id, user_id, role, invited_by)
  values (v_invite.workspace_id, auth.uid(), v_invite.role, v_invite.created_by)
  on conflict (workspace_id, user_id) do nothing;
  update public.workspace_invites set accepted_at = now() where id = v_invite.id;
  select * into v_ws from public.workspaces where id = v_invite.workspace_id;
  return v_ws;
end;
$$;

-- --------------------------------------------------- ownership transfer (atomic)
create or replace function public.transfer_workspace_ownership(p_workspace_id uuid, p_new_owner_id uuid)
returns public.workspaces language plpgsql security definer set search_path = public, extensions, pg_catalog
as $$
declare
  v_caller_role text;
  v_target_role text;
  v_ws public.workspaces;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  if p_new_owner_id is null or p_new_owner_id = auth.uid() then
    raise exception 'new owner must be a different member'; end if;
  select role into v_caller_role from public.workspace_members
  where workspace_id = p_workspace_id and user_id = auth.uid();
  if v_caller_role is null then raise exception 'not a member of this workspace'; end if;
  if v_caller_role <> 'owner' then raise exception 'only the current owner can transfer ownership'; end if;
  select role into v_target_role from public.workspace_members
  where workspace_id = p_workspace_id and user_id = p_new_owner_id;
  if v_target_role is null then raise exception 'new owner must already be a workspace member'; end if;
  -- Promote first (two owners), then demote: the last-owner guard can never
  -- block a legitimate transfer, and any failure rolls the whole thing back.
  update public.workspace_members set role = 'owner'
  where workspace_id = p_workspace_id and user_id = p_new_owner_id;
  update public.workspace_members set role = 'admin'
  where workspace_id = p_workspace_id and user_id = auth.uid();
  update public.workspaces set owner_id = p_new_owner_id, updated_at = now()
  where id = p_workspace_id returning * into v_ws;
  insert into public.audit_logs (workspace_id, actor_id, action, target_type, target_id, metadata)
  values (p_workspace_id, auth.uid(), 'workspace.ownership_transferred', 'workspace', p_workspace_id::text,
          jsonb_build_object('from', auth.uid(), 'to', p_new_owner_id));
  return v_ws;
end;
$$;
revoke all on function public.transfer_workspace_ownership(uuid, uuid) from public, anon;
grant execute on function public.transfer_workspace_ownership(uuid, uuid) to authenticated;

-- ------------------------------------------------------------ leave workspace
create or replace function public.leave_workspace(p_workspace_id uuid)
returns void language plpgsql security definer set search_path = public, extensions, pg_catalog
as $$
declare v_deleted int;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  -- The last-owner guard trigger raises if this would strand the workspace.
  delete from public.workspace_members
  where workspace_id = p_workspace_id and user_id = auth.uid();
  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then raise exception 'not a member of this workspace'; end if;
  insert into public.audit_logs (workspace_id, actor_id, action, target_type, target_id)
  values (p_workspace_id, auth.uid(), 'member.left', 'workspace', p_workspace_id::text);
end;
$$;
revoke all on function public.leave_workspace(uuid) from public, anon;
grant execute on function public.leave_workspace(uuid) to authenticated;

-- ------------------------------------------------------- policy WITH CHECK fix
drop policy if exists members_update on public.workspace_members;
create policy members_update on public.workspace_members for update to authenticated
  using (public.has_workspace_permission(workspace_id, 'members:manage'))
  with check (public.has_workspace_permission(workspace_id, 'members:manage'));
drop policy if exists workspaces_update on public.workspaces;
create policy workspaces_update on public.workspaces for update to authenticated
  using (public.has_workspace_permission(id, 'workspace:update'))
  with check (public.has_workspace_permission(id, 'workspace:update'));

-- ------------------------------------------------ column-level least privilege
-- profiles: identity columns immutable for clients; preferences/avatar/name editable.
revoke update on public.profiles from authenticated;
grant update (display_name, avatar_url, preferences) on public.profiles to authenticated;
revoke delete on public.profiles from authenticated;

-- workspace_members: role is the only client-writable column.
revoke update on public.workspace_members from authenticated;
grant update (role) on public.workspace_members to authenticated;

-- workspaces: owner_id/id/created_at change only via SECURITY DEFINER RPCs.
revoke update on public.workspaces from authenticated;
grant update (name, slug, deleted_at, updated_at) on public.workspaces to authenticated;

-- Select-only tables (RLS has no write policies): drop write grants entirely.
revoke insert, update, delete on public.subscriptions from authenticated;
revoke insert, update, delete on public.invoices from authenticated;
revoke insert, update, delete on public.usage_events from authenticated;
revoke insert, update, delete on public.audit_logs from authenticated;
revoke insert, update, delete on public.knowledge_chunks from authenticated;
-- messages are immutable once written (agent INSERT + service writes only).
revoke update, delete on public.messages from authenticated;
