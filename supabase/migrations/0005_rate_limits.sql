-- 0005_rate_limits.sql — persistent, distributed rate limiting (FINAL-005).
--
-- Fixed-window counters in Postgres so limits hold across every serverless
-- instance (the previous in-memory limiter reset per instance cold-start).
--
-- Access model: RLS enabled with NO client policies (anon/authenticated get
-- zero rows and cannot write). Only the service role (server-side, via the
-- SECURITY DEFINER RPC below) can consume/increment buckets.

create table if not exists public.rate_limit_windows (
  bucket_key   text        not null,
  window_start timestamptz not null,
  hits         integer     not null default 0,
  primary key (bucket_key, window_start)
);

alter table public.rate_limit_windows enable row level security;
-- intentionally no policies: clients must never read or write counters

create or replace function public.consume_rate_limit(p_key text, p_window_seconds int, p_limit int)
returns table(allowed boolean, remaining int, reset_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_window_start timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_hits int;
begin
  if p_window_seconds is null or p_window_seconds <= 0 or p_limit is null or p_limit <= 0 then
    raise exception 'invalid rate limit arguments';
  end if;
  insert into public.rate_limit_windows(bucket_key, window_start, hits)
  values (p_key, v_window_start, 1)
  on conflict (bucket_key, window_start)
  do update set hits = public.rate_limit_windows.hits + 1
  returning hits into v_hits;
  return query select
    v_hits <= p_limit,
    greatest(0, p_limit - v_hits),
    v_window_start + make_interval(secs => p_window_seconds);
end;
$$;

revoke all on public.rate_limit_windows from public, anon, authenticated;
revoke all on function public.consume_rate_limit(text, int, int) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, int, int) to service_role;

-- Operational note: old windows accumulate (one row per key per window).
-- Prune nightly, e.g.: delete from public.rate_limit_windows
-- where window_start < now() - interval '2 days';
