-- ResolveAI 0002: knowledge base + conversations + tickets.
-- knowledge_chunks.embedding is vector(1536) to match text-embedding-3-small.
-- For other embedding models either change the dimension in a follow-up
-- migration (and EMBEDDING_DIM in api/_lib/ai/providers.js) or rely on the
-- tsvector keyword half of hybrid retrieval (see match_knowledge_chunks).

create table if not exists public.knowledge_sources (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces(id) on delete cascade,
  agent_id uuid references public.agents(id) on delete set null,
  title text not null,
  type text not null default 'document' check (type in ('document','website','faq','text','file')),
  category text default 'General',
  content text not null default '',
  source_url text default '',
  status text not null default 'processing' check (status in ('processing','ready','failed')),
  is_active boolean not null default true,
  views int not null default 0,
  chunks int not null default 0,            -- legacy counter column
  chunks_count int not null default 0,
  content_hash text,                        -- sha256 of normalized content (duplicate detection)
  version int not null default 1,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.knowledge_sources add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.knowledge_sources add column if not exists agent_id uuid references public.agents(id) on delete set null;
alter table public.knowledge_sources add column if not exists chunks_count int default 0;
alter table public.knowledge_sources add column if not exists content_hash text;
alter table public.knowledge_sources add column if not exists version int default 1;
alter table public.knowledge_sources add column if not exists metadata jsonb default '{}'::jsonb;
create index if not exists ks_ws_idx on public.knowledge_sources(workspace_id, created_at desc);
create unique index if not exists ks_ws_hash_uniq on public.knowledge_sources(workspace_id, content_hash)
  where content_hash is not null;
create index if not exists ks_ws_active_idx on public.knowledge_sources(workspace_id, is_active);

create table if not exists public.knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  knowledge_source_id uuid not null references public.knowledge_sources(id) on delete cascade,
  chunk_index int not null,
  content text not null,
  token_count int,
  embedding vector(1536),
  content_tsv tsvector generated always as (to_tsvector('english', content)) stored,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (knowledge_source_id, chunk_index)
);
create index if not exists kc_ws_idx on public.knowledge_chunks(workspace_id, knowledge_source_id, chunk_index);
create index if not exists kc_tsv_idx on public.knowledge_chunks using gin (content_tsv);
create index if not exists kc_embedding_idx on public.knowledge_chunks using hnsw (embedding vector_cosine_ops)
  with (m = 16, ef_construction = 64);

-- -------------------------------------------------------------- conversations
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces(id) on delete cascade,
  agent_id uuid references public.agents(id) on delete set null,
  customer_name text,
  customer_email text,
  visitor_id text,                          -- widget visitor continuity token
  channel text default 'Chat widget',
  subject text,
  status text not null default 'open'
    check (status in ('open','ai_resolved','escalated','in_progress','resolved','closed')),
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  assigned_to uuid references public.profiles(id) on delete set null,
  satisfaction int check (satisfaction between 1 and 5),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.conversations add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.conversations add column if not exists agent_id uuid references public.agents(id) on delete set null;
alter table public.conversations add column if not exists visitor_id text;
create index if not exists conv_ws_updated_idx on public.conversations(workspace_id, updated_at desc);
create index if not exists conv_ws_status_idx on public.conversations(workspace_id, status);
create index if not exists conv_visitor_idx on public.conversations(visitor_id) where visitor_id is not null;

-- ------------------------------------------------------------------- messages
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender text not null check (sender in ('customer','ai','agent','system')),
  content text not null,
  confidence numeric,                        -- legacy column, deprecated: do not write invented values
  groundedness numeric check (groundedness is null or (groundedness >= 0 and groundedness <= 1)),
  source_title text,                         -- legacy column
  citations jsonb not null default '[]'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.messages add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.messages add column if not exists groundedness numeric;
alter table public.messages add column if not exists citations jsonb default '[]'::jsonb;
alter table public.messages add column if not exists metadata jsonb default '{}'::jsonb;
create index if not exists msg_ws_idx on public.messages(workspace_id, created_at desc);
create index if not exists msg_conv_idx on public.messages(conversation_id, created_at);

-- -------------------------------------------------------------------- tickets
create table if not exists public.tickets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete set null,
  agent_id uuid references public.agents(id) on delete set null,
  title text not null,
  description text default '',
  status text not null default 'open' check (status in ('open','in_progress','resolved','closed')),
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  assigned_to uuid references public.profiles(id) on delete set null,
  internal_notes jsonb not null default '[]'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tickets_ws_idx on public.tickets(workspace_id, created_at desc);
create index if not exists tickets_ws_status_idx on public.tickets(workspace_id, status);
