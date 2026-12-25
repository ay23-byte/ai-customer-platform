-- ResolveAI 0001: core multi-tenant tables.
-- Clean-environment schema for Supabase (Postgres + pgvector + auth schema).
-- Safe to run over the legacy prototype database: legacy tables
-- (agents, knowledge_sources, conversations, messages, bot_settings,
-- subscriptions, invoices) gain workspace_id + new columns via IF NOT EXISTS.
-- See docs/DATABASE_SCHEMA.md for the legacy-upgrade procedure (backfill a
-- default workspace for pre-existing rows BEFORE enabling NOT NULL).

create extension if not exists pgcrypto;
create extension if not exists vector;

-- ---------------------------------------------------------------- profiles
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- --------------------------------------------------------------- workspaces
create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  slug text unique,
  owner_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'agent'
    check (role in ('owner','admin','agent','analyst','viewer')),
  invited_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index if not exists workspace_members_user_idx on public.workspace_members(user_id);

create table if not exists public.workspace_invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email text not null,
  role text not null default 'agent' check (role in ('owner','admin','agent','analyst','viewer')),
  token_hash text not null,               -- SHA-256 of the invite token (raw token never stored)
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists workspace_invites_token_idx on public.workspace_invites(token_hash);
create index if not exists workspace_invites_ws_idx on public.workspace_invites(workspace_id);

-- ------------------------------------------------------------------- agents (AI agents)
create table if not exists public.agents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces(id) on delete cascade,
  name text not null,
  role text,                              -- legacy job-title label
  job_title text,
  status text not null default 'online' check (status in ('online','away','offline')),
  tone text default 'Friendly',
  welcome_message text,
  fallback_message text,
  system_instructions text,
  escalation_threshold int not null default 35 check (escalation_threshold between 0 and 100),
  ai_provider text check (ai_provider in ('openai','anthropic','gemini','openai-compatible')),
  ai_model text,
  language text default 'en',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.agents add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.agents add column if not exists job_title text;
alter table public.agents add column if not exists tone text default 'Friendly';
alter table public.agents add column if not exists welcome_message text;
alter table public.agents add column if not exists fallback_message text;
alter table public.agents add column if not exists system_instructions text;
alter table public.agents add column if not exists escalation_threshold int default 35;
alter table public.agents add column if not exists ai_provider text;
alter table public.agents add column if not exists ai_model text;
alter table public.agents add column if not exists language text default 'en';
create index if not exists agents_ws_idx on public.agents(workspace_id, status);

-- ------------------------------------------------------------- bot_settings
create table if not exists public.bot_settings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid unique references public.workspaces(id) on delete cascade,
  bot_name text not null default 'Resolve AI',
  welcome_message text default 'Hi! How can I help you today?',
  fallback_message text default 'I don''t have that information, so I''m connecting you with a specialist.',
  tone text default 'Friendly',
  escalation_threshold int not null default 35 check (escalation_threshold between 0 and 100),
  working_hours text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.bot_settings add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
create unique index if not exists bot_settings_ws_uniq on public.bot_settings(workspace_id) where workspace_id is not null;

-- ------------------------------------------------------------- subscriptions
create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid unique references public.workspaces(id) on delete cascade,
  provider text not null default 'stripe',
  provider_customer_id text,
  provider_subscription_id text,
  plan_name text not null default 'trial',
  status text not null default 'trialing',
  monthly_fee numeric(10,2) not null default 0,
  included_messages int not null default 100,
  overage_rate numeric(10,4) not null default 0,
  -- legacy counters kept for dashboard compatibility; usage_events is authoritative
  ai_messages_used int not null default 0,
  human_handoffs int not null default 0,
  current_period_start timestamptz,
  current_period_end timestamptz,
  trial_end timestamptz,
  cancel_at_period_end boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.subscriptions add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.subscriptions add column if not exists provider text default 'stripe';
alter table public.subscriptions add column if not exists provider_customer_id text;
alter table public.subscriptions add column if not exists provider_subscription_id text;
alter table public.subscriptions add column if not exists current_period_start timestamptz;
alter table public.subscriptions add column if not exists current_period_end timestamptz;
alter table public.subscriptions add column if not exists trial_end timestamptz;
alter table public.subscriptions add column if not exists cancel_at_period_end boolean default false;
create unique index if not exists subscriptions_ws_uniq on public.subscriptions(workspace_id) where workspace_id is not null;
create index if not exists subscriptions_provider_sub_idx on public.subscriptions(provider_subscription_id);

-- ------------------------------------------------------------------- invoices
create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces(id) on delete cascade,
  provider_invoice_id text unique,
  invoice_number text,
  description text,
  amount numeric(12,2) not null default 0,
  currency text not null default 'USD',
  status text not null default 'open',
  due_date date,
  paid_at timestamptz,
  hosted_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.invoices add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.invoices add column if not exists provider_invoice_id text;
alter table public.invoices add column if not exists paid_at timestamptz;
alter table public.invoices add column if not exists hosted_url text;
create unique index if not exists invoices_provider_uniq on public.invoices(provider_invoice_id) where provider_invoice_id is not null;
create index if not exists invoices_ws_idx on public.invoices(workspace_id, created_at desc);

-- --------------------------------------------------------------- usage_events
create table if not exists public.usage_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  type text not null check (type in ('ai_message','escalation','knowledge_ingest','api_call','widget_chat')),
  quantity int not null default 1 check (quantity > 0),
  agent_id uuid references public.agents(id) on delete set null,
  conversation_id uuid,
  prompt_tokens int,
  completion_tokens int,
  estimated_cost_usd numeric(12,6),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists usage_ws_created_idx on public.usage_events(workspace_id, created_at desc);
create index if not exists usage_ws_type_idx on public.usage_events(workspace_id, type, created_at desc);

-- ----------------------------------------------------------------- audit_logs
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  target_type text,
  target_id text,
  ip_hash text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_ws_idx on public.audit_logs(workspace_id, created_at desc);

-- -------------------------------------------------------------- integrations
create table if not exists public.integrations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  type text not null,
  name text not null,
  status text not null default 'not_configured',
  config jsonb not null default '{}'::jsonb,  -- never store plaintext secrets here
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, type, name)
);

create table if not exists public.api_keys (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  key_hash text not null unique,          -- SHA-256 of the raw key
  prefix text not null,
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists api_keys_ws_idx on public.api_keys(workspace_id);

create table if not exists public.webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  url text not null,
  signing_secret text not null,           -- server-only; restrict via RLS + plan to move to Vault
  events text[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists webhook_eps_ws_idx on public.webhook_endpoints(workspace_id);

-- --------------------------------------------------- widget configurations
create table if not exists public.widget_configurations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references public.workspaces(id) on delete cascade,
  agent_id uuid references public.agents(id) on delete set null,
  public_key text not null unique,        -- scoped per-widget identifier, safe to embed
  bot_name text not null default 'Support',
  welcome_message text default 'Hi! How can I help you today?',
  primary_color text not null default '#7c3aed',
  logo_url text,
  theme text not null default 'auto' check (theme in ('auto','light','dark')),
  suggested_questions jsonb not null default '[]'::jsonb,
  allowed_domains text[] not null default '{}',
  show_sources boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------- webhook idempotency ledger
create table if not exists public.processed_webhook_events (
  provider text not null,
  event_id text not null,
  event_type text,
  created_at timestamptz not null default now(),
  primary key (provider, event_id)
);
