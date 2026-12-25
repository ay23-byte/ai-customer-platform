# ResolveAI — Cost Analysis & Unit Economics

All prices below are **planning estimates** to validate before enabling live
pricing. No paid services were used to produce this document.

## Per-conversation AI cost model

A typical support turn: ~1,500 prompt tokens (system prompt + 5 retrieved
chunks + history) and ~200 completion tokens; embedding the question ~20
tokens; ingesting a document amortizes to a few hundred tokens per use.

List-price estimates (override in env via `AI_PRICE_PER_1K_JSON`):

| Provider/model | $/1K in | $/1K out | Est. cost per AI turn |
|---|---|---|---|
| OpenAI gpt-4o-mini | 0.00015 | 0.0006 | ≈ $0.00035 |
| Anthropic claude-3-5-haiku | 0.0008 | 0.004 | ≈ $0.0020 |
| Gemini 2.0 Flash | 0.0001 | 0.0004 | ≈ $0.00023 |

Embeddings (`text-embedding-3-small`, $0.02/1M tokens): a 1,000-chunk corpus
≈ 300K tokens ≈ $0.006 one-time — negligible vs chat.

**Rule of thumb:** 1,000 AI messages ≈ $0.25–$2.00 LLM cost depending on
provider/model and context size. The system records actual
`prompt_tokens`, `completion_tokens` and `estimated_cost_usd` per turn
(`usage_events`), so operators can replace estimates with measured costs.

## Plan economics (provisional catalogue)

| Plan | Price | Included msgs | Worst-case LLM cost* | Gross margin before infra |
|---|---|---|---|---|
| Starter | $19 | 500 | ~$1.00 (Haiku) / $0.18 (4o-mini) | ≥ 95% |
| Professional | $49 | 3,000 | ~$6.00 / $1.05 | ≥ 88% |
| Business | $99 | 10,000 | ~$20.00 / $3.50 | ≥ 80% |

\* at the per-turn estimates above, assuming every message is grounded and
answered (escalations cost no completion where gated pre-generation — note
groundedness is checked *after* generation, so escalated turns still consumed
a completion; no-chunk and human-request turns skip generation entirely).

Stripe fees (~2.9% + $0.30/subscription) are small at these price points.

## Other infrastructure (per environment, indicative)

- Supabase: free tier for dev/pilot (2 projects, 500 MB DB, pauses when idle);
  Pro ~$25/mo at production scale.
- Vercel: Hobby free for prototypes; Pro ~$20/mo for commercial use.
- Email: Supabase built-in SMTP has low limits — transactional provider
  (SES/Postmark/Resend) typically $0–$$ at pilot volume.
- Storage/bandwidth: knowledge files are stored as text in Postgres (no
  object storage yet) — DB size is the main cost driver; monitor
  `knowledge_sources.content` growth.

## Cost controls in place

- Hard monthly AI-message allowance per plan, enforced **before** provider
  calls (`402` beyond plan; no silent overage billing).
- Per-user/IP/widget rate limits; provider timeouts; bounded retries.
- Cost fields on every `usage_events` row → Analytics shows period token
  spend; Billing page shows message consumption vs allowance.
- Recommended operator alerts (not yet automated): email when a workspace
  crosses 80% of allowance; provider spend caps set in provider dashboards.

## Pricing decision required before launch

Confirm with measured staging costs (AI_EVALUATION_REPORT run): true
tokens/turn distribution, escalation rate (turns that paid for generation but
escalated), and support time per tenant. Until then the $19/$49/$99 catalogue
stays provisional and Stripe live mode stays disabled.
