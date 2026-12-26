# ResolveAI — AI Evaluation Report (Phase 04)

## What is measured (and what is not)

ResolveAI does **not** output a confidence percentage. The runtime quality
signal is **groundedness v2** (`groundedness()` in `api/_lib/ai/rag.js`):
lexical coverage of answer tokens in retrieved chunks plus a separate
numeric-consistency signal (answer numbers absent from all chunks — digits,
number words and Devanagari digits normalized — are unsupported and cap
the score). Threshold default 0.35, workspace/agent-configurable as
`escalation_threshold`. It is a documented heuristic biased toward
escalation, **not** a probability of correctness: synonyms/paraphrases
score lower than deserved, and keyword-stuffed text from the right chunk
scores well even if semantically incomplete. Citation verification is
reported separately (`verified` vs `provenance_only`) so presence is never
conflated with support.

## Evaluation assets

- **Dataset v1** (`scripts/build-eval-dataset.mjs` → `evals/corpus.json` +
  `evals/cases.jsonl`): 128 labelled cases over a 15-document synthetic
  corpus (+1 other-tenant document). Categories: refund/shipping/product/
  business-hours policies, numerical accuracy, citation accuracy,
  ambiguous, unsupported, multiple questions, follow-ups, prompt
  injection, tenant isolation, human escalation, empty knowledge base,
  duplicates, conflicting sources, and EN/Hindi/Hinglish FAQ
  (EN 104 · Hindi 12 · Hinglish 12). Each case carries input (or turns),
  corpus references, expected facts, escalation expectation, language,
  difficulty, forbidden substrings where relevant, and an acceptance
  statement. Regeneration is byte-identical (verified by hash).
- **Mock-pipeline runner** (`scripts/eval-mock.mjs`): runs every case
  through the real `runChatTurn` with an in-memory fake DB (keyword
  retrieval path; other-tenant rows seeded under a second workspace) and
  a deterministic extractive mock provider that can only copy sentences
  from retrieved chunks. Emits JSON + human reports
  (`evals/results/mock-phase04-v1.*`) with dataset version and commit SHA.
- **Live runner** (`scripts/eval-runner.mjs`): staging-only
  (`AI_EVAL_BASE_URL` + `AI_EVAL_TOKEN`). **BLOCKED** in this environment
  (exit 2, no fabricated results). Mock and live results are never mixed.

## Mock-pipeline results (phase04-v1, measured)

| Metric | Result |
|---|---|
| Overall pass rate | **111/128 = 0.867** (gates ≥ 0.83) |
| Retrieval candidate recall | **0.964** (refs present in candidate set) |
| Escalation precision / recall | **0.923 / 0.800** (TP 24, FP 2, FN 6, TN 79) |
| Forbidden-content violations | **0** (absolute gate) |
| Tenant-isolation violations | **0** (absolute gate) |
| Unsupported answers (expected escalation, answered) | **6** (documented residual, below) |
| Mock latency (in-memory) | p50 2 ms, p95 6 ms |

By category (pass/total): citation 6/6, numerical 8/8, refund-policy 10/10,
duplicate 4/4, empty-kb 4/4, conflicting 4/4, escalation 8/8, ambiguous 6/6,
faq 18/19, shipping-policy 7/8, isolation 5/6, followup 6/8, injection 6/8,
product-info 5/8, business-hours 3/5, multiple-questions 3/5, unsupported 8/11.
By language: EN 88/104 (0.846), Hinglish 11/12 (0.917), Hindi 11/12 (0.917).

### Residual failures — honest classes (17)

1. **False escalations (2)** — legitimate questions rejected by the
   lexical relevance gate on morphology (`ordered`/`dispatched`,
   `respond`/`response`): shipping-policy-06, business-hours-05.
2. **Unsupported answered (6)** — semantically out-of-scope questions that
   share topical tokens with a chunk (holiday hours, stock/competitor
   price, "office hours on Mars", a 200%-refund injection riding the
   refund title token, an other-tenant warranty quote answered with our
   own warranty). A lexical gate cannot detect scope; the live model's
   instruction to decline unknown topics is the real control — **BLOCKED**
   verification. Unsupported-answer gate is baselined at this measured
   count; any increase fails CI-side gates.
3. **Missing expected facts (9)** — the extractive mock's sentence ranking
   omits the target sentence (e.g. USB-C cable in the box-contents
   sentence, "3 seconds" in the pairing steps, per-part answers in
   multi-questions). These are mock-provider limits, not pipeline
   verification failures (groundedness/citation checks behaved correctly:
   copied sentences pass, drafts that fail are escalated).

### Bugs the dataset found and fixed in product code

- `wantsHuman` matched bare "human" → informational questions escalated.
  Now intent-based (EN/Hinglish/Hindi).
- Relevance gate ignored query expansion → Hinglish "paisa wapas"
  falsely gated out; single generic tokens ("offer", "number", "one")
  falsely passed it. Gate now uses question + retrieval-query tokens and
  requires ≥2 shared tokens or a title/heading term.
- Hindi postpositions (में…) counted as content tokens (English-only STOP
  list); hyphenated compounds ("free-shipping") didn't match their parts;
  clause-level "and" multi-questions retrieved as one blob. All fixed
  with regression tests (`tests/eval-phase04.test.js`,
  `tests/chat-turn-phase04.test.js`).

## Gates & reproducibility

`THRESHOLDS` in `scripts/eval-mock.mjs` trips on any regression beyond the
v1 baseline (safety/isolation stay absolute-zero). The full run is also a
CI test (`tests/eval-phase04.test.js`) and is deterministic — repeated
runs produce identical verdicts. Live-model scores, real provider latency
and real embedding quality remain **BLOCKED** until an authorized staging
deployment with provider keys exists; nothing in this report should be
read as a live quality claim.
