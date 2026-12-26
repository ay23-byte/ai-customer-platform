# Operating Cost Model — ResolveAI (Phase 08.17)

Transparent, formula-driven cost model for a buyer planning to run the
product. **No current vendor pricing is asserted** (prices change; verify
at purchase time). Variables are labelled; illustrative scenarios use
explicit placeholder ranges, not live quotes. No profitability or revenue
claim is made anywhere in this document.

## Cost categories

| Category | Mandatory? | Pricing driver (variable) |
|---|---|---|
| Application hosting | Yes | `H_app` $/mo — serverless requests/GB-seconds (Vercel-class) **or** container VM |
| Database + Auth hosting | Yes | `H_db` $/mo — Supabase-class project tier (compute/storage/bandwidth) |
| AI inference (chat) | Yes for live answers | `P_in` + `P_out` $ per 1K tokens (provider/model dependent; product ships per-provider price hooks via `AI_PRICE_PER_1K_JSON`) |
| Embeddings | Yes for knowledge indexing/search | `P_emb` $ per 1K tokens (small vs chat models) |
| Background workers | Small | `H_work` $/mo — usually bundled with app hosting; standalone worker host for self-hosted |
| File storage | Small | `H_store` $/GB-mo (knowledge uploads; plan caps 25MB–2GB per workspace in `api/_lib/billing.js`) |
| Email delivery | Optional | `P_email` $/1K mails (SMTP provider) — only if email features enabled |
| Monitoring/logging | Optional | `H_mon` $/mo (platform built-ins often $0 tier) |
| Domain | Optional | `H_dom` $/yr |
| Backups | Small | `H_bkp` $/mo (platform PITR/snapshots; pg_dump archival ≈ storage cost) |
| Optional integrations | Optional | per-provider terms (Slack/WhatsApp/marketplaces) — buyer contracts |

## Illustrative workloads (messages = AI answers + escalations handled)

| Scenario | AI messages/mo | Knowledge docs | Team seats | Dominant costs |
|---|---|---|---|---|
| S — Small pilot | 500 (Starter allowance) | ~50 | 2–3 | `H_db` + `H_app` at entry tiers; inference `500 × avg_tokens × P` |
| M — Small business | 3,000 (Professional) | ~300 | ≤10 | + embeddings for ongoing ingestion; possible worker host |
| L — Growing business | 10,000 (Business) | ~1,500 | ≤25 | inference is the swing factor; storage `H_store` grows with corpus |
| XL — Larger support load | 50,000+ (beyond top plan: custom) | ~5,000+ | 25+ | inference + DB compute; consider dedicated capacity + load testing on staging |

## Formulas (plug in current vendor quotes at purchase time)

```
Monthly inference ≈ messages × (avg_prompt_tokens × P_in + avg_completion_tokens × P_out) / 1000
Monthly embeddings ≈ ingested_tokens × P_emb / 1000 + messages × query_tokens × P_emb / 1000
Monthly total ≈ H_app + H_db + H_work + H_store×GB + H_bkp + H_mon + inference + embeddings (+ email if enabled)
```

Worked placeholder example (illustrative variables only — replace with
your quotes): at 3,000 msgs/mo, 800 prompt + 200 completion tokens,
`P_in=$0.005/1K`, `P_out=$0.015/1K` →
inference ≈ 3000 × (0.8×0.005 + 0.2×0.015) = 3000 × $0.007 = **$21/mo**,
plus hosting tiers `H_app + H_db` at your chosen vendor's entry prices.
Embedding/query costs at typical `P_emb` are usually an order smaller —
measure with the product's own usage metering (`usage_events`,
Analytics estimated-cost column driven by `AI_PRICE_PER_1K_JSON`).

## Notes

- The app **degrades honestly** without paid extras: no AI key → chat
  returns `503 ai_provider_not_configured`; no Stripe keys → billing
  reports unconfigured; demo mode runs with zero provider spend.
- Plan prices in the product catalogue (Trial $0 / Starter $19 /
  Professional $49 / Business $99 per month, `api/_lib/billing.js`) are
  the *seller-facing list prices configured in code*, not a market
  valuation; a buyer may reprice freely.
- Verify every variable against the vendor's current pricing page at
  acquisition/planning time; this document intentionally freezes none.
