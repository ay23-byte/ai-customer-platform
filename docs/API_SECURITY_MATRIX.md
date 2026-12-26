# API Security Matrix (Phase 06.11)

Every HTTP surface, its authentication, authorization, rate limit, and
tenant-scoping mechanism. Companion: RBAC_PERMISSION_MATRIX.md (role →
permission), REST_API_REFERENCE.md (v1 contracts), WEBHOOKS_GUIDE.md.

## Common controls (all session/REST APIs)

- **Transport of credentials**: `Authorization: Bearer …` header only — no
  ambient cookie auth, so CSRF is not applicable. Widget calls carry the
  public key in the body/query; webhooks are signature-gated.
- **CORS**: explicit origin allowlist (`APP_ALLOWED_ORIGINS` + `APP_URL`
  origin; localhost in non-production only). Preflight advertises
  `Content-Type, Authorization, X-Workspace-Id, Idempotency-Key` (SEC-11).
  Public widget routes echo any origin back (never `*` with credentials).
- **Body caps**: 1 MB default (`readBody`); knowledge create 16 MB / update
  4 MB; hard 413 beyond cap. JSON parse failures → generic 400.
- **Errors**: `{error:{code,message}}` envelope; unhandled errors are a
  generic 500 with server-side logging (SEC-02).
- **Headers**: `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy:
  no-referrer`, `Permissions-Policy`, `Cache-Control: no-store` on APIs.
- **Rate limiting**: Postgres `consume_rate_limit` RPC (per-key fixed
  windows, shared across instances) with in-memory fallback (SEC-01 keys).
- **Validation**: allowlist field validators (`reqString/optInt/optEnum/
  reqUuid/httpsUrlOrEmpty`…), `sanitizeSearch` for ilike terms, pagination
  caps (100 dashboard / 200 REST).

## Session APIs (Supabase JWT; `requireWorkspace` = verified membership + RBAC)

| Route | AuthN | AuthZ (permission) | Rate limit | Tenant scoping |
|---|---|---|---|---|
| GET `/api/health` | none | — | platform | n/a — config booleans only (SEC-19) |
| GET `/api/openapi` | none | — | platform | static spec, no workspace data |
| GET `/api/me` | session | self | — | own profile/memberships |
| PUT `/api/me` | session | self | — | field-allowlist update (validated profile) |
| POST `/api/me` export-profile | session | self | 5/hr | own data only |
| POST `/api/me` export | session | `export:data` | 5/hr | service-role export, workspace-filtered; secret tables excluded |
| DELETE `/api/me` | session | self + `confirm_email` | — | refused while sole owner (409) |
| GET/POST `/api/workspaces` | session | create: any user | — | RPC creates owner membership atomically |
| GET `?action=members` | session | `members:read` | — | explicit workspace filter |
| GET `?action=invites` | session | `members:manage` | — | token hashes never selected |
| POST `?action=invite` | session | `members:manage` | 20/hr/user | SHA-256 token hash, 7-day expiry |
| POST `?action=accept-invite` | session | token holder | — | SECURITY DEFINER RPC |
| POST `?action=invite-cancel` / PUT+DELETE `?action=member` | session | `members:manage` | — | last-owner guards |
| POST `?action=transfer-ownership` | session | owner (`workspace:delete`) | — | atomic RPC, re-checked in SQL |
| POST `?action=leave` | session | member | — | RPC; last-owner guard |
| POST `?action=archive\|restore` | session | `workspace:update` | — | soft-delete flag |
| DELETE `/api/workspaces` | session | owner + `confirm_name` echo | — | hard delete |
| `/api/agents` | session | GET `agents:read`; writes `agents:manage` | — | `ctx.db` (RLS) + workspace filter |
| `/api/conversations` | session | GET `conversations:read`; reply `conversations:reply`; assign `conversations:assign`; DELETE `conversations:delete` | — | same |
| `/api/messages` | session | GET `conversations:read`; POST `conversations:reply` | — | conversation re-fetched in-workspace |
| `/api/tickets` | session | GET `tickets:read` (viewer excluded); POST/PUT `tickets:manage`; DELETE `workspace:delete` | — | same |
| `/api/knowledge` | session | GET `knowledge:read`; POST/PUT `knowledge:manage` | writes 30/hr, reindex 20/hr per user (SEC-04) | service-role indexing writes, always `workspace_id`-filtered (duplicate-hash check included) |
| `/api/settings` | session | GET `agents:read`; PUT `settings:manage` | — | single-row upsert by workspace |
| GET `/api/stats` | session | `analytics:read` | — | service-role aggregates, workspace-filtered + bounded |
| GET `/api/billing` | session | `billing:read` | — | service-role reads filtered by workspace |
| POST `/api/billing` checkout/portal | session | `billing:manage` (owner) | — | return URLs via `billingBaseUrl` (SEC-03); PUT/DELETE → 410 |
| POST `/api/chat` | session | `conversations:reply` | 60/min/user | agent/conversation re-fetched in-workspace |
| GET/PUT `/api/widget-config` | session | `widget:manage` | — | creates `rw_pub_…` public key; `logo_url` https-validated (SEC-13) |
| `/api/integrations` (all actions) | session | `integrations:manage` | — | keys hashed+scoped; credentials AES-256-GCM, write-only inputs; webhook secrets encrypted |

## Public widget surface

| Route | AuthN | AuthZ | Rate limit | Isolation |
|---|---|---|---|---|
| GET `/api/widget?key=rw_pub_…` | public key | enabled + origin policy | 120/min/IP | returns public config for that key's workspace only; kill-switch honoured |
| POST `/api/widget-chat` | public key | visitor binding: continuation requires matching `visitor_id` | 30/min key+IP | conversation forced to widget channel + key's workspace |

## Webhook receivers

| Route | AuthN | Replay/idempotency | Rate limit |
|---|---|---|---|
| POST/GET `/api/webhooks/incoming?connector=…&workspace_id=…` | per-connector signature verified **before** body parse (Phase 05) | `incoming_events` unique (connector, external id); service-role-only table | 300/min per connector+workspace (SEC-23 caveat: key derives from query — HMAC gate still applies) |
| POST `/api/billing-webhook` | Stripe HMAC, 300s tolerance | `processed_webhook_events` PK | 300/min/IP (SEC-14) |

Billing state changes **only** here. No CORS headers (server-to-server).

## REST API v1 (Bearer `rw_live_…` API key)

Keys: SHA-256 hash at rest, per-key scopes, optional expiry, revocable,
300/min/key (`API_KEY_RATE_LIMIT`). Key identifies exactly one workspace —
no client-supplied workspace id is accepted. `Idempotency-Key` supported on
creates (replay returns original, `Idempotent-Replay: true`).

| Route | Scope | Notes |
|---|---|---|
| GET `/api/v1/agents` (+`/{id}`) | `agents:read` | read-only by design |
| GET `/api/v1/conversations` (+`/{id}`) | `conversations:read` | list/get |
| POST/PATCH `/api/v1/conversations/{id}` | `conversations:write` | reply/assign/status |
| POST `/api/v1/messages` | `messages:write` | agent replies only (visitor-channel writes refused) |
| GET `/api/v1/tickets` (+`/{id}`) | `tickets:read` | — |
| POST/PATCH `/api/v1/tickets` | `tickets:write` | idempotent create |
| GET `/api/v1/knowledge` (+`/{id}`, chunks) | `knowledge:read` | bounded chunk reads |
| GET `/api/v1/metrics` | `metrics:read` | aggregates |

## Workers (no HTTP surface)

`knowledge-worker.mjs` (index jobs), `integrations-worker.mjs` (outbox →
signed deliveries with backoff/dead-letter; email queue — mock transport
stores only). Both run with the service-role key in the operator
environment; never exposed over HTTP.
