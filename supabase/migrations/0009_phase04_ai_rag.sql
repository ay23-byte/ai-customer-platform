-- 0009_phase04_ai_rag.sql — Phase 04: production-grade AI engine & RAG.
--
-- Additive and backward-compatible for readers (old 4-arg RPC callers keep
-- working through parameter defaults; new JS passes the extra params).
-- Contents:
--   1. knowledge_chunks gains doc_version + embedding_model/embedding_dim so
--      indexing can build a NEW chunk version beside the serving one and
--      flip atomically (failed reindex preserves valid knowledge), and so
--      retrieval can refuse cross-model vector comparisons (embedding
--      spaces are NOT interchangeable just because dimensions match).
--   2. match_knowledge_chunks v2: space-compatible vector scoring,
--      doc_version = source.version filter, optional agent scoping.
--   3. knowledge_jobs: Postgres-backed background indexing queue with
--      lease-claim RPC (idempotent, duplicate-safe, crash-recoverable).
--   4. reserve_ai_message RPC: atomic per-workspace allowance reservation
--      (advisory lock) so concurrent turns cannot overshoot plan limits.
--   5. messages idempotency unique index (workspace, conversation, idem,
--      sender) — the customer/ai pair shares an idem key; sender keeps
--      both rows unique while retry duplicates collide.
--   6. conversations.metadata for the cached conversation summary
--      (avoids re-summarizing older history on every turn).

-- ------------------------------------------------- 1. versioned chunk sets
alter table public.knowledge_chunks add column if not exists doc_version int not null default 1;
alter table public.knowledge_chunks add column if not exists embedding_model text;
alter table public.knowledge_chunks add column if not exists embedding_dim int;

-- Backfill serving version from each source's current version so existing
-- chunks keep serving. Embedding space for legacy rows: dimension is known
-- (vector_dims), model is NOT (only provider was recorded, and provider
-- does not pin the model) — left NULL, which the v2 RPC treats as
-- "unknown space": keyword-served but never vector-scored until reindexed.
-- See docs/EMBEDDING_COMPATIBILITY.md.
update public.knowledge_chunks c
   set doc_version = coalesce(ks.version, 1)
  from public.knowledge_sources ks
 where ks.id = c.knowledge_source_id;
update public.knowledge_chunks
   set embedding_dim = vector_dims(embedding)
 where embedding is not null and embedding_dim is null;
update public.knowledge_chunks
   set embedding_model = metadata->>'embedding_model'
 where embedding_model is null and metadata ? 'embedding_model';

do $$
declare r record;
begin
  for r in
    select indexname from pg_indexes
     where schemaname = 'public' and tablename = 'knowledge_chunks'
       and indexdef ilike 'unique%' and indexdef ilike '%chunk_index%'
       and indexdef not ilike '%doc_version%'
  loop
    execute format('drop index public.%I', r.indexname);
  end loop;
end $$;
create unique index if not exists kc_source_doc_idx
  on public.knowledge_chunks (knowledge_source_id, doc_version, chunk_index);

-- ------------------------------------------- 6. conversation summary cache
alter table public.conversations add column if not exists metadata jsonb not null default '{}'::jsonb;

-- ------------------------------------------- 5. message idempotency safety
create unique index if not exists msg_idem_uidx
  on public.messages (workspace_id, conversation_id, (metadata->>'idem'), sender)
  where (metadata ? 'idem');

-- ------------------------------------------------ 3. background index jobs
create table if not exists public.knowledge_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  knowledge_source_id uuid not null references public.knowledge_sources(id) on delete cascade,
  kind text not null default 'index' check (kind in ('index', 'reindex')),
  status text not null default 'pending' check (status in ('pending', 'processing', 'completed', 'failed')),
  attempts int not null default 0,
  max_attempts int not null default 3,
  error text,
  payload jsonb not null default '{}'::jsonb,
  locked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists kj_queue_idx on public.knowledge_jobs (created_at) where status = 'pending';
create index if not exists kj_ws_idx on public.knowledge_jobs (workspace_id, created_at desc);
-- duplicate-job prevention: at most one active job per source
create unique index if not exists kj_one_active_per_source
  on public.knowledge_jobs (knowledge_source_id) where status in ('pending', 'processing');

alter table public.knowledge_jobs enable row level security;
drop policy if exists kj_member_read on public.knowledge_jobs;
create policy kj_member_read on public.knowledge_jobs
  for select to authenticated using (public.is_workspace_member(workspace_id));
-- no insert/update/delete policies: writes are service-role only (worker/API)
revoke all on public.knowledge_jobs from public, anon;
grant select on public.knowledge_jobs to authenticated;
grant all on public.knowledge_jobs to service_role;

-- Atomic lease claim: oldest pending job, or a processing job whose lease
-- expired (worker crashed mid-job). SKIP LOCKED makes concurrent workers safe.
create or replace function public.claim_knowledge_job(p_lease_seconds int default 600)
returns table (job_id uuid, job_workspace_id uuid, job_source_id uuid, job_kind text, job_attempts int, job_max_attempts int, job_payload jsonb)
language plpgsql security definer set search_path = 'public, extensions, pg_catalog'
as $$
declare
  v_id uuid;
  v_stale timestamptz := now() - make_interval(secs => greatest(coalesce(p_lease_seconds, 600), 30));
begin
  select j.id into v_id
    from public.knowledge_jobs j
   where j.status = 'pending'
      or (j.status = 'processing' and j.locked_at < v_stale)
   order by j.created_at asc
   for update skip locked
   limit 1;
  if v_id is null then return; end if;
  return query
    update public.knowledge_jobs j
       set status = 'processing',
           attempts = j.attempts + 1,
           locked_at = now(),
           updated_at = now(),
           error = null
     where j.id = v_id
     returning j.id, j.workspace_id, j.knowledge_source_id, j.kind, j.attempts, j.max_attempts, j.payload;
end;
$$;
revoke all on function public.claim_knowledge_job(int) from public, anon, authenticated;
grant execute on function public.claim_knowledge_job(int) to service_role;

-- --------------------------------------- 4. atomic AI allowance reservation
-- Reserves one ai_message slot iff under the plan limit for the period.
-- The per-workspace advisory lock serializes counters so concurrent turns
-- cannot overshoot. Returns no row when the allowance is exhausted.
create or replace function public.reserve_ai_message(
  p_workspace_id uuid,
  p_period_start timestamptz,
  p_limit int,
  p_metadata jsonb default '{}'::jsonb
)
returns table (event_id uuid, used int, remaining int)
language plpgsql security definer set search_path = 'public, extensions, pg_catalog'
as $$
declare
  v_used int;
  v_id uuid;
begin
  if p_workspace_id is null or p_limit is null or p_limit <= 0 then
    raise exception 'invalid reservation arguments';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id::text, 0));
  select count(*) into v_used
    from public.usage_events
   where workspace_id = p_workspace_id and type = 'ai_message'
     and created_at >= coalesce(p_period_start, '-infinity'::timestamptz);
  if v_used >= p_limit then return; end if;
  insert into public.usage_events (workspace_id, type, quantity, metadata)
  values (p_workspace_id, 'ai_message', 1,
          coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object('reserved', true))
  returning id into v_id;
  return query select v_id, v_used + 1, greatest(p_limit - (v_used + 1), 0);
end;
$$;
revoke all on function public.reserve_ai_message(uuid, timestamptz, int, jsonb) from public, anon, authenticated;
grant execute on function public.reserve_ai_message(uuid, timestamptz, int, jsonb) to service_role;

-- ------------------------------------------------ 2. retrieval RPC v2
-- Same result shape plus embedding_model/doc_version. Vector component is
-- scored ONLY when the query embedding model matches the chunk's recorded
-- model (null-model legacy chunks are keyword-served, never vector-scored).
-- doc_version must equal the source's current version so half-built or
-- superseded chunk sets never serve. Agent scope: sources bound to another
-- agent are excluded when p_agent_id is given; workspace-wide sources
-- (agent_id null) always eligible.
drop function if exists public.match_knowledge_chunks(uuid, vector, text, int);
create function public.match_knowledge_chunks(
  p_workspace_id uuid,
  p_query_embedding vector(1536),
  p_query_text text,
  p_match_count int default 5,
  p_embedding_model text default null,
  p_agent_id uuid default null
)
returns table (
  id uuid, workspace_id uuid, knowledge_source_id uuid, chunk_index int,
  content text, source_title text, score float,
  embedding_model text, doc_version int
)
language sql stable security definer set search_path = public, extensions, pg_catalog
as $$
  with q as (
    select websearch_to_tsquery('english', coalesce(p_query_text, '')) as tsq
  )
  select c.id, c.workspace_id, c.knowledge_source_id, c.chunk_index, c.content,
         ks.title as source_title,
         (
           case when p_query_embedding is not null and c.embedding is not null
                     and p_embedding_model is not null
                     and c.embedding_model = p_embedding_model
             then 0.7 * (1 - (c.embedding <=> p_query_embedding))
             else 0 end
           + 0.3 * coalesce(ts_rank(c.content_tsv, (select tsq from q)), 0)
         )::float as score,
         c.embedding_model, c.doc_version
  from public.knowledge_chunks c
  join public.knowledge_sources ks on ks.id = c.knowledge_source_id
  cross join q
  where c.workspace_id = p_workspace_id
    and (auth.uid() is null or public.is_workspace_member(p_workspace_id))
    and ks.workspace_id = p_workspace_id
    and ks.is_active
    and ks.status = 'ready'
    and c.doc_version = ks.version
    and (p_agent_id is null or ks.agent_id is null or ks.agent_id = p_agent_id)
    and (
      (p_query_embedding is not null and c.embedding is not null
       and p_embedding_model is not null and c.embedding_model = p_embedding_model)
      or c.content_tsv @@ q.tsq
    )
  order by score desc
  limit greatest(1, least(coalesce(p_match_count, 5), 25));
$$;
grant execute on function public.match_knowledge_chunks(uuid, vector, text, int, text, uuid) to authenticated;
grant execute on function public.match_knowledge_chunks(uuid, vector, text, int, text, uuid) to service_role;
revoke all on function public.match_knowledge_chunks(uuid, vector, text, int, text, uuid) from public, anon;
