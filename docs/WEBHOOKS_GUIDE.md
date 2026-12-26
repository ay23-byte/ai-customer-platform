# Webhooks Guide (Phase 05)

Two directions: **outbound** (ResolveAI → your systems, automatic from the
event outbox) and **inbound** (your systems/channels → ResolveAI, signed
and deduped). Security model: HMAC-SHA256 over the raw body, timestamp
tolerance, insert-first idempotency. See `INTEGRATIONS_ARCHITECTURE.md`
for the machinery.

## Outbound webhooks

Subscribe in the dashboard (Integrations → Outbound webhooks) or via
`POST /api/integrations {action:"create_webhook", url, events[], description?}`.
The signing secret is shown **once**; afterwards only its AES-256-GCM
encrypted form is stored (legacy endpoints created before Phase 05 keep
their plaintext secret until you rotate — the dashboard badges them).

### Delivery format

```http
POST <your url>
Content-Type: application/json
X-ResolveAI-Event: ticket.created
X-ResolveAI-Delivery: <delivery uuid>
X-ResolveAI-Signature: t=1735689600,v1=<hex>
```

```json
{
  "id": "<event uuid>",
  "type": "ticket.created",
  "schema_version": 1,
  "workspace_id": "<uuid>",
  "resource_type": "ticket",
  "resource_id": "<uuid>",
  "created_at": "2026-01-01T00:00:00.000Z",
  "data": { "ticket_id": "…", "title": "…", "status": "open", "priority": "normal" }
}
```

`data` is a bounded snapshot (ids/enums/short titles). Message bodies and
customer PII are never included. Event types:
`conversation.created|updated|resolved|escalated`, `message.created`,
`ticket.created|updated|assigned|resolved`, `knowledge.created|indexed|
failed`, `agent.created|updated`, `integration.connected|disconnected`.
Subscribe to `"*"` for all.

### Verify signatures

`v1` is HMAC-SHA256 over `` `${t}.${rawBody}` `` with your signing secret.
Node:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

export function verifyResolveAI(secret, header, rawBody) {
  const m = /(?:^|,)\s*t=(\d+)/.exec(header || '');
  const v = /(?:^|,)\s*v1=([0-9a-f]+)/.exec(header || '');
  if (!m || !v) return false;
  const ts = Number(m[1]);
  if (Math.abs(Date.now() / 1000 - ts) > 300) return false; // 5-min tolerance
  const expected = createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');
  const a = Buffer.from(v[1]), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
```

Verify against the **raw** body (disable JSON body-parsing re-serialization
on your webhook route), and prefer constant-time comparison. Deliveries
from before the `t=` scheme used `sha256=<hmac(body)>`; receivers should
accept both during migration — ours verifies both.

### Reliability semantics

- At-least-once: retries with bounded exponential backoff (1s→60s,
  honoring `Retry-After`, max 5 attempts, then `dead`). Dedupe on the
  envelope `id` (deliveries per endpoint+event are unique server-side;
  your handler should still be idempotent).
- Only 2xx counts as delivered. Non-2xx, timeouts (10s), DNS/SSRF blocks
  are recorded in the dashboard delivery ledger with HTTP status and a
  sanitized error; use **Retry now** to re-drive failed/dead deliveries.
- SSRF policy: https URLs only, no embedded credentials, hosts must
  resolve publicly (checked pre-delivery), redirects are not followed.
- Rotation: dashboard “Rotate secret” — the old secret stops verifying
  immediately; update your receiver first or accept a brief gap.

## Inbound webhooks

Endpoint: `POST /api/webhooks/incoming?connector=<type>&workspace_id=<uuid>`
(also `/incoming/<type>/<uuid>`). Configure the connector in the
dashboard first (creates the encrypted credential record). Requests are
rate-limited (300/min per connector+workspace), signature-verified over
the raw body **before** parsing, then each event is deduped in
`incoming_events` and processed. Responses: 200 with per-event counts
(`processed/duplicates/failed/unsupported`); 401 bad signature (nothing
recorded); 400 malformed JSON/shape.

### Generic connector (`connector=generic`)

Sign with your shared secret using the outbound scheme above
(`X-ResolveAI-Signature: t=…,v1=…`). Payload:

```json
{
  "events": [{
    "id": "evt-1",
    "type": "message.received",
    "message": {
      "channel": "whatsapp",
      "externalConversationId": "thread-123",
      "externalMessageId": "msg-456",
      "senderType": "customer",
      "senderExternalId": "+919812345678",
      "senderName": "Asha",
      "text": "Where is my order?"
    }
  }]
}
```

`senderType` ∈ `customer|agent|system`. Events without a `message` are
recorded as `unsupported`. Messages land in the unified inbox (see
omnichannel model in the architecture doc).

### Slack (`connector=slack`)

Events API with Slack's `v0` signing scheme (signing secret in connector
credentials). `url_verification` challenges are answered. `message` and
`app_mention` events normalize into the inbox; bot subtypes and other
event types are recorded unsupported in v1.

### WhatsApp (`connector=whatsapp`)

Meta Cloud API webhooks: `X-Hub-Signature-256` verified with the app
secret; the GET hub handshake (`hub.challenge`) is answered when
`hub.verify_token` matches your configured verify token. Inbound text
messages normalize into the inbox; delivery/read statuses are recorded.
Outbound sends require the Meta credentials **and** an explicit opt-in
assertion per send — there is no broadcast path.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Deliveries `dead`, error mentions private/reserved address | URL host resolves to a non-public IP (SSRF guard) |
| 401 on inbound | Wrong secret, body re-serialized before signing, or clock skew >5 min (Slack/WhatsApp) |
| Duplicates in counts | Provider retries — dedupe is working; check your handler idempotency too |
| Legacy secret badge | Endpoint predates Phase 05 encryption — rotate it |
