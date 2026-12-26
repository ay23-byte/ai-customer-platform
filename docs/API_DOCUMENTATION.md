# ResolveAI API Documentation (Phase 08.10)

Canonical API reference for the shipped 1.0.0 surface. Machine-readable
OpenAPI (REST `/api/v1`): `GET /api/openapi` (source:
`api/_lib/integrations/openapi.js`) — this document covers the whole
surface and is validated against the handler inventory (25 handlers).

## Overview

| Surface | Base | Auth |
|---|---|---|
| Application API (dashboard) | `/api/*` | Supabase JWT (`Authorization: Bearer <access_token>`) + workspace membership |
| REST API (integrations) | `/api/v1/*` | API key `Authorization: Bearer rw_live_…` + scopes |
| Public widget API | `/api/widget`, `/api/widget-chat` | published widget key in body/query (`rw_pub_…`), domain allowlist |
| Webhooks in | `POST /api/webhooks/incoming`, `POST /api/billing-webhook` | per-source signatures |
| Health | `GET /api/health` | none |

## Authentication model

- **Dashboard:** Supabase Auth JWT. Handlers resolve the user, then the
  workspace (`X-Workspace-Id` header or membership default) and the
  caller's role; insufficient permission → `403 forbidden`.
- **REST keys:** created in Integrations → API keys; shown once; stored
  sha256-hashed; workspace-scoped. Scopes (least-privilege, exhaustive):
  `agents:read`, `conversations:read`, `conversations:write`,
  `messages:write`, `tickets:read`, `tickets:write`, `knowledge:read`,
  `metrics:read`. There is deliberately **no** admin/billing/member/key
  scope. Unknown scopes are rejected at creation.
- **Widget:** `public_key` per widget configuration; embeds are safe to
  publish. `allowed_domains` on the configuration restricts origins when set.

## Workspace scoping & permissions

Every non-public endpoint is workspace-scoped: rows are filtered by the
caller's workspace and RLS enforces the same boundary in PostgreSQL.
Cross-workspace ids behave as not-found/forbidden (never leak existence
across tenants beyond the generic error). Role permissions follow
`docs/RBAC_PERMISSION_MATRIX.md`.

## Endpoints (handler inventory)

Dashboard (`/api`): `me` (profile, preferences, data export),
`workspaces` (CRUD, members, invites, ownership transfer, archive/delete
with exact-name confirmation), `agents`, `knowledge` (sources, upload,
reindex, activate/pause), `chat` (Playground, streamed), `conversations`,
`messages`, `tickets`, `stats` (dashboard/analytics), `settings`
(bot/workspace settings), `widget-config` (authed widget admin),
`integrations` (catalog, connections, API keys, outbound webhooks +
deliveries, ping/test actions), `billing` (plans, checkout/portal),
`billing-webhook` (Stripe), `health`, `openapi`.

Public: `widget` (bootstrap by public key), `widget-chat` (visitor chat).

REST (`/api/v1`, OpenAPI-described): `agents`, `agents/{id}`,
`conversations`, `conversations/{id}`, `messages`, `tickets`,
`tickets/{id}`, `knowledge`, `knowledge/{id}`, `metrics`. Methods follow
the handlers; shapes mirror dashboard resources.

Inbound: `webhooks/incoming` (connector events, signature-verified),
`billing-webhook` (Stripe events, signature-verified, idempotent via
`processed_webhook_events`).

## Request/response conventions

- JSON bodies; unknown/extra fields are validated by `validate.js`
  (types, lengths, UUIDs, enums) — invalid input → `400 bad_request`
  with `details.field` where applicable.
- Success: resource JSON (or `{deleted:true}` etc. per handler).
- Errors: `{ "error": { "code": "...", "message": "...", "details": {...}? } }`
  with codes `bad_request` (400), `unauthorized` (401), `forbidden` (403),
  `not_found` (404), `*_not_configured` (503 — a feature whose env is
  absent/placeholder), `billing_provider_error` (502), `internal_error`
  (500, genericised — internals never leak to clients).
- **Pagination:** `?limit=50&offset=0` (limit clamped 1–100, default 50).
- **Rate limits** (429 when exceeded): chat 60/min/user; widget-chat
  30/min/key+IP; widget bootstrap 120/min/IP; knowledge writes 30/hr/user;
  reindex 20/hr/user; invites 20/hr/user; data exports 5/hr/user;
  Stripe webhook 300/min/IP; inbound connector webhooks 300/min/
  connector+workspace. REST keys: per-key limiting in the v1 handlers.
- **Idempotency:** `Idempotency-Key` header is CORS-allowlisted and
  honoured by billing/webhook flows; Stripe events are deduplicated by
  the processed-events ledger. Standard POSTs are not otherwise
  idempotency-keyed — design clients to retry safely only where noted.
- **CORS:** same-origin + `APP_URL` + `APP_ALLOWED_ORIGINS` by default;
  `ALLOW_ALL_ORIGINS=1` is dev-only. Client IPs are taken from
  `X-Forwarded-For` only behind a trusted proxy (`TRUST_PROXY_HEADERS=1`
  or Vercel).

## Examples (synthetic data, placeholder credentials)

```bash
# Dashboard (JWT from your Supabase session)
curl -H "Authorization: Bearer <supabase-access-token>" \
     -H "X-Workspace-Id: <workspace-uuid>" \
     https://<deployment>/api/stats

# REST API (API key with tickets:read)
curl -H "Authorization: Bearer rw_live_example_placeholder" \
     "https://<deployment>/api/v1/tickets?limit=10"

# Widget bootstrap + chat
curl "https://<deployment>/api/widget?key=rw_pub_example"
curl -X POST https://<deployment>/api/widget-chat \
  -H 'Content-Type: application/json' \
  -d '{"public_key":"rw_pub_example","message":"What is your refund policy?"}'
```

## Webhook event schemas

Outbound (signed `sha256=` HMAC over the raw body with your endpoint
secret; legacy `sha256=<body-only>` verification accepted for migrated
endpoints): events are emitted on conversation/ticket/message lifecycle
changes with payloads of the form
`{ event, workspace_id, data: { id, ...resource fields }, occurred_at }`;
deliveries retry with backoff and dead-letter into the delivery ledger
(visible in Integrations → deliveries with HTTP status).
Inbound connector events are normalised to the same internal shapes by
`api/webhooks/incoming.js` after per-connector verification.
Stripe: `checkout.session.completed`, `customer.subscription.*`,
`invoice.paid|payment_failed|finalized`, `charge.refunded`.

## Widget interface

`public/widget.js` loads `GET /api/widget?key=<public_key>` for config
(bot name, welcome, colour, suggestions, position) then posts visitor
messages to `POST /api/widget-chat` (`{public_key, message, visitor_id?,
conversation_id?}`), rendering streamed answers with citations;
unsupported topics return the escalation response and create the ticket.

> Accuracy note: endpoints above are exactly the shipped handler
> inventory; anything not listed here does not exist in 1.0.0.
