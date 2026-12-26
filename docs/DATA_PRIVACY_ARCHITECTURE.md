# Data Privacy Architecture (Phase 06.19)

What data exists, where it flows, and which controls apply. Retention
periods: DATA_RETENTION_POLICY.md. This document describes the shipped
code; operator-configured providers are listed as subprocessors.

## Data categories

| Category | Examples | Sensitivity |
|---|---|---|
| Account identity | email, display name, avatar URL, preferences JSON | personal |
| Workspace content | agent prompts/config, bot settings, widget config | confidential (business) |
| Knowledge base | uploaded document text (≤10 MB files), fetched website text, FAQ/text entries, chunks + embeddings | operator-supplied; may contain personal data |
| Visitor interactions | conversations, messages, `visitor_id`, customer name/email captured by widget leads | personal — collected on customer sites |
| AI operations | usage events (token counts, est. cost), `ai_events` observability (correlation ids, categories — not message bodies) | operational |
| Billing | Stripe customer/subscription/invoice ids, plan, hosted-invoice URLs | financial metadata; **no card numbers** (hosted checkout) |
| Integrations | encrypted connector credentials, webhook endpoint URLs/secrets, delivery attempt ledgers, inbound event payloads, email delivery bodies (stored render), sync cursors/runs | confidential; credentials encrypted at rest |
| Security | audit logs (actor, action, target ids, IP **hash**), invite token hashes, API-key hashes | security-sensitive |

## Flows

- **Visitor → widget chat**: messages + optional name/email lead fields are
  stored as conversations/messages in the widget's workspace. Continuations
  are bound to the original `visitor_id` (SEC/AUDIT-verified in `api/widget-chat.js`).
- **Workspace → AI provider**: when (and only when) an operator configures
  a provider key, prompts containing conversation content + retrieved
  chunks are sent to that provider. Providers are workspace/operator
  choices — the operator's privacy notice must name them. With no key
  configured the chat path returns an honest 503 (no mock answers).
- **Knowledge ingestion**: admin-uploaded files (extension + magic-byte
  checked, extraction-capped SEC-06) and SSRF-guarded fetched URLs become
  chunks/embeddings; injection screening metadata is stored, raw files are
  not retained as blobs.
- **Email**: transport is **mock** until an operator configures and verifies
  a real one — deliveries are stored (including the rendered body needed
  for audit/replay) but nothing is sent. Status UI never claims otherwise.
- **Payments**: Stripe-hosted checkout/portal; browser requests can never
  set plan or paid state (410 on PUT/DELETE); only signature-verified
  Stripe webhooks mutate billing tables. Event metadata carries
  `workspace_id` + plan only.
- **Exports**: workspace owners/admins download a JSON export
  (`POST /api/me` action=export, 5/hr). Secret-bearing tables (API-key
  hashes, webhook secrets, invite hashes) and the global webhook ledger
  are excluded; knowledge chunks export without embedding vectors.
- **Deletion**: account deletion cascades via Supabase Auth admin (refused
  while sole owner of a workspace); workspace deletion requires the owner
  to echo the exact workspace name; archived workspaces soft-delete.

## Controls

- Tenant isolation: TENANT_ISOLATION_REPORT.md (RLS + filters + hashed,
  scoped credentials everywhere).
- Audit minimization: metadata carries ids/enum outcomes only — never
  message bodies, secrets, tokens, or payment data (`api/_lib/audit.js`);
  client IPs are hashed before storage.
- Encryption: connector credentials AES-256-GCM at rest, fail-closed
  (SECRET_MANAGEMENT.md); TLS at the platform edge in production.
- Data-subject operations: profile/workspace export, account deletion,
  member removal — all permission-gated and audit-logged.

## Subprocessors (operator-configured)

Supabase (database + auth), the platform host (Vercel or operator server),
Stripe (billing), the configured AI provider(s), and any connector
platforms an operator connects (Slack, Shopify, WooCommerce, WordPress,
WhatsApp/Meta, generic webhooks). No analytics trackers are shipped in the
frontend.

## Honest limitations

- The sandbox has no live SMTP/Stripe/AI/connector credentials: email is
  mock, AI answers require operator keys, and connector statuses cap at
  `configured_unverified` until an operator-run test passes (Phase 05).
- Retention enforcement is partly operational (see DATA_RETENTION_POLICY.md
  "enforced vs runbook" column) — buyers must align it with their own
  regulatory duties before marketing to regulated tenants.
