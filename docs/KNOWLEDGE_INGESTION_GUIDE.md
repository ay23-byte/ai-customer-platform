# Knowledge Ingestion Guide (Phase 04)

How knowledge enters the system, how it is processed in the background,
and how operators recover from failures. Implementation:
`api/knowledge.js`, `api/_lib/ingest.js`, `api/_lib/ai/indexing.js`,
`scripts/knowledge-worker.mjs`, `scripts/reindex-lib.mjs`,
`supabase/migrations/0009_phase04_ai_rag.sql`. Design rationale:
`PHASE_04_LEDGER.md` (IN-*, BG-*, EM-*).

## Supported sources

| Source | Limits | Notes |
|---|---|---|
| Manual text | non-blank required | Blank content is rejected (400); never stored as a ready 0-chunk source. |
| File upload (PDF/DOCX/TXT/MD/CSV) | 10 MB | Magic-byte sniffed; parser failures are friendly 400s. PDF page count/title/author captured as metadata. |
| Public URL | 2 MB streamed cap | SSRF-guarded fetch (private/loopback/link-local targets and redirect hops re-validated), robots honoured. |
| FAQ paste | — | `Q:`/`A:` style blocks are kept atomic during chunking. |

Duplicate content (same normalized hash in the workspace) returns
`409 { code: 'duplicate_content', details: { existing_id } }` instead of
creating a second copy.

## Synchronous vs background indexing

Documents below the async threshold (~60k characters of extracted text)
index in-request and return `201` with the chunk count. Larger documents
(or any request with `async: true`) return `202`:

```json
{ "status": "processing", "indexing": "queued", "job_id": "…",
  "deduped": false, "chunk_count": 0, "embedding_status": "keyword_only" }
```

The dashboard shows an "indexing queued" state (not "0 chunks") for 202
responses. A `knowledge_jobs` row (`pending`) is claimed by a worker via
the `claim_knowledge_job` lease RPC (`processing` + lease expiry,
`FOR UPDATE SKIP LOCKED`); exactly one active job per source is enforced
by a partial unique index, so duplicate enqueues dedupe to the existing
job. Jobs retry with bounded attempts and end `complete` or `failed`.

## Versioned indexing (failure safety)

Indexing never deletes serving knowledge:

1. Chunks are built in memory (`doc_version = source.version + 1`).
2. Embeddings are fetched in batches of ≤100 (keyword-only when no
   embedding provider is configured — reported as `embedding_status`).
3. New chunks are inserted in batches of ≤500 with idempotent upserts on
   `(knowledge_source_id, doc_version, chunk_index)`.
4. Only after all inserts succeed is `knowledge_sources.version` flipped;
   superseded chunks are then deleted.

Any failure before the flip marks the source's indexing state failed and
leaves the previous version serving answers. Retry of the same job is
safe at every step (idempotent inserts, deterministic chunking).

## Running the worker

```bash
# one job then exit
node scripts/knowledge-worker.mjs --once
# loop with defaults (poll 2s, 120s lease, stops after current job on SIGTERM)
SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/knowledge-worker.mjs
# useful flags: --poll-ms, --lease-seconds, --max-jobs N
```

The worker logs single-line JSON events (`knowledge_job_processed`,
`knowledge_worker_stop`) and never prints credentials. In hosted
deployments run it as a separate process/cron alongside the API; the
interactive API never blocks on indexing beyond the sync threshold.

## Reindexing (embedding-model changes)

When the configured embedding model changes, old vectors live in a
different space and must not be compared with new query vectors. Retrieval
already refuses cross-space scoring (mismatched chunks remain
keyword-searchable), but reindex to restore semantic search:

```bash
node scripts/reindex-knowledge.mjs --workspace <uuid> --confirm   # guarded
node scripts/reindex-knowledge.mjs --workspace <uuid> --dry-run   # preview
```

The guarded CLI pages through chunks, re-embeds only missing/stale ones
(wrong dimension or recorded model ≠ current model — PostgREST string
vectors are parsed correctly), and stamps `embedding_model`/`embedding_dim`
on every updated row. See `EMBEDDING_COMPATIBILITY.md`.

## Operator checklist after incidents

- Source stuck `processing`: check `knowledge_jobs` for a `failed` job
  with `attempts` exhausted; re-PUT the source (or re-enqueue) — the
  serving version kept answering throughout.
- `embedding_status: keyword_only` in responses: no embedding-capable
  provider key is configured (OpenAI/Gemini); configure one and reindex.
- Job lease expiry mid-run is safe: another worker reclaims the job and
  idempotent upserts converge on the same chunk set.
