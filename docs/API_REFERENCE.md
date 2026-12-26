# ResolveAI — API Reference

Base: same origin as the app in production (`api/*.js` serverless functions);
in local dev the Vite plugin mounts the identical handlers.

Conventions:
- Authenticated endpoints require `Authorization: Bearer <Supabase access token>`
  and `X-Workspace-Id: <uuid>` (only needed if the user belongs to >1 workspace;
  a single-workspace user may omit it). Client-supplied workspace ids are
  verified against membership server-side — mismatches return `403`.
- Errors: `{ "error": { "code": "...", "message": "...", "details"?: {...} } }`
  with HTTP status. Codes used: `unauthorized` 401, `forbidden` 403,
  `not_found` 404, `bad_request` 400, `method_not_allowed` 405, `gone` 410,
  `payload_too_large` 413, `rate_limited` 429, `usage_limit_exceeded` 402,
  `subscription_inactive` 402, `plan_limit_exceeded` 402,
  `duplicate_content` 409, `*_not_configured` 503, `internal_error` 500.
- Lists accept `?limit=&offset=` (defaults 50/0, max 100) and return
  `{ items, total }` unless noted.

## Health

`GET /api/health` → `{ status, database_configured, ai_providers_configured[], billing_configured, environment }` (booleans/names only).

## Auth / account

- `GET /api/me` — `{ id, email, profile, memberships[] }` (auth required).
- `POST /api/me {action:"export"}` — owner/admin; downloads full workspace JSON export (audit-logged, rate-limited 5/h).
- `DELETE /api/me {confirm_email}` — deletes profile + memberships + Supabase Auth user (requires service key server-side).

## Workspaces & team

- `GET /api/workspaces` — my workspaces with my role.
- `POST /api/workspaces {name}` — creates workspace (owner) via RPC; returns it.
- `PUT /api/workspaces {name}` — perm `workspace:update`.
- `DELETE /api/workspaces {confirm_name?}` — perm `workspace:delete` (owner); cascades all tenant data.
- `GET /api/workspaces?action=members` — perm `members:read`; members with profile email/name.
- `POST /api/workspaces?action=invite {email, role}` — perm `members:manage`; returns invite row + one-time `invite_token` + `email_status` (`not_sent_configure_smtp` until SMTP is configured — invites are NOT emailed silently).
- `POST /api/workspaces?action=accept-invite {token}` — signed-in user joins (email must match invite).
- `PUT /api/workspaces?action=member {user_id, role}` — perm `members:manage`; last-owner demotion rejected.
- `DELETE /api/workspaces?action=member {user_id}` — perm `members:manage`; last owner cannot be removed.

## Agents & settings

- `GET/POST /api/agents` — list/create AI agents (create checks plan agent limit).
- `PUT/DELETE /api/agents {id, …}` — fields: `name, status(online|away|offline), role/job_title, tone, welcome_message, fallback_message, system_instructions, escalation_threshold (0–100 groundedness), ai_provider, ai_model, language`. API keys are never accepted here.
- `GET/PUT /api/settings` — per-workspace bot settings (`bot_name, welcome_message, fallback_message, tone, escalation_threshold, working_hours`); PUT perm `settings:manage`.

## Knowledge

- `GET /api/knowledge?type=&status=&q=` — sources.
- `POST /api/knowledge` — one of:
  - `{title, content, type: document|faq|text, category}` pasted text;
  - `{title, url, type:"website"}` public https page (SSRF-guarded, robots honoured);
  - `{title, filename, content_base64, category}` file ≤10 MB (PDF/DOCX/TXT/MD/CSV).
  Response includes `chunk_count`, `embedding_status` (`provider name` or `keyword_only` + `embedding_note`). Duplicate content → `409`.
- `POST /api/knowledge?action=reindex {id}` — rebuild chunks/embeddings.
- `PUT /api/knowledge {id, …}` — edit (content change re-indexes, bumps `version`).
- `DELETE /api/knowledge {id}` — deletes source + chunks (cascade).

## Chat (authenticated playground)

`POST /api/chat {question, agent_id?, conversation_id?, stream?}` — perm `conversations:reply`, rate-limited 60/min/user. Returns `{answer, escalated, escalation_reason?, conversation_id, ticket_id?, citations[{chunk_id,source_id,title}], groundedness{score,supported}, provider, model, usage, estimated_cost_usd, bot_name, matched[]}`. With `stream:true` or `Accept: text/event-stream`, responds SSE `data:` events `{type:"delta",text}` then `{type:"done",…result}` or `{type:"error",…}`. Without any configured AI provider: `503 ai_provider_not_configured`. Beyond plan allowance: `402 usage_limit_exceeded`.

## Widget (public)

- `GET /api/widget?key=rw_pub_…` → public config `{bot_name, welcome_message, primary_color, logo_url, theme, suggested_questions, show_sources}`. Origin must pass the widget's `allowed_domains`.
- `POST /api/widget-chat {public_key, question, visitor_id, conversation_id?, customer_name?, customer_email?, human_requested?, stream?}` → same result shape as `/api/chat` + `bot_name`. Rate-limited 30/min per key+IP. Continuation requires matching `visitor_id`.
- `GET/PUT/POST /api/widget-config` (auth, perm `widget:manage`) — read/create config, update appearance/domains/suggested questions, POST rotates the public key. Responses include `install_snippet`.

## Conversations, messages, tickets

- `GET /api/conversations?status=&priority=&assigned_to=&q=`; `POST` (perm reply); `PUT {id,status?,priority?,assigned_to?,subject?,satisfaction?}` (assign perm when changing assignee; assignee must be a member); `DELETE` (perm `conversations:delete`).
- `GET /api/messages?conversation_id=` (verifies conversation in workspace); `POST {conversation_id, content}` — staff only, always stored as `sender:"agent"` (spoofing `ai`/`customer` rejected).
- `GET /api/tickets?status=&assigned_to=`; `POST {title, description?, conversation_id?, priority?, assigned_to?}`; `PUT {id, status?, priority?, title?, assigned_to?, internal_note?}` (resolving a ticket also resolves its linked conversation); `DELETE` owner-only.

## Analytics

`GET /api/stats?days=14&format=json|csv` — perm `analytics:read`.
Definitions (all computed from this workspace's rows):
- `total_conversations`, `by_status`, `ai_resolved`, `escalated`, `in_progress`, `open_tickets`
- `resolution_rate` = (ai_resolved + resolved) / total × 100 (1 decimal)
- `avg_groundedness` = mean groundedness over AI messages that recorded one (null + `avg_groundedness_n` when none) — a lexical-overlap heuristic, **not** a confidence probability
- `avg_first_response_seconds` = mean over conversations of (first ai/agent reply − first customer message)
- `csat` / `csat_n` from `conversations.satisfaction` (null when no ratings)
- `channels`, `days[]` daily series `{date,label,conversations,escalated}`
- `usage` = current-period `usage_events` aggregates: `ai_messages_period`, prompt/completion tokens, `estimated_cost_usd` (provider list-price estimates), `escalations_period`
- `top_knowledge`, `knowledge_count`, `active_knowledge`, `total_chunks`, `recent`, `escalations`, `subscription`
CSV export: `date,conversations,escalated`.

## Billing

- `GET /api/billing` — perm `billing:read`: `{subscription, invoices[], plans[], billing_configured, usage{ai_messages_used, included_messages, remaining, agents, max_agents, seats, max_seats}}`.
- `POST /api/billing {action:"checkout", plan}` — perm `billing:manage` (owner); returns `{url, session_id}` Stripe hosted checkout.
- `POST /api/billing {action:"portal"}` — returns `{url}` Stripe billing portal (requires existing provider customer).
- `PUT/DELETE /api/billing` → `410 gone` (state changes only via webhooks).
- `POST /api/billing-webhook` — Stripe → server. `Stripe-Signature` header verified; idempotent. Handles `checkout.session.completed`, `customer.subscription.*`, `invoice.paid|payment_failed|finalized`, `charge.refunded` (invoice status sync).

## Integrations & public REST API (Phase 05)

Full detail: `REST_API_REFERENCE.md`, `WEBHOOKS_GUIDE.md`,
`INTEGRATIONS_ARCHITECTURE.md`. Machine-readable contract:
`GET /api/openapi` (OpenAPI 3.1).

- **Public REST API** — `Authorization: Bearer rw_live_…` scoped keys
  (SHA-256 hashed; revoked/expired rejected every request):
  `GET /api/v1/agents[/{id}]`, `GET|POST|PATCH /api/v1/conversations[/{id}]`,
  `GET|POST /api/v1/messages`, `GET|POST|PATCH /api/v1/tickets[/{id}]`,
  `GET /api/v1/knowledge[/{id}]` (+`?source_id=` chunks), `GET /api/v1/metrics`.
  Scopes: `agents:read`, `conversations:read|write`, `messages:write`,
  `tickets:read|write`, `knowledge:read`, `metrics:read`. List envelope
  `{data, pagination{limit,offset,total}}`; creates accept
  `Idempotency-Key` (replay → 200 + `Idempotent-Replay: true`).
- `GET /api/integrations` — perm `integrations:manage`:
  `{catalog[…], api_keys[], webhook_endpoints[], connections[], sync_runs[],
  email_deliveries[], encryption_configured, available_scopes, available_events}`.
  Catalog statuses are computed per workspace (`connected_verified`,
  `configured_unverified`, `degraded`, `synchronizing`, `failed`,
  `disconnected`, `not_configured`, `not_implemented`); stored credentials
  never count as verification.
- `POST /api/integrations` actions: `create_api_key {name, scopes?, expires_at?}`
  (raw key once), `revoke_api_key {id}`, `create_webhook {url, events?,
  description?}` (signing secret once; stored AES-256-GCM encrypted),
  `update_webhook {id, active?, events?, url?, description?}`,
  `rotate_webhook_secret {id}`, `test_webhook {id}` (ledgered signed ping),
  `list_deliveries {endpoint_id?, status?, limit?}`, `retry_delivery {id}`,
  `delete_webhook {id}`, `upsert_connection {connector, config, credentials?}`,
  `test_connection {connector}`, `disconnect_connection {connector}`,
  `sync_now {connector}`, `send_notification {connector, …}`,
  `test_email {to}`, `list_email_deliveries {status?, limit?}`.
- `POST /api/webhooks/incoming?connector=…&workspace_id=…` — signed inbound
  receiver (generic/Slack/WhatsApp + future channels); signature verified
  before parsing, events deduped in `incoming_events`. `GET` answers
  provider setup handshakes (WhatsApp `hub.challenge`).
