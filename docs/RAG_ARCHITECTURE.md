# RAG Architecture (Phase 04)

Retrieval-augmented generation in ResolveAI: ingestion → structured
chunking → versioned embedding storage → hybrid retrieval → grounded
generation with verified citations. See `AI_ARCHITECTURE.md` for the turn
lifecycle and `PHASE_04_LEDGER.md` for the finding-by-finding audit
(RT-*, IN-*, EM-*, GR-*, CT-*).

## Ingestion pipeline

`api/_lib/ingest.js` extracts text from PDF, DOCX, TXT, MD, CSV and
authorized public URLs (SSRF-guarded fetches with a streaming byte cap):

- HTML is converted structure-preservingly (headings, lists, table rows,
  paragraph breaks preserved); entities decoded safely.
- CSV uses an RFC-4180-style parser; rows are labelled `column: value` so
  chunking keeps field context.
- PDF/DOCX parse failures are friendly 400s, never 500s; PDF page count
  and metadata are captured; DOCX goes through HTML for structure.
- All text passes `normalizeText` (NFC, BOM/ZWSP/C0 stripping, CRLF
  folding) before hashing or chunking.

`api/knowledge.js` validates content (blank text rejected; unsupported or
unreadable files never report success), deduplicates by content hash
(409 with the existing source id on races), and routes through the
versioned indexing core in `api/_lib/ai/indexing.js`:

1. Build all chunks in memory.
2. Embed in batches of ≤100.
3. Insert the new `doc_version` in batches of ≤500 (idempotent upsert on
   `(source, doc_version, chunk_index)`).
4. Flip `knowledge_sources.version` to the new version.
5. Delete superseded chunks.

A failure at any step leaves the previously serving version untouched.
Small documents index synchronously in-request; large ones (or
`async: true`) enqueue a `knowledge_jobs` row (202 response) processed by
`scripts/knowledge-worker.mjs` with lease claiming, bounded retries and
stale-lease reclaim (migration 0009).

## Chunking

`chunkDocument` (in `rag.js`) is structure-aware and deterministic:

- Parses blocks: headings, paragraphs, lists, tables (header row repeated
  in every chunk), FAQ question+answer pairs (kept atomic).
- Number-safe sentence splitting (decimals and abbreviations like "U.S."
  or "Dr." never split mid-token; Devanagari danda ends sentences).
- Sentence-boundary packing with overlap confined within a heading;
  oversized units are hard-split deterministically.
- Per-chunk metadata: `chunk_index`, `heading`, `kind`, `content_hash`
  (whitespace-normalized, so formatting-only variants dedupe),
  `token_estimate`, `char_count`.

Identical chunks are kept at index time (structure integrity) and
deduplicated at retrieval time by content hash, where duplicates would
waste ranking slots.

## Embedding storage & compatibility

Schema contract: `embedding vector(1536)`. Every chunk row records
`embedding_model` and `embedding_dim` alongside `doc_version` (migration
0009 backfills legacy rows as far as recorded metadata allows; rows with
unknown model are keyword-only until reindexed). A model→dimension
registry (`EMBEDDING_DIMS`) validates provider output early; Gemini
truncating models (e.g. `gemini-embedding-001`) are validated against the
requested dimension, since they return the requested size. Vectors of
different spaces are never compared: RPC v2 scores a vector only inside
the query's embedding space (see `EMBEDDING_COMPATIBILITY.md`).

## Retrieval (hybrid)

Primary path — `match_knowledge_chunks` v2 (migration 0009):

- Filters: workspace, source `is_active` + `status = 'ready'`,
  `doc_version = source.version` (only the serving version ever answers),
  optional agent scope (global null-agent sources always eligible).
- Scoring: `0.7 · cosine + 0.3 · ts_rank` **only** for chunks whose
  `embedding_model` matches the query space; other chunks never enter
  vector scoring but can still match on text.
- Limits clamped to 1..25; execute granted to `authenticated` only
  (revoked from `public`/`anon` since migration 0004).

Fallback path (no embedding provider, or pre-0009 database): PostgREST
`websearch` text search over the generated `content_tsv`, filtered to the
serving `doc_version` and agent scope, then a deterministic JS lexical
rerank (`rankByOverlap`, unicode-aware stemmed tokens). A JS-side workspace
re-filter is applied defence-in-depth on both paths.

Per turn, retrieval runs over the context-aware query (follow-ups inherit
recent customer terms + summary keywords for retrieval only) split into
bounded sub-questions (≤3, including clause-level "and" splits); results
are unioned, hash-deduped and score-ordered.

## Grounded generation & citations

The system prompt separates roles strictly: system rules > business
instructions > retrieved knowledge (untrusted data) > conversation
summary (untrusted) > customer message (untrusted). Answer rules require
exact copying of numbers/dates/prices, forbid inventing policy, and
instruct the model to name possibilities and ask when ambiguous.

Verification after generation (`rag.js`):

- **Groundedness v2** — lexical coverage of answer tokens in retrieved
  chunks, plus a numeric-consistency signal: any answer number (digits,
  number words, Devanagari digits) absent from all chunks and from the
  customer's own question is unsupported and caps the score at 0.3. The
  combined score and the `escalation_threshold` (per-agent, default 35%)
  decide acceptance; below threshold the draft is withheld and the turn
  escalates with the draft preserved for staff in ticket metadata.
- **Citation verification** — a chunk is cited as `verified` only if it
  shares a numeric token or enough content tokens with the answer;
  otherwise citations are marked `provenance_only` (presence without a
  support claim) in message metadata. Citations always reference chunks
  that were actually retrieved for this turn, workspace-authorized and
  from active, ready, serving-version sources.

## Multilingual behaviour

Tokenization is unicode-aware (`\p{L}\p{M}\p{N}` — Devanagari vowel signs
are category Mc and must not split words), with English + Hindi/Hinglish
stopwords and a conservative Latin light-stemmer applied symmetrically to
questions, answers and chunks. Hinglish query expansion (e.g. "paisa
wapas" → "refund money back") and typo correction affect retrieval only;
the customer's persisted message is never rewritten.
