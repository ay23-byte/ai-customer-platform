# REST API Reference (Phase 05)

Base path: `/api/v1` on your deployment origin. Machine-readable contract:
`GET /api/openapi` (OpenAPI 3.1). This document is the human companion;
the spec is generated from the same route table a test guards against
drift.

## Authentication

```
Authorization: Bearer rw_live_<48 hex chars>
```

Keys are issued in the dashboard (Integrations → REST API keys) or via
`POST /api/integrations {action:"create_api_key"}`. Only the SHA-256 hash
is stored. Keys are **workspace-scoped** and carry explicit least-privilege
scopes; they can never administer the workspace (no member, billing,
key-management, or deletion scopes exist).

| Scope | Allows |
|---|---|
| `agents:read` | `GET /agents`, `GET /agents/{id}` |
| `conversations:read` | `GET /conversations[/{id}]`, `GET /messages` |
| `conversations:write` | `POST /conversations`, `PATCH /conversations/{id}` |
| `messages:write` | `POST /messages` (agent messages only) |
| `tickets:read` | `GET /tickets[/{id}]` |
| `tickets:write` | `POST /tickets`, `PATCH /tickets/{id}` |
| `knowledge:read` | `GET /knowledge[/{id}]`, `GET /knowledge?source_id=` (chunks) |
| `metrics:read` | `GET /metrics` |

Revocation and expiry are enforced on **every** request (401). Rate limit:
300 requests/minute per key (429 `rate_limited`, `X-RateLimit-*` headers).
Cross-workspace ids behave as not-found (404) — no existence oracle.

## Conventions

- **Envelopes:** single resource `{ "data": {…} }`; lists
  `{ "data": […], "pagination": { "limit", "offset", "total" } }`.
- **Pagination:** `?limit=` (default 50, max 200), `?offset=` (default 0).
- **Filters:** `status`, `priority`, `channel`, `assigned_to`,
  `conversation_id`, `q` (search) where applicable.
- **Idempotency:** `POST` creates accept `Idempotency-Key: <string>`. A
  repeat with the same key (per workspace+endpoint) returns the original
  resource with `200` and `Idempotent-Replay: true` instead of creating a
  duplicate. Backed by the event-outbox unique index — safe under retries
  and races.
- **Errors:** `{ "error": { "code", "message", "details?" } }` with stable
  codes (`unauthorized`, `forbidden`, `not_found`, `bad_request`,
  `rate_limited`, `payload_too_large`, `method_not_allowed`).
- **Side effects:** creates/updates emit outbox events
  (`ticket.created`, …) which fan out to subscribed webhooks automatically.

## Endpoints

| Method & path | Scope | Notes |
|---|---|---|
| `GET /agents` · `GET /agents/{id}` | `agents:read` | |
| `GET /conversations` | `conversations:read` | filters + `q` |
| `GET /conversations/{id}` | `conversations:read` | |
| `POST /conversations` | `conversations:write` | idempotent; body: `customer_name`, `customer_email`, `channel` (default `api`), `subject`, `status`, `priority`, `assigned_to` |
| `PATCH /conversations/{id}` | `conversations:write` | `status`, `priority`, `subject`, `assigned_to`; emits `conversation.resolved`/`escalated` on transitions |
| `GET /messages?conversation_id=` | `conversations:read` | chronological, ≤500 |
| `POST /messages` | `messages:write` | `{conversation_id, content}`; `sender` must be absent or `agent` (spoofing rejected 400); optional `external_message_id` stored in metadata (deduped by unique index) |
| `GET /tickets` · `GET /tickets/{id}` | `tickets:read` | filters + `q` |
| `POST /tickets` | `tickets:write` | idempotent; `title`, `description`, `status`, `priority`, `assigned_to`, `conversation_id` |
| `PATCH /tickets/{id}` | `tickets:write` | emits `ticket.assigned` / `ticket.resolved` / `ticket.updated` appropriately |
| `GET /knowledge` | `knowledge:read` | sources without bodies; `status`, `is_active` filters |
| `GET /knowledge/{id}` | `knowledge:read` | source + `chunk_count` |
| `GET /knowledge?source_id={id}` | `knowledge:read` | chunks (content truncated to 2000 chars, paginated) |
| `GET /metrics` | `metrics:read` | counters snapshot (conversations/tickets/messages-24h/sources/agents) |

## Example

```bash
curl https://YOUR-DEPLOY/api/v1/tickets \
  -H "Authorization: Bearer $RW_KEY" \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: order-98123-ticket-1' \
  -d '{"title":"Order 98123 delayed","priority":"high"}'
# 201 { "data": { "id": "…", … } }   (repeat same key → 200 + Idempotent-Replay)
```

## Key lifecycle

Create (dashboard or API; shown once) → use → rotate by issuing a new key
and revoking the old. `last_used_at` is stamped on use. There is no
self-service scope escalation: scopes are fixed at issuance.
