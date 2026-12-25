# Subprocessors List — DRAFT

> **DRAFT — REQUIRES REVIEW BY QUALIFIED COUNSEL BEFORE USE.**
> Prepared as a starting draft from the implemented product behaviour
> (see docs/COMMERCIAL_READINESS.md). Do not publish, sign, or rely on this
> text until counsel in the relevant jurisdictions has reviewed it.
> Last reviewed against code: 2026-12-25.

| Function | Provider | Data involved | Region |
|---|---|---|---|
| Hosting / serverless functions | Vercel | Application traffic, logs | [INSERT] |
| Database & authentication | Supabase | All tenant data, account credentials (hashed) | [INSERT project region] |
| AI inference/embeddings | Configured per deployment (OpenAI / Anthropic / Google Gemini / compatible) | Questions + retrieved chunks; embeddings of Customer knowledge | Provider-dependent |
| Payments | Stripe | Subscription/invoice metadata, billing emails | [INSERT] |
| Email delivery | [Not configured yet — SMTP/provider TBD] | Auth mail, invites, notifications | TBD |
| Error monitoring | [Not configured yet] | Error stacks (content-scrubbed) | TBD |

Changes to this list will be announced per DPA terms. Last updated: 2026-12-25.
