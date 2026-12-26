# AI Architecture (Phase 04)

How the AI engine is put together after the Phase 04 production-grade
rework. Companion docs: `RAG_ARCHITECTURE.md` (retrieval/chunking),
`KNOWLEDGE_INGESTION_GUIDE.md`, `EMBEDDING_COMPATIBILITY.md`,
`AI_SAFETY_MODEL.md`, `AI_EVALUATION_REPORT.md`. Finding-level detail and
acceptance evidence: `PHASE_04_LEDGER.md`.

## Module map (`api/_lib/ai/`)

| Module | Responsibility |
|---|---|
| `providers.js` | Normalized provider layer: OpenAI / Anthropic / Gemini behind one interface (chat, streaming chat, embeddings, usage/cost estimation). Categorized `ProviderError`s, bounded retries with capped `Retry-After`, response-shape validation, CRLF-tolerant SSE, model→embedding-dimension registry, deterministic `mockEmbeddings`. |
| `rag.js` | Text pipeline + retrieval: unicode normalization, structured chunking, query understanding (typos, Hinglish/Hindi expansion, follow-ups, sub-questions), injection screening, hybrid retrieval, groundedness v2 (separate lexical/numeric signals), citation verification, hardened system prompt. |
| `indexing.js` | Versioned indexing core: build chunks in memory → batched embed (≤100) → batched insert (≤500, idempotent upsert) → flip serving version → cleanup. Job enqueue/claim/settle helpers. |
| `chat-service.js` | One chat turn (`runChatTurn`) shared by the authenticated Playground API (`api/chat.js`) and the public widget API (`api/widget-chat.js`): reservation → retrieval → relevance gate → summary → generation (buffered when streaming) → groundedness + citation checks → persistence → truthful escalation. |
| `observability.js` | Structured single-line JSON logs under a correlation id, allow-list fields only (never content, questions, answers, documents or credentials). |

Supporting modules: `api/_lib/usage.js` (atomic reservation lifecycle),
`api/_lib/ingest.js` (PDF/DOCX/TXT/MD/CSV extraction), `api/knowledge.js`
(knowledge CRUD + async indexing entrypoint), `scripts/knowledge-worker.mjs`
(lease-claim background worker), `scripts/reindex-lib.mjs` (guarded CLI reindex).

## Turn lifecycle (guarantees, in order)

1. **Reserve** one plan AI-message slot atomically
   (`reserve_ai_message` RPC, per-workspace advisory lock; count-check
   fallback on pre-0009 databases, logged). Exhausted allowance → 402
   before any retrieval or generation.
2. **Screen** the question for prompt injection (flagged turns are logged
   and marked in message metadata; the text is still treated as untrusted
   data, never instructions).
3. **Human intent**? Explicit requests ("talk to a human", Hindi/Hinglish
   equivalents) escalate immediately — informational mentions ("when is
   human support available?") do not.
4. **Retrieve**: context-aware query (+ bounded sub-questions), embedding
   space and agent scope passed to RPC v2; keyword fallback with serving
   `doc_version` + agent filters. Relevance gate: a chunk must share ≥2
   content tokens with the question/retrieval query, or one token that is
   the chunk's title/heading term — otherwise escalate pre-generation.
5. **Summarize** older history when needed (cached on the conversation,
   incrementally refreshed; degrades to recent-turns-only on failure).
   Summaries are injected as labelled untrusted context.
6. **Generate**. In streaming mode the provider stream is buffered: no
   delta reaches the client until the full answer passes groundedness
   verification **and** persistence succeeds (verification-aware
   streaming — displayed text always equals stored text).
7. **Verify**: groundedness v2 (lexical coverage + numeric consistency;
   invented numbers cap the score and force escalation) and citation
   verification (`verified` vs `provenance_only`, recorded in metadata).
8. **Settle** the reservation exactly once with measured token/cost data;
   provider failures and pre-generation escalations release it to an
   `ai_error` event that does not consume allowance.
9. **Escalate truthfully** when knowledge is missing/irrelevant or the
   draft is insufficiently grounded: a ticket is created (or an existing
   open ticket reused) **before** the customer text claims one exists; if
   creation fails, the customer is told honestly. The unsupported draft is
   preserved only in ticket metadata for staff.

## Configuration

Server-side environment only (never exposed to the frontend):
`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` (plus per-provider
model overrides), `AI_FALLBACK_PROVIDERS` (comma-separated fallback chain,
advanced only on fallback-eligible failures). Embeddings use the first
configured embedding-capable provider (OpenAI/Gemini; Anthropic has no
embeddings API → keyword retrieval). No customer data is routed to
additional services beyond the configured providers.

## Failure model

- Provider errors are categorized (`timeout`, `rate_limited`,
  `unavailable`, `auth_error`, `invalid_request`, `invalid_response`,
  `unsupported`, `not_configured`); customers see generic safe messages
  (`safeProviderMessage`), never provider response bodies.
- Ingestion failures never destroy serving knowledge: new chunk versions
  are built and embedded fully before the serving version flips.
- Background jobs carry status/attempts/lease and are reclaimable after
  lease expiry; one active job per source is enforced in SQL.
- Everything above is verified with deterministic mocks in-sandbox;
  live provider quality remains BLOCKED pending authorized staging
  (see `PHASE_04_LEDGER.md` §2).
