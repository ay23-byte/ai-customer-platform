# AI Performance Report (Phase 04)

Mock-environment benchmarks (TASK 04.21) measured in the sandbox over the
real pipeline components with a fake database and the deterministic
extractive mock provider (`scripts/benchmark-mock.mjs`, raw output in
`evals/results/benchmark-phase04-v1.json`, regression-covered by
`tests/benchmark-phase04.test.js`).

> These numbers characterize the **offline pipeline** (chunking, retrieval
> ranking, turn orchestration, metering). They are **not** live latencies:
> no provider network calls and no real PostgreSQL are involved. Live
> performance verification remains BLOCKED pending authorized staging.

## Results (phase04-v1 run)

| Scenario | Measurement | Result |
|---|---|---|
| Chunking, large document | 202,573 chars → 201 chunks | ~24–35 ms single pass |
| Keyword retrieval | 100 queries over the 15-document corpus (fake DB) | p50 0.8 ms, p95 ~1.8 ms, max ~8 ms, 0 failures |
| Chat turns, sequential | 20 full `runChatTurn` cycles (retrieval → generation → verification → persistence → settle) | p50 2.4 ms, mean ~4 ms, 0 failures |
| Chat turns, concurrent | 20 turns in parallel against one DB instance | wall ~31 ms, 0 failures, 20 usage reservations settled (no lost accounting under concurrency) |
| Long conversation | 1 turn with 80 history messages (summary path exercised) | ~5 ms, answered (not escalated) |
| Provider failure | Mock HTTP 400 from chat endpoint | categorized `invalid_request` in ~1.6 ms; reservation released to `ai_error` (allowance not consumed) |
| Mock eval latency | 128 dataset cases through the full pipeline | p50 2 ms, p95 6 ms (in-memory) |

## Queue behaviour

Background indexing (`knowledge_jobs`, migration 0009) is exercised by
`tests/indexing-phase04.test.js` (enqueue dedupe, lease claim, stale
reclaim, retry-to-exhaustion preserving the serving version) and the
PostgreSQL harness (94 checks, including claim/no-double-claim and
duplicate-active prevention). Interactive chat/knowledge requests never
block on large indexing jobs: oversized documents return 202 and are
processed by `scripts/knowledge-worker.mjs`.

## Bottlenecks & decisions

- No production bottleneck was demonstrated at corpus scale in the mock
  environment, so no speculative optimizations were made. The known
  scaling points to watch on staging are: (1) provider latency/retries
  (bounded: 2 retries, capped `Retry-After`, per-chunk stream idle
  timeouts); (2) pgvector HNSW recall vs `ef_search` on large workspaces;
  (3) summary generation on very long conversations (mitigated in
  Phase 04 by cached, incrementally-refreshed summaries — measured above
  via the 80-message scenario); (4) worker throughput for bulk imports
  (batched embedding ≤100 and insert ≤500 per call).
- Interrupted-job recovery is structural (leases + idempotent upserts),
  not timing-dependent; covered by unit + harness tests.

## Reproduction

```bash
node scripts/benchmark-mock.mjs            # writes evals/results/benchmark-phase04-v1.json
npx vitest run tests/benchmark-phase04.test.js
```
