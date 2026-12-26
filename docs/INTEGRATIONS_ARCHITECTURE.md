# Integrations Architecture (Phase 05)

How third parties connect to ResolveAI: connector registry, the reliable
event outbox, signed outbound webhooks, the secure incoming-webhook
receiver, the unified omnichannel inbox, the sync engine, and credential
security. Companion docs: `REST_API_REFERENCE.md`, `WEBHOOKS_GUIDE.md`,
`WIDGET_INSTALLATION_GUIDE.md`. The audit that produced this architecture
is `PHASE_05_LEDGER.md`.

## Honest-status rule (applies everywhere)

A connector's displayed status is **computed per workspace** from stored
evidence: a connection row, its last connection-test result, sync runs,
and delivery records. Saving credentials yields `configured_unverified`,
never "connected". Only a passed connection test yields
`connected_verified`. Statuses: `not_implemented`, `not_configured`,
`configured_unverified`, `connected_verified`, `degraded`,
`synchronizing`, `failed`, `disconnected`. The dashboard
(`src/components/Integrations.tsx`) only renders what `GET /api/integrations`
computes.

## Connector registry (`api/_lib/integrations/registry.js`)

`defineConnector({ type, name, category, description, implemented,
capabilities, configFields, credentialFields, requiredScopes, docs,
testConnection?, syncPage?, applyItem?, verifyIncoming?, verifySetup?,
handleIncoming?, notify? })`. Importing
`api/_lib/integrations/connectors/index.js` registers the shipped set:
`website`, `generic`, `email`, `slack`, `shopify`, `woocommerce`,
`wordpress`, `whatsapp`. Capabilities are explicit per connector — a
configuration form never implies a capability that isn't listed.

## Event outbox (`events.js`, `event_outbox` table)

Business mutations (tickets, conversations, messages, agents, knowledge,
REST creates, omnichannel ingest, knowledge worker) append a bounded,
secret-redacted snapshot via `publishEvent()`/`emitEvent()` in the same
request. Payloads contain ids, enums and short titles only — never message
bodies, customer emails, or secrets. `idempotency_key` is unique per
workspace (migration 0010), so re-emission dedupes instead of duplicating
webhook traffic. Event types: `conversation.created/updated/resolved/
escalated`, `message.created`, `ticket.created/updated/assigned/resolved`,
`knowledge.created/indexed/failed`, `agent.created/updated`,
`integration.connected/disconnected`.

## Outbound delivery (`delivery.js`)

`dispatchEvent()` fans an outbox row out to subscribed active endpoints
(one `webhook_deliveries` row per endpoint+event, unique-indexed) and
attempts signed POSTs immediately; `scripts/integrations-worker.mjs`
drains due retries when no request traffic does (cron/`--once` works).
Each attempt: SSRF validation (https-only, no embedded credentials,
non-public hosts/IPs rejected pre- and post-resolution), 10s timeout,
`redirect: error`, HMAC-SHA256 signature header
`X-ResolveAI-Signature: t=<unix>,v1=<hmac(t + "." + rawBody)>`. Failures
retry with bounded exponential backoff (1s→60s cap, honors `Retry-After`,
max 5 attempts → `dead`). Dashboard: delivery ledger per endpoint +
manual retry; ping tests are ledgered attempts.

## Incoming receiver (`api/webhooks/incoming.js`, `inbound.js`)

One endpoint for all channels:
`POST /api/webhooks/incoming?connector=<type>&workspace_id=<uuid>`
(path form also accepted). Order of operations is fixed: resolve
connector + connection → decrypt credentials → **verify signature over
the raw body** → parse JSON → normalize → ledger. Every event is recorded
in `incoming_events` with insert-first dedupe on
`(connector, workspace, external_event_id)` before processing, so
provider retries are safe. Outcomes per event: processed / duplicate /
failed / unsupported (recorded, acked 200). Unsigned requests get 401
with zero side effects; malformed JSON gets 400. A `GET` branch answers
provider setup handshakes (`verifySetup`, e.g. WhatsApp `hub.challenge`).

## Omnichannel model (`omnichannel.js`)

Connectors normalize provider payloads to one shape
(`channel, externalConversationId, externalMessageId, senderType
(customer|agent|system), senderExternalId, text, …`, strictly bounded).
Ingestion is shared: conversation find-or-create per (workspace, channel,
external conversation id) and message dedupe per external message id —
both enforced by migration 0010 partial unique indexes. Customer activity
reopens resolved/closed conversations; agent replies move `escalated` →
`in_progress`. The inbox UI reads these rows with no channel-specific
code. Display channel values: `website` (widget), `slack`, `whatsapp`,
`generic`, or any custom channel slug from the generic connector.

## Sync engine (`sync.js`, `sync_runs` table)

Connectors implement `syncPage({cursor}) → {items, nextCursor}` and
`applyItem(item) → created|updated|deleted|skipped`. The engine owns the
run ledger, a concurrency guard (one active run per connector+workspace),
page/record bounds, and cursor discipline: **the resume cursor advances
only on a completed run**. Per-item failures are counted and skipped —
already-applied records are never rolled back (knowledge writes go
through the Phase 04 versioned indexer, which preserves the previously
valid version on failure). Partial success degrades status honestly;
fatal failure with zero applied marks `failed`. Trigger via dashboard
“Sync now”, the `sync_now` API action, or
`integrations-worker.mjs --sync <connector>`.

## Credential security (`credentials.js`, TASK 05.17)

- **Recoverable secrets** (webhook signing secrets, connector tokens):
  AES-256-GCM at rest (`v1:iv:tag:ciphertext`), key from server env
  `INTEGRATION_ENCRYPTION_KEY` (32 bytes, base64 or hex). Writes **fail
  closed** with 503 when unset. Legacy plaintext webhook secrets remain
  readable for verification until rotated (rotation re-encrypts and
  clears the plaintext column); the dashboard badges them “legacy secret —
  rotate”.
- **Non-recoverable credentials** (REST API keys): SHA-256 hash only.
- Config objects stored on connections are stripped of secret-looking
  keys server-side; the API never returns credential material.
- Rotation: webhook `rotate_webhook_secret` action (new secret shown
  once); connector credentials are overwritten via Configure;
  disconnect deletes stored credentials.
- Audit: `logAudit` records ids/enums/counts only — never bodies,
  secrets, or recipients.

## Operator environment

| Variable | Required for | Notes |
|---|---|---|
| `INTEGRATION_ENCRYPTION_KEY` | webhook/connector credential storage | 32 random bytes, base64 or hex. Generate: `openssl rand -base64 32` |
| `EMAIL_TRANSPORT` | email connector | `mock` (default). Live transports require verified provider credentials |
| `SUPABASE_URL` / `VITE_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | workers | Same as knowledge worker |

## Background workers

- `scripts/knowledge-worker.mjs` — also publishes `knowledge.indexed` /
  `knowledge.failed` and fans out their webhooks.
- `scripts/integrations-worker.mjs` — drains webhook/email queues;
  `--sync <connector>` one-shot syncs; `--once` for cron.

## Verification state (honest)

Covered by automated fixture tests (signature schemes, pagination, auth
headers, normalization, dedupe, retry/dead-letter, sync preservation,
tenant isolation): all connectors above. **Live-verified: none.** Every
provider needs operator-held credentials/approvals (Shopify custom app,
WooCommerce keys, WP Application Password, Slack app, Meta app review +
sender number, live email provider). Until then statuses cap at
`configured_unverified` and capabilities are labelled as fixture-tested.
