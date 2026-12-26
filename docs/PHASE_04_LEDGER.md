# Phase 04 Ledger — Production-Grade AI Engine & RAG Architecture

Audit of the AI stack as it stood at `4ff6a7f` (end of Phase 03), every
confirmed finding, its fix, and its acceptance evidence. Live provider/model
quality is **BLOCKED** throughout (no provider keys in this environment);
everything below is verified with deterministic mocks, fixtures, unit tests,
the real-PostgreSQL harness, and the offline evaluation runner. Mock results
are never presented as live model scores.

## 0. Architecture before Phase 04 (summary)

- `providers.js`: hand-rolled OpenAI/Anthropic/Gemini adapters; `fetchWithRetry`
  (2 retries, exponential backoff+jitter — no `Retry-After`, retries timeouts);
  one error type (`ai_provider_error`) with provider body text in the message;
  no response-shape validation; streaming with a single whole-stream timeout.
- `rag.js`: paragraph/sentence chunker (no structure/metadata), lexical-overlap
  groundedness, `match_knowledge_chunks` RPC (0.7·cosine + 0.3·ts_rank) with a
  PostgREST `textSearch` fallback; embeddings validated for dimension only.
- `chat-service.js`: summarize-older + recent-10 history; usage counted after
  generation (race overshoot possible); escalation ticket insert errors swallowed
  while the customer text claims a ticket exists; deltas streamed to the client
  before groundedness verification.
- Ingestion: synchronous in-request (delete-all-chunks then insert), one giant
  embedding call, naive CSV/HTML extraction; no job queue.
- Evals: 14 cases, staging-only runner, no offline scoring.

## 1. Findings register

Severity: **C**ritical (false success / data loss / cross-tenant risk),
**H**igh (wrong answers or silent quality corruption), **M**edium,
**L**ow. Acceptance = how the fix is proven.

### Providers (04.2 / 04.15)
| ID | Sev | Finding | Fix | Acceptance |
|---|---|---|---|---|
| PV-01 | H | Single error type; user-facing messages embed raw provider bodies | `ProviderError` categories (`timeout`, `rate_limited`, `unavailable`, `auth_error`, `invalid_request`, `invalid_response`, `unsupported`, `not_configured`) + retryable/fallback flags; generic safe messages via `safeProviderMessage`; raw detail kept server-side only | `tests/providers-phase04.test.js`: every mocked HTTP failure maps to the right category; handler-facing message contains no provider body |
| PV-02 | M | No `Retry-After` handling; timeouts retried blindly | Honour `Retry-After` (capped 5s) on 429/503 inside bounded retries (max 2) | mock-fetch test |
| PV-03 | H | Empty/malformed completions returned as `''` success | Validate response shape; whitespace-only text → `invalid_response` (fallback-eligible) | mock-fetch tests per provider shape |
| PV-04 | H | Fallback chain retries every provider on every error (incl. bad-request) — excessive AI requests | Continue chain only for fallback-eligible categories | mock tests: 400 stops chain; 500/timeout advances |
| PV-05 | H | SSE parser splits only on `\n\n` — CRLF providers hang/merge events | CRLF/CR-tolerant event framing; missing body → `invalid_response` | unit test with CRLF-framed mock stream |
| PV-06 | M | Stream timeout is whole-stream (long generations abort mid-answer); Anthropic stream `totalTokens` stays 0 | Idle timeout reset per event + overall cap; recompute totals | mock stream with delayed events |
| PV-07 | M | Anthropic/Gemini adapters can send assistant-first conversation (API 400) after history split | Merge leading assistant turns into the first user turn | adapter unit tests |

### Embeddings (04.5)
| ID | Sev | Finding | Fix | Acceptance |
|---|---|---|---|---|
| EM-01 | **C** | Chunk metadata stores provider only — changing the embedding model silently mixes incompatible vector spaces (even at equal dimension) | Store `embedding_model`/`embedding_dim` columns + `embedding_version` metadata on every chunk; retrieval RPC scores vectors only within the query's space; other rows keyword-match only | PG harness: mismatched-model chunk not vector-scored; unit tests for space key |
| EM-02 | H | `tryEmbed` stops at first dimension mismatch; no finite/count validation in `embed()` | Validate count, dimension (per-model registry), finiteness; try next provider on mismatch; return `{provider, model, dim, version}` | mock-fetch tests |
| EM-03 | M | `EMBEDDING_DIM` hardcoded; e.g. Gemini 768-dim model fails late with opaque error | Model→dimension registry with early, explicit errors | unit tests |

### Ingestion & chunking (04.3 / 04.4)
| ID | Sev | Finding | Fix | Acceptance |
|---|---|---|---|---|
| IN-01 | **C** | `indexSource` deletes all chunks, then inserts — any embedding/insert failure destroys previously valid knowledge | Versioned chunk sets (`doc_version`): embed first, insert new version, flip source version, delete old (failure leaves old serving) | fake-db tests + PG harness |
| IN-02 | H | Synchronous indexing in-request; one giant embed call (provider batch caps) and one giant insert | Batched embed (≤100/call) + batched insert (≤500/call); threshold-based async jobs (§04.6) | tests with 250-chunk fixture counting calls |
| IN-03 | H | CSV parser breaks on quoted commas/multiline fields | Real RFC-4180-style parser | fixture tests |
| IN-04 | M | HTML extraction loses headings/lists/tables; numeric entities unhandled | Structure-preserving conversion (headings, lists, table rows, entity decoding) | fixture tests |
| IN-05 | M | PDF/DOCX parse errors surface as 500s; DOCX raw-text loses structure | Friendly 400s; DOCX via HTML; PDF page count/metadata captured | fixture/magic tests |
| IN-06 | M | No unicode normalization (NFC/BOM/ZWSP); hash misses whitespace-variant duplicates | `normalizeText` in ingest+chunk+hash path | unit tests |
| IN-07 | H | Chunker splits decimals/abbreviations, flattens headings, can split FAQ Q from A, no metadata | `chunkDocument`: heading/paragraph/list/table/FAQ-aware blocks, number-safe sentence splitter, deterministic overlap, per-chunk metadata (heading, kind, hash, token estimate, index) | fixture tests: short/long/table/multilingual/malformed |
| IN-08 | M | Empty manual text ingests as "ready" with 0 chunks | Reject blank content at API; zero-chunk indexing is an explicit failure | API-level unit test (fake db) |

### Background processing (04.6)
| ID | Sev | Finding | Fix | Acceptance |
|---|---|---|---|---|
| BG-01 | H | No job queue: interactive requests block on indexing; no retry/recovery/progress | `knowledge_jobs` table + lease-claim RPC + `scripts/knowledge-worker.mjs`; duplicates prevented by partial unique index; stale leases reclaimable; bounded attempts | fake-db orchestration tests; PG harness claim/idempotency checks |
| BG-02 | M | PUT bumps version before indexing (stale chunks served under new version) | Index at target version first, flip after success (with IN-01) | fake-db tests |

### Retrieval (04.7)
| ID | Sev | Finding | Fix | Acceptance |
|---|---|---|---|---|
| RT-01 | **C** | RPC vector-scores any embedding regardless of model space (EM-01) | `match_knowledge_chunks` v2: space-compatible scoring, `doc_version = source.version`, optional agent filter | PG harness incl. cross-model, agent-scope, disabled/failed exclusion |
| RT-02 | H | Keyword fallback ANDs all query words (`plain` tsquery over `a | b` string) and returns unranked rows | `websearch` query + deterministic JS lexical rerank | unit tests on ranking helper |
| RT-03 | M | No duplicate suppression; no agent-scoped filtering | Content-hash dedupe in JS; `p_agent_id` optional RPC filter (null-agent sources always eligible) | unit + harness tests |
| RT-04 | M | Fallback ignores `status='ready'` (serves processing/failed source chunks) | Fallback filters ready sources; RPC already did | unit test |

### Query understanding (04.8)
| ID | Sev | Finding | Fix | Acceptance |
|---|---|---|---|---|
| QU-01 | H | `tokenSet`/tsquery strip non-ASCII — Hindi/Hinglish queries and answers collapse to empty | Unicode-aware tokenization (`\p{L}\p{N}`), Hindi stopwords | unit tests (Devanagari groundedness > 0) |
| QU-02 | M | Follow-ups ("and the price?") retrieve without context | Context-aware retrieval query (recent customer terms + summary keywords appended for retrieval only — persisted question unchanged) | unit tests |
| QU-03 | M | Multi-question messages retrieve as one blob | Bounded sub-question split (≤3), union + dedupe | unit tests |
| QU-04 | L | Common typos/Hinglish terms miss keyword retrieval | Small deterministic correction/synonym glossary for retrieval queries only | unit tests; limits documented |

### Grounded generation, citations, groundedness (04.9–04.11)
| ID | Sev | Finding | Fix | Acceptance |
|---|---|---|---|---|
| GG-01 | H | Prompt doesn't require exact numeric copying or clarification-over-guessing | System-prompt rules: copy numbers/dates exactly; ambiguous → name options + ask | prompt snapshot tests |
| CT-01 | H | Every retrieved chunk cited regardless of support | Citation verification: cite chunks sharing content/numeric tokens with the answer; else provenance-only mode flagged in metadata (never claimed "verified") | unit tests incl. multilingual |
| CT-02 | M | `<knowledge>` breakout via chunk content containing `</knowledge>` | Strip knowledge-tag breakouts from displayed chunk content | unit test |
| GR-01 | **C** | Invented numbers pass lexical groundedness (e.g. "90 days" vs source "30 days") | Numeric-consistency signal: answer numbers absent from chunks ⇒ unsupported; number-words normalized (`three`→3) | unit tests (invented number escalates) |
| GR-02 | H | Single opaque score conflates signals | `groundedness()` returns separate signals (lexical, numeric, citation coverage) + combined score; documented thresholds; never presented as probability | unit tests; docs |

### Conversation memory (04.12)
| ID | Sev | Finding | Fix | Acceptance |
|---|---|---|---|---|
| CM-01 | M | Older history re-summarized on *every* turn once >10 messages (cost grows unboundedly) | Cache summary on `conversations.metadata` with covered-count; reuse/incrementally refresh | unit tests (5/10/20+ turns) |

### Escalation (04.13)
| ID | Sev | Finding | Fix | Acceptance |
|---|---|---|---|---|
| ES-01 | **C** | Customer text claims "I've opened a ticket" even when the ticket insert failed (error swallowed) | Check insert result; on failure answer honestly (no ticket claim), `ticket_id: null`, `escalation.ticket_failed: true`, logged | fake-db turn test with failing ticket insert |
| ES-02 | M | Repeated escalations can mint duplicate tickets | Reuse existing open ticket for the conversation when present | fake-db test |
| ES-03 | L | `wantsHuman` misses Hindi/Hinglish + common phrasings; bare word "human" also matched informational questions ("when is human support available?") | Extended multilingual patterns, then intent-based rewrite found by the eval dataset (request verb + person noun, not bare mentions) | unit tests (informational → false, EN/Hinglish/Hindi requests → true) |

### Streaming (04.14)
| ID | Sev | Finding | Fix | Acceptance |
|---|---|---|---|---|
| ST-01 | **C** | Deltas shown to the customer before groundedness verification + persistence; unsupported drafts flash on screen; displayed ≠ persisted until `done` | Verification-aware buffering: deltas emitted only after grounding passes and persistence succeeds (replayed chunked); unsupported streams emit no answer deltas | mock-stream turn tests (supported vs unsupported) |
| ST-02 | M | Playground (and public `widget.js`) treat stream-end-without-`done` accumulated text as a final answer | Frontend (both surfaces): interrupted stream ⇒ error + retry message, never a presented-as-final answer | component/static regression tests |
| ST-03 | M | Provider stream errors mid-flight leave partial text displayed | Buffering (ST-01) + error event; partial discarded | mock test |

### Usage & accounting (04.17)
| ID | Sev | Finding | Fix | Acceptance |
|---|---|---|---|---|
| US-01 | H | Allowance checked by count, incremented after generation — concurrent turns overshoot the limit | Atomic reservation RPC (`reserve_ai_message`, per-workspace advisory lock): reserve before generation, settle tokens/cost after, release-to-`ai_error` on failure; graceful fallback to count-check pre-0009 | PG harness concurrency check; fake-db unit tests |
| US-02 | M | Summarization + embedding calls never metered; failed provider calls uncounted | Record `summarization`, `embedding`, `ai_error` events (measured tokens where reported, marked `estimated` when derived) | unit tests |
| US-03 | L | `recordUsage` failures only warn (silent metering loss) | Structured observability log on failure (still non-fatal to the turn) | unit test |

### Observability & safety (04.16 / 04.18)
| ID | Sev | Finding | Fix | Acceptance |
|---|---|---|---|---|
| OB-01 | M | No correlation ids; ad-hoc `console.warn`; latencies untracked | `observability.js`: structured JSON events, correlation id threaded into usage/message metadata + API responses; content/secrets never logged | unit test (no content fields) |
| SF-01 | M | Injection patterns narrow; retrieved-chunk flags stored but unused | Wider patterns (incl. tag breakouts, homoglyph-spaced variants); flagged chunks still rendered strictly as data + observability event | adversarial unit tests; residual limits documented |

### Evaluation (04.19 / 04.20)
| ID | Sev | Finding | Fix | Acceptance |
|---|---|---|---|---|
| EV-01 | H | 14 thin cases; runner staging-only, no retrieval/citation/escalation metrics, no offline mode | ≥100-case labelled dataset over a synthetic corpus; runner v2 with deterministic offline mock pipeline + live mode; recall@5/precision, escalation P/R, citation correctness, unsupported rate, latency, per-language breakdown; JSON + human reports with SHA/dataset version/config | dataset integrity tests; mock run executed and reported honestly |

### Verified already-good (kept, regression-covered)
Workspace isolation in SQL + JS re-filter; SSRF-guarded URL ingestion with
redirect re-validation and robots honouring; magic-byte upload checks;
message persistence normalization + idempotency keys; honest 402/503 paths;
summary-as-untrusted-context labelling; RLS/grants (0006/0007).

## 2. BLOCKED (external evidence still required)

- Live provider inference/embedding quality + live eval scores: no
  `OPENAI_*`/`ANTHROPIC_*`/`GEMINI_*` keys in sandbox. Mock-mode results are
  pipeline verification only.
- Hosted Supabase apply of 0006–0009 + real Auth/SMTP/Stripe: no staging
  credentials. Migration 0009 is additive and verified on local PostgreSQL.
- Playwright/browser execution (unchanged from Phase 03): no browser binaries.

## 3. Validation evidence (measured at completion)

Full local validation after `npm ci --ignore-scripts` (HEAD includes
Batches 1–6; CI on PR #4 re-runs the same gates):

| Gate | Result |
|---|---|
| `npm run typecheck` | clean |
| `npm run lint` | 0 errors (171 pre-existing warnings, unchanged from Phase 03) |
| `npm test` | **250/250 tests, 24 files** (157 at Phase 03 baseline; +93 Phase 04) |
| `npm run build` | OK (pre-existing chunk-size warning only) |
| `npm audit --audit-level=high` | 0 vulnerabilities |
| `python3 scripts/check-sql.py` | OK, migrations 0001–0009 |
| `python3 scripts/verify-postgres.py` | **94/94 checks** (79 prior + 15 Phase 04: embedding-space scoring, doc_version/agent scoping, job lease claims, atomic reservations, message idempotency) |
| Mock eval (`scripts/eval-mock.mjs`) | **111/128 pass (0.867)**; retrieval candidate recall 0.964; escalation precision/recall 0.923/0.800; forbidden + isolation violations 0; all THRESHOLDS gates pass |
| Mock benchmarks (`scripts/benchmark-mock.mjs`) | chunking 202KB→201 chunks ~24–35ms; retrieval p95 ~1.8ms (fake DB); 20 concurrent turns 0 failures with per-turn usage settlement; provider-400 categorized + reservation released |

Per-subsystem evidence: providers/embeddings `tests/providers-phase04.test.js`;
chunking/ingestion `tests/rag-phase04.test.js` + `tests/ingest-phase04.test.js`;
indexing/jobs/reservations `tests/indexing-phase04.test.js`; chat lifecycle
(streaming buffering, truthful escalation, summary cache, observability privacy)
`tests/chat-turn-phase04.test.js`; eval dataset/gates `tests/eval-phase04.test.js`;
benchmarks `tests/benchmark-phase04.test.js`. Full narrative:
`docs/AI_EVALUATION_REPORT.md`, `docs/AI_PERFORMANCE_REPORT.md`.

### Task status (04.1–04.22)

Implemented and mock/harness-verified: 04.1 audit (this ledger), 04.2
provider layer, 04.3 ingestion, 04.4 chunking, 04.5 embedding consistency,
04.6 background jobs, 04.7 hybrid retrieval v2, 04.8 query understanding,
04.9 grounded generation, 04.10 citation verification, 04.11 groundedness v2,
04.12 conversation memory, 04.13 escalation engine, 04.14 streaming
reliability, 04.15 provider-failure resilience, 04.16 safety model (residual
limits documented in `docs/AI_SAFETY_MODEL.md`), 04.17 usage accounting,
04.18 observability, 04.19 dataset (128 cases), 04.20 eval framework,
04.21 mock benchmarks, 04.22 regression tests (prior suites preserved).

Still BLOCKED (external, never fabricated): live provider inference/embedding
quality and live eval scores; hosted Supabase apply of 0006–0009 and real
Auth/SMTP/Stripe verification; Playwright/browser execution; Docker build.
