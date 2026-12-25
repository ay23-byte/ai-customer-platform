-- ResolveAI 0003: Row Level Security + RBAC helpers.
-- Defence in depth: the API always verifies membership + permission
-- server-side AND uses a per-user JWT client, so these policies are the
-- last line of defence if a client talks to PostgREST directly.
-- SECURITY DEFINER helpers read workspace_members without recursing into RLS.

alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_invites enable row level security;
alter table public.agents enable row level security;
alter table public.bot_settings enable row level security;
alter table public.subscriptions enable row level security;
alter table public.invoices enable row level security;
alter table public.usage_events enable row level security;
alter table public.audit_logs enable row level security;
alter table public.integrations enable row level security;
alter table public.api_keys enable row level security;
alter table public.webhook_endpoints enable row level security;
alter table public.widget_configurations enable row level security;
alter table public.processed_webhook_events enable row level security;
alter table public.knowledge_sources enable row level security;
alter table public.knowledge_chunks enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.tickets enable row level security;

create or replace function public.current_workspace_role(p_workspace_id uuid)
returns text language sql stable security definer set search_path = ''
as $$
  select role from public.workspace_members
  where workspace_id = p_workspace_id and user_id = auth.uid()
  limit 1;
$$;

create or replace function public.is_workspace_member(p_workspace_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select public.current_workspace_role(p_workspace_id) is not null; $$;

-- Mirrors PERMISSIONS in api/_lib/rbac.js (keep in sync).
create or replace function public.has_workspace_permission(p_workspace_id uuid, p_permission text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select case p_permission
    when 'workspace:read' then public.current_workspace_role(p_workspace_id) is not null
    when 'workspace:update' then public.current_workspace_role(p_workspace_id) in ('owner','admin')
    when 'workspace:delete' then public.current_workspace_role(p_workspace_id) = 'owner'
    when 'members:read' then public.current_workspace_role(p_workspace_id) is not null
    when 'members:manage' then public.current_workspace_role(p_workspace_id) in ('owner','admin')
    when 'agents:read' then public.current_workspace_role(p_workspace_id) is not null
    when 'agents:manage' then public.current_workspace_role(p_workspace_id) in ('owner','admin')
    when 'knowledge:read' then public.current_workspace_role(p_workspace_id) is not null
    when 'knowledge:manage' then public.current_workspace_role(p_workspace_id) in ('owner','admin')
    when 'conversations:read' then public.current_workspace_role(p_workspace_id) is not null
    when 'conversations:reply' then public.current_workspace_role(p_workspace_id) in ('owner','admin','agent')
    when 'conversations:assign' then public.current_workspace_role(p_workspace_id) in ('owner','admin','agent')
    when 'conversations:delete' then public.current_workspace_role(p_workspace_id) in ('owner','admin')
    when 'tickets:read' then public.current_workspace_role(p_workspace_id) in ('owner','admin','agent','analyst')
    when 'tickets:manage' then public.current_workspace_role(p_workspace_id) in ('owner','admin','agent')
    when 'analytics:read' then public.current_workspace_role(p_workspace_id) in ('owner','admin','analyst')
    when 'billing:read' then public.current_workspace_role(p_workspace_id) in ('owner','admin')
    when 'billing:manage' then public.current_workspace_role(p_workspace_id) = 'owner'
    when 'settings:manage' then public.current_workspace_role(p_workspace_id) in ('owner','admin')
    when 'widget:manage' then public.current_workspace_role(p_workspace_id) in ('owner','admin')
    when 'integrations:manage' then public.current_workspace_role(p_workspace_id) in ('owner','admin')
    when 'audit:read' then public.current_workspace_role(p_workspace_id) in ('owner','admin')
    when 'export:data' then public.current_workspace_role(p_workspace_id) in ('owner','admin')
    else false
  end;
$$;

grant execute on function public.current_workspace_role(uuid) to authenticated, anon;
grant execute on function public.is_workspace_member(uuid) to authenticated, anon;
grant execute on function public.has_workspace_permission(uuid, text) to authenticated, anon;

-- ------------------------------------------------------------------- profiles
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles for select to authenticated using (id = auth.uid());
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles for insert to authenticated with check (id = auth.uid());

-- ----------------------------------------------------------------- workspaces
drop policy if exists workspaces_select_member on public.workspaces;
create policy workspaces_select_member on public.workspaces for select to authenticated
  using (public.is_workspace_member(id));
drop policy if exists workspaces_update on public.workspaces;
create policy workspaces_update on public.workspaces for update to authenticated
  using (public.has_workspace_permission(id, 'workspace:update'));
drop policy if exists workspaces_delete_owner on public.workspaces;
create policy workspaces_delete_owner on public.workspaces for delete to authenticated
  using (public.has_workspace_permission(id, 'workspace:delete'));
-- inserts happen via the SECURITY DEFINER create_workspace() RPC only.

-- ----------------------------------------------------------- workspace_members
drop policy if exists members_select on public.workspace_members;
create policy members_select on public.workspace_members for select to authenticated
  using (user_id = auth.uid() or public.is_workspace_member(workspace_id));
drop policy if exists members_update on public.workspace_members;
create policy members_update on public.workspace_members for update to authenticated
  using (public.has_workspace_permission(workspace_id, 'members:manage'));
drop policy if exists members_delete on public.workspace_members;
create policy members_delete on public.workspace_members for delete to authenticated
  using (public.has_workspace_permission(workspace_id, 'members:manage'));
-- inserts via create_workspace()/accept_workspace_invite() RPCs only (definer).

-- ------------------------------------------------------------ workspace_invites
drop policy if exists invites_all on public.workspace_invites;
create policy invites_all on public.workspace_invites for all to authenticated
  using (public.has_workspace_permission(workspace_id, 'members:manage'))
  with check (public.has_workspace_permission(workspace_id, 'members:manage'));

-- ---------------------------------------------------------------------- agents
drop policy if exists agents_select on public.agents;
create policy agents_select on public.agents for select to authenticated
  using (public.is_workspace_member(workspace_id));
drop policy if exists agents_write on public.agents;
create policy agents_write on public.agents for all to authenticated
  using (public.has_workspace_permission(workspace_id, 'agents:manage'))
  with check (public.has_workspace_permission(workspace_id, 'agents:manage'));

-- --------------------------------------------------------------- bot_settings
drop policy if exists bot_settings_select on public.bot_settings;
create policy bot_settings_select on public.bot_settings for select to authenticated
  using (public.is_workspace_member(workspace_id));
drop policy if exists bot_settings_write on public.bot_settings;
create policy bot_settings_write on public.bot_settings for all to authenticated
  using (public.has_workspace_permission(workspace_id, 'settings:manage'))
  with check (public.has_workspace_permission(workspace_id, 'settings:manage'));

-- ------------------------------------------------- subscriptions / invoices
-- Client-readable by billing roles; NOT client-writable (webhook + service role only).
drop policy if exists subscriptions_select on public.subscriptions;
create policy subscriptions_select on public.subscriptions for select to authenticated
  using (public.has_workspace_permission(workspace_id, 'billing:read'));
drop policy if exists invoices_select on public.invoices;
create policy invoices_select on public.invoices for select to authenticated
  using (public.has_workspace_permission(workspace_id, 'billing:read'));

-- --------------------------------------------------------------- usage_events
-- Readable by billing/analytics roles; writable only via service role.
drop policy if exists usage_select on public.usage_events;
create policy usage_select on public.usage_events for select to authenticated
  using (public.has_workspace_permission(workspace_id, 'billing:read')
      or public.has_workspace_permission(workspace_id, 'analytics:read'));

-- ------------------------------------------------------------------- audit_logs
drop policy if exists audit_select on public.audit_logs;
create policy audit_select on public.audit_logs for select to authenticated
  using (public.has_workspace_permission(workspace_id, 'audit:read'));

-- --------------------------------------------------- integrations / keys / hooks
drop policy if exists integrations_all on public.integrations;
create policy integrations_all on public.integrations for all to authenticated
  using (public.has_workspace_permission(workspace_id, 'integrations:manage'))
  with check (public.has_workspace_permission(workspace_id, 'integrations:manage'));
drop policy if exists api_keys_all on public.api_keys;
create policy api_keys_all on public.api_keys for all to authenticated
  using (public.has_workspace_permission(workspace_id, 'integrations:manage'))
  with check (public.has_workspace_permission(workspace_id, 'integrations:manage'));
drop policy if exists webhook_eps_all on public.webhook_endpoints;
create policy webhook_eps_all on public.webhook_endpoints for all to authenticated
  using (public.has_workspace_permission(workspace_id, 'integrations:manage'))
  with check (public.has_workspace_permission(workspace_id, 'integrations:manage'));

-- ------------------------------------------------------- widget_configurations
drop policy if exists widget_cfg_select on public.widget_configurations;
create policy widget_cfg_select on public.widget_configurations for select to authenticated
  using (public.is_workspace_member(workspace_id));
drop policy if exists widget_cfg_write on public.widget_configurations;
create policy widget_cfg_write on public.widget_configurations for all to authenticated
  using (public.has_workspace_permission(workspace_id, 'widget:manage'))
  with check (public.has_workspace_permission(workspace_id, 'widget:manage'));

-- ------------------------------------------------------------ knowledge base
drop policy if exists ks_select on public.knowledge_sources;
create policy ks_select on public.knowledge_sources for select to authenticated
  using (public.is_workspace_member(workspace_id));
drop policy if exists ks_write on public.knowledge_sources;
create policy ks_write on public.knowledge_sources for all to authenticated
  using (public.has_workspace_permission(workspace_id, 'knowledge:manage'))
  with check (public.has_workspace_permission(workspace_id, 'knowledge:manage'));
drop policy if exists kc_select on public.knowledge_chunks;
create policy kc_select on public.knowledge_chunks for select to authenticated
  using (public.is_workspace_member(workspace_id));
-- knowledge_chunks are written only by the server ingestion pipeline (service role).

-- -------------------------------------------------------------- conversations
drop policy if exists conv_select on public.conversations;
create policy conv_select on public.conversations for select to authenticated
  using (public.is_workspace_member(workspace_id));
drop policy if exists conv_insert on public.conversations;
create policy conv_insert on public.conversations for insert to authenticated
  with check (public.has_workspace_permission(workspace_id, 'conversations:reply'));
drop policy if exists conv_update on public.conversations;
create policy conv_update on public.conversations for update to authenticated
  using (public.has_workspace_permission(workspace_id, 'conversations:reply'));
drop policy if exists conv_delete on public.conversations;
create policy conv_delete on public.conversations for delete to authenticated
  using (public.has_workspace_permission(workspace_id, 'conversations:delete'));

-- ------------------------------------------------------------------- messages
-- Staff may read; authenticated INSERT is limited to sender='agent'.
-- ai/customer/system messages are written by server code (service role) only.
drop policy if exists msg_select on public.messages;
create policy msg_select on public.messages for select to authenticated
  using (public.is_workspace_member(workspace_id));
drop policy if exists msg_insert_agent on public.messages;
create policy msg_insert_agent on public.messages for insert to authenticated
  with check (sender = 'agent'
    and public.has_workspace_permission(workspace_id, 'conversations:reply')
    and exists (select 1 from public.conversations c
                where c.id = conversation_id and c.workspace_id = workspace_id));

-- -------------------------------------------------------------------- tickets
drop policy if exists tickets_select on public.tickets;
create policy tickets_select on public.tickets for select to authenticated
  using (public.has_workspace_permission(workspace_id, 'tickets:read'));
drop policy if exists tickets_write on public.tickets;
create policy tickets_write on public.tickets for all to authenticated
  using (public.has_workspace_permission(workspace_id, 'tickets:manage'))
  with check (public.has_workspace_permission(workspace_id, 'tickets:manage'));

-- processed_webhook_events: no authenticated policies (service role only).
