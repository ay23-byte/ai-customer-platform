# Demo Video Script — ResolveAI (60–90 seconds)

Record against a **staging deployment seeded with sample content only**
(no real customer data). Capture app screenshots with
`marketing/capture-screenshots.mjs` first, then screen-record the same
flows. Total runtime target: ~75 seconds.

| Time | Shot | Narration / on-screen text |
|---|---|---|
| 0:00–0:08 | Marketing homepage hero | "ResolveAI — an AI support agent that answers from your own knowledge." |
| 0:08–0:20 | Dashboard → Knowledge: upload sample PDF, status turns `ready` | "Train it on your documents and website — PDFs, Word docs, CSVs, pages." |
| 0:20–0:35 | Widget on a sample storefront: ask refund question; answer appears with citation | "Visitors get instant answers with sources — no typing into the void." |
| 0:35–0:48 | Ask something outside the knowledge → escalation; cut to Inbox ticket with full history | "When it shouldn't guess, it escalates — your team gets the whole conversation as a ticket." |
| 0:48–1:00 | Analytics view; Billing/usage limits view | "See what's resolved vs escalated, and enforce plan limits server-side." |
| 1:00–1:15 | Widget settings: embed snippet copied onto a plain HTML page; widget loads | "One script tag puts it on any site — WordPress, WooCommerce, Shopify, or plain HTML." |
| 1:15–1:30 | Terminal: `npm test` + Postgres harness passing; closing card | "Full source, tests, and Docker packaging included. Pre-revenue codebase — ready for you to launch." |

## Production notes

- Use the disposable demo workspace only; seed documents are samples.
- Show the citation UI and the escalation ticket — these are the product.
- Do not state customer counts, revenue, or performance percentages.
- End card (2s): "ResolveAI — source-code acquisition" + marketplace-neutral
  contact placeholder `[seller contact]`.
- Captions: burn in subtitles for sound-off autoplay in listings.
