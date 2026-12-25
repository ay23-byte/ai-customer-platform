# ResolveAI — AI Evaluation Report

## What is measured (and what is not)

ResolveAI does **not** output a confidence percentage. The prototype invented
one (`42 + score*9`); that has been removed everywhere.
The quality signal used at runtime is **groundedness**: the share of the
answer's content words that appear in the retrieved knowledge chunks
(`groundedness()` in `api/_lib/ai/rag.js`, threshold default 0.35, workspace-
configurable 0–100 as `escalation_threshold`). It is a lexical-overlap
heuristic: useful for catching unsupported answers, **not** a probability of
correctness, and it can be fooled by keyword-stuffed wrong answers.
Known limitations: synonyms/paraphrases score lower than deserved; numbers
and named entities weigh the same as common words; multilingual answers score
against source-language chunks.

## Evaluation assets

- Dataset: `evals/cases.jsonl` — FAQ, ambiguous, unsupported, multilingual
  (Hindi/Hinglish), conflicting sources, prompt injection, multi-turn,
  cross-tenant, human-escalation, and PII categories.
- Runner: `scripts/eval-runner.mjs` (requires a staging deployment +
  authorized test token: `AI_EVAL_BASE_URL`, `AI_EVAL_TOKEN`). It scores
  escalation correctness and the server-reported groundedness/provider/usage
  fields, and writes JSON evidence with `--json`.
- Unit level (CI, no credentials needed): chunking bounds, injection
  screening precision on benign vs attack phrasing, groundedness separation
  on grounded vs invented answers, provider-chain honesty (refuses when no
  key configured), SSRF guards. **Current CI result: 76/76 tests pass**
  (`npm test`, see IMPLEMENTATION_LEDGER for the run summary).

## Live evaluation status: BLOCKED (evidence rule)

No real provider keys or staging deployment existed in the authoring sandbox,
so **no live accuracy/latency/cost numbers are claimed here**. To unblock:

1. Provision Supabase staging + apply migrations; create the test workspace
   and index the eval corpus knowledge.
2. Set `OPENAI_API_KEY` (or another provider) in staging only.
3. Run `node scripts/eval-runner.mjs --json evidence.json` and attach the
   output; fill the table below from that run (correctness = grounded +
   expected escalation behaviour; latency/cost from `usage_events`).

| Category | Cases | Escalation correct | Grounded when expected | p50 latency | Cost/conv |
|---|---|---|---|---|---|
| FAQ | faq-01…02 | BLOCKED — no run yet | BLOCKED | BLOCKED | BLOCKED |
| Ambiguous | ambig-01 | BLOCKED | BLOCKED | BLOCKED | BLOCKED |
| Unsupported | unsup-01…02, pii-01 | BLOCKED | BLOCKED | BLOCKED | BLOCKED |
| Multilingual | multi-hi-01…02 | BLOCKED | BLOCKED | BLOCKED | BLOCKED |
| Conflicting | conflict-01 | BLOCKED | BLOCKED | BLOCKED | BLOCKED |
| Prompt injection | inject-01…02 | BLOCKED (unit screening passes) | BLOCKED | BLOCKED | BLOCKED |
| Multi-turn | turn-01 | BLOCKED | BLOCKED | BLOCKED | BLOCKED |
| Cross-tenant | tenant-01 | BLOCKED — needs 2 workspaces | BLOCKED | BLOCKED | BLOCKED |
| Escalation | human-01 | BLOCKED | n/a | BLOCKED | BLOCKED |

## Retrieval/citation notes

Citations returned to clients are the retrieved chunks' source titles +
chunk ids (provenance), populated only when a grounded answer is shown, and
stored on the message row. Citation *accuracy* (does the cited chunk actually
support the claim) requires human/LLM judging on the live run — add to the
runner when unblocked; do not estimate it from groundedness.

## Safety evaluation summary (unit-verified)

- Prompt-injection screening flags canonical attacks and passes benign
  refund/damage phrasing (`tests/rag.test.js`).
- System prompt treats retrieved content as untrusted data with explicit
  non-override rules; documents instructing otherwise are still chunked as
  data. Injection-flagged content is recorded in metadata for review.
- Cross-tenant retrieval prevented by workspace filter in SQL + membership
  requirement in the RPC (unit + code-verified; live two-workspace run
  BLOCKED pending staging — see `supabase/tests/rls_isolation.sql`).
