-- ResolveAI 0004: SECURITY DEFINER RPCs, hybrid retrieval, guard triggers.

-- ------------------------------------------------------- profile auto-create
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'display_name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users for each row execute function public.handle_new_user();

-- ---------------------------------------------------------- create workspace
create or replace function public.create_workspace(p_name text)
returns public.workspaces language plpgsql security definer set search_path = public, extensions, pg_catalog
as $$
declare
  v_ws public.workspaces;
  v_slug text;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  if char_length(trim(p_name)) < 1 or char_length(p_name) > 120 then
    raise exception 'workspace name must be 1..120 characters';
  end if;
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
grant execute on function public.create_workspace(text) to authenticated;

-- ----------------------------------------------------------- accept an invite
create or replace function public.accept_workspace_invite(p_token_hash text)
returns public.workspaces language plpgsql security definer set search_path = public, extensions, pg_catalog
as $$
declare
  v_invite public.workspace_invites;
  v_ws public.workspaces;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  select * into v_invite from public.workspace_invites
  where token_hash = p_token_hash and accepted_at is null and expires_at > now()
  limit 1;
  if not found then raise exception 'invalid or expired invite'; end if;
  -- the signed-in user's email must match the invite (profile email set by trigger)
  if exists (select 1 from public.profiles p where p.id = auth.uid()
             and lower(p.email) <> lower(v_invite.email)) then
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
grant execute on function public.accept_workspace_invite(text) to authenticated;

-- ------------------------------------------- guard: never strand a workspace
create or replace function public.guard_last_owner()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_owners int;
begin
  select count(*) into v_owners from public.workspace_members
  where workspace_id = coalesce(old.workspace_id, new.workspace_id) and role = 'owner';
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner') and v_owners <= 1 then
    raise exception 'cannot remove or demote the last owner of a workspace';
  end if;
  return coalesce(new, old);
end;
$$;
drop trigger if exists trg_members_guard_update on public.workspace_members;
create trigger trg_members_guard_update
  before update of role on public.workspace_members
  for each row execute function public.guard_last_owner();
drop trigger if exists trg_members_guard_delete on public.workspace_members;
create trigger trg_members_guard_delete
  before delete on public.workspace_members
  for each row execute function public.guard_last_owner();

-- ---------------------------------------------- hybrid retrieval (pgvector+tsv)
-- score = 0.7 * cosine_similarity + 0.3 * normalized ts_rank, when an
-- embedding is supplied; otherwise ts_rank only. Workspace filter is in SQL.
create or replace function public.match_knowledge_chunks(
  p_workspace_id uuid,
  p_query_embedding vector(1536),
  p_query_text text,
  p_match_count int default 5
)
returns table (
  id uuid, workspace_id uuid, knowledge_source_id uuid, chunk_index int,
  content text, source_title text, score float
)
language sql stable security definer set search_path = public, extensions, pg_catalog
as $$
  with q as (
    select websearch_to_tsquery('english', coalesce(p_query_text, '')) as tsq
  )
  select c.id, c.workspace_id, c.knowledge_source_id, c.chunk_index, c.content,
         ks.title as source_title,
         (
           case when p_query_embedding is not null
             then 0.7 * (1 - (c.embedding <=> p_query_embedding))
             else 0 end
           + 0.3 * coalesce(ts_rank(c.content_tsv, (select tsq from q)), 0)
         )::float as score
  from public.knowledge_chunks c
  join public.knowledge_sources ks on ks.id = c.knowledge_source_id
  cross join q
  where c.workspace_id = p_workspace_id
    -- Authenticated callers must prove membership; service-role calls pass
    -- auth.uid() = null but are only issued by our server after it has
    -- verified membership (or a widget public key) itself.
    and (auth.uid() is null or public.is_workspace_member(p_workspace_id))
    and ks.workspace_id = p_workspace_id
    and ks.is_active
    and ks.status = 'ready'
    and (
      (p_query_embedding is not null and c.embedding is not null)
      or c.content_tsv @@ q.tsq
    )
  order by score desc
  limit greatest(1, least(coalesce(p_match_count, 5), 25));
$$;
grant execute on function public.match_knowledge_chunks(uuid, vector, text, int) to authenticated;
revoke all on function public.match_knowledge_chunks(uuid, vector, text, int) from public, anon;

-- ------------------------------------------------------------- updated_at sync
create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = ''
as $$
begin new.updated_at = now(); return new; end;
$$;
do $$
declare t text;
begin
  foreach t in array array['workspaces','agents','bot_settings','subscriptions','invoices','conversations','tickets','knowledge_sources','webhook_endpoints','widget_configurations','integrations']
  loop
    execute format('drop trigger if exists trg_touch_%s on public.%s', t, t);
    execute format('create trigger trg_touch_%s before update on public.%s for each row execute function public.touch_updated_at()', t, t);
  end loop;
end $$;
