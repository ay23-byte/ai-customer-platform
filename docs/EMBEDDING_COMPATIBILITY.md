# Embedding Compatibility (Phase 04)

Embedding vectors from different models live in incompatible spaces even
when their dimensions happen to match. Phase 04 makes the space of every
stored vector explicit and refuses cross-space comparisons (ledger
EM-01/EM-02, RT-01).

## The contract

- Storage: `knowledge_chunks.embedding vector(1536)` (unchanged since
  migration 0002) with an HNSW cosine index.
- Per-chunk bookkeeping (migration 0009): `embedding_model`,
  `embedding_dim`, `doc_version`. Legacy rows were backfilled from
  recorded metadata where available; rows with `embedding_model = NULL`
  have an unknown space.
- Space identity: `embeddingSpaceKey(provider, model, version)` —
  provider + model + `EMBEDDING_VERSION` (bump when embedding inputs or
  preprocessing change).
- Dimension registry: `EMBEDDING_DIMS` maps known models to native
  dimensions; unknown models must produce the schema dimension (1536).
  Truncating models (Gemini `gemini-embedding-001`) legally return the
  *requested* dimension (1536) instead of their native 768 — validation
  for Gemini embeddings therefore checks `{ expectedDim: EMBEDDING_DIM }`.

## Validation (write path)

`validateVectors` rejects malformed provider output before anything is
stored: vector count must match input count, every vector must have the
expected dimension and finite numbers only. `tryEmbed` advances to the
next configured provider on dimension mismatch instead of giving up, and
returns `{ vectors, provider, model, dim, version, space }` so callers
stamp every chunk with its space. Anthropic has no embeddings API:
configured-provider lists exclude it, and workspaces without
OpenAI/Gemini keys run keyword-only (explicitly reported, never silently
degraded).

## Retrieval rules (read path)

`match_knowledge_chunks` v2 (migration 0009) scores a chunk's vector
**only** when `chunk.embedding_model` equals the query's model;
`embedding_model IS NULL` (unknown space) and mismatched models are
excluded from vector scoring but remain eligible for text (`ts_rank`)
matching. All paths additionally require `doc_version =
knowledge_sources.version` and an active, `ready` source, plus the
caller's workspace (and optional agent scope).

Consequences:

- Switching embedding models never corrupts answers: old-space chunks
  keep serving via keyword until reindexed.
- A query embedded with a new model simply finds no vector matches in
  old-space rows — retrieval falls back to text scoring for them rather
  than comparing meaningless cosines.

## Reindexing

`scripts/reindex-knowledge.mjs` (guarded: `--workspace` + `--confirm`,
`--dry-run` preview) re-embeds chunks that are missing vectors, have the
wrong dimension, or whose recorded `embedding_model` differs from the
current space, stamping `embedding_model`/`embedding_dim` on update.
PostgREST returns vectors as `"[0.1,0.2,…]"` strings; the reindexer
parses both arrays and strings (`embeddingDimOf`). Deterministic
`mockEmbeddings` (hash-seeded) power all offline tests.

## Verification evidence

- Unit: `tests/providers-phase04.test.js` (registry, validation,
  truncating-model case), `tests/indexing-phase04.test.js`
  (string-vector parsing, space staleness), `tests/reindex.test.js`.
- Real PostgreSQL (`scripts/verify-postgres.py`, 94 checks): matching-
  space vectors score; mismatched-space chunks are excluded from vector
  scoring yet still keyword-serve; superseded `doc_version`s never serve.
- Live provider embedding quality remains BLOCKED (no keys in sandbox);
  mock dimensions are pipeline verification only.
