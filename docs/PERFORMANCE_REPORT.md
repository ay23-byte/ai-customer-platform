# ResolveAI — Performance Report

Status: **no load testing has been performed yet** (no staging environment
exists in the authoring sandbox). This document records the performance
engineering that *is* in place, the budgets to verify, and the test plan.
No scalability claims are made beyond what is written here.

## In place

- **Database indexing:** every tenant table indexed by `workspace_id`
  (and `created_at DESC` / status where queried); `knowledge_chunks` has an
  HNSW cosine index (`m=16, ef_construction=64`) and a GIN tsvector index —
  see `supabase/migrations/0002`.
- **Bounded queries:** stats/conversations/messages are ranged
  (`limit`/`offset`, hard caps 5k–10k rows for aggregates) instead of the
  prototype's unbounded `select('*')` table dumps. Pagination max 100/page.
- **Retrieval:** single RPC round-trip returning top-5 hybrid matches
  (`match_knowledge_chunks`), LIMIT ≤25 enforced in SQL.
- **Provider calls:** 30 s chat timeout (60 s streaming), ≤2 retries with
  backoff on 429/5xx only, fallback chain across providers.
- **Ingestion:** synchronous in-request (documented constraint); chunking is
  linear, embeddings batched per provider call.

## Known constraints (honest)

- Synchronous indexing of a 10 MB file inside a serverless request can hit
  platform function timeouts on slow embedding providers. Mitigation path:
  queue-based background indexing (boundary: `indexSource()`).
- Aggregate analytics are computed in JS over fetched rows (capped). At large
  conversation volumes move aggregates to SQL views/materialized rollups.
- In-memory rate limiting is per-instance (see SECURITY_MODEL).
- Production build: main bundle ~568 kB minified (159 kB gzip) — Vite warns
  above 500 kB. Code-splitting routes/views is queued work.

## Load-test plan (staging, authorized only)

1. Provision staging (Supabase + Vercel preview of this branch).
2. Seed two workspaces via API; index ~50 documents each.
3. Ramp widget-chat + playground traffic: 1 → 10 → 50 concurrent users,
   5 min steps (k6 or hey). Record p50/p95 latency, error rate, provider
   429s, DB connections/CPU, tokens/min.
4. Soak: 30 min at expected pilot load (≤5 businesses).
5. Record results here: throughput, latency, error rates, infra cost at each
   step — with dates and commit SHAs. Do not publish scalability claims
   beyond measured numbers.

## Budgets to verify (targets, not results)

| Flow | Target |
|---|---|
| Widget/API health | p95 < 200 ms (warm) |
| Authenticated CRUD | p95 < 400 ms |
| Chat turn (excl. provider) | p95 < 800 ms overhead |
| Chat turn (incl. provider) | provider-dependent; timeout 30 s |
| Knowledge ingest (1 MB PDF) | < 60 s end-to-end |
