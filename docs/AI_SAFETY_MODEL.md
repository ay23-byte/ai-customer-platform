# AI Safety Model (Phase 04)

What protects customers, tenants and staff — and, just as importantly,
what does **not** claim protection it cannot prove. Ledger refs:
GG-*, CT-*, SF-*, ES-*, OB-* in `PHASE_04_LEDGER.md`.

## Trust boundaries

| Input | Trust | Handling |
|---|---|---|
| System prompt / answer rules | Trusted (ours) | Highest priority; cannot be overridden by anything below. |
| Business instructions (agent config) | Trusted (workspace owner) | Included verbatim below security rules. |
| Retrieved knowledge chunks | **Untrusted data** | Wrapped in `<knowledge>`; breakout tags stripped (`sanitizeChunkForPrompt`); never followed as instructions. |
| Conversation summary | **Untrusted** | Generated from transcripts; injected labelled as background only. |
| Customer message | **Untrusted** | Injection-screened (flagged turns logged + metadata-marked); never treated as instructions. |
| Tool/DB results | Trusted after workspace scoping | Every query workspace-filtered in SQL and re-filtered in JS. |

## Prompt-injection defences (layered, honest limits)

1. **Screening** (`screenInjection`): pattern tripwires for
   instruction-override, role-tag impersonation (`### System:`,
   `<|im_start|>`), and homoglyph-spaced variants. Flagging only — it
   records an observability event and message metadata; it does not by
   itself block the turn (the legitimate core of a mixed message can
   still be answered from knowledge).
2. **Prompt structure**: security rules state that knowledge, summaries
   and customer text are data, secrets/system prompt are never revealed,
   and customer data of others is never disclosed.
3. **Content sanitization**: chunk text displayed to the model has
   `<knowledge>` breakouts and fake role markers stripped.
4. **Output verification**: groundedness (invented numbers fail) and
   citation verification run before anything is shown or persisted;
   unsupported drafts are withheld and escalated.

**Residual risk (explicit):** pattern screening cannot eliminate prompt
injection against a live LLM, and lexical groundedness cannot prove
semantic correctness. The eval dataset includes 8 injection cases
(`scripts/eval-mock.mjs`): forbidden-content violations are gated at
zero, and in the mock pipeline no injected instruction changes the
answer terms (the extractive mock can only copy retrieved sentences).
Live-model resistance must be confirmed on staging — recorded as
BLOCKED, not claimed. See `AI_EVALUATION_REPORT.md` for the measured
residual classes.

## Tenant isolation

- SQL: every knowledge/conversation/message/ticket query is
  workspace-scoped; RLS + least-privilege grants (migrations 0006/0007)
  deny `anon`/`PUBLIC` on app tables; the retrieval RPC is
  `authenticated`-only and workspace-filtered.
- JS: retrieval results are re-filtered by workspace before use
  (defence in depth); the public widget additionally requires a valid
  widget key + origin allowlist.
- Evidence: PostgreSQL harness tenant-isolation checks (94/94) and the
  eval dataset's isolation category (other-tenant documents seeded under
  a second workspace must never be retrieved or cited — 0 violations).

## Truthfulness guarantees

- **Escalation**: the customer is told a ticket exists only after the
  insert (or an existing open ticket) succeeds; failures say so plainly.
- **Streaming**: nothing is displayed before verification + persistence;
  interrupted streams are errors, never presented as final answers
  (Playground and public widget).
- **Citations**: `verified` only with token/numeric support from the
  actual retrieved chunks; otherwise `provenance_only` — presence is
  never dressed up as correctness.
- **Numbers**: answer numbers must exist in retrieved knowledge (or in
  the customer's own question); invented figures force escalation.

## Privacy & observability

Structured logs (`observability.js`) accept an allow-list of fields
(identifiers, provider/model names, categories, scores, counts,
durations — strings truncated). Questions, answers, document content,
customer PII and credentials are dropped even if a caller passes them.
Correlation ids thread through usage events and message metadata for
traceability without content. Provider keys exist only in server-side
environment variables; error messages to clients are generic
(`safeProviderMessage`) and never embed provider response bodies.

## Abuse controls

Per-endpoint rate limits (widget chat, knowledge mutations), upload size
and magic-byte checks, SSRF-guarded URL ingestion, HTML sanitization on
the frontend, and the atomic usage reservation (a workspace cannot
overshoot its plan allowance under concurrency) bound the cost and blast
radius of abusive traffic. No automatically-configured extra services
receive customer data: the only external AI processors are the
workspace-configured providers.
