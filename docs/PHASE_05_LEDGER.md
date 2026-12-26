# Phase 05 Ledger — Third-Party Integrations & Omnichannel Architecture

Audit of the integration surface as it stood at `ba42250` (end of
Phase 04), every confirmed gap, its Phase 05 fix, and acceptance
evidence. Live external verification (real Shopify stores, Meta business
verification, Slack app approval, carrier/WhatsApp activation, hosted
SMTP) is **BLOCKED** throughout — everything is verified with mock
servers, synthetic fixtures and local transports. Mock results are never
presented as live verification.

## 0. Architecture before Phase 05 (summary)

- `api/integrations.js`: one endpoint managing API keys (SHA-256 hashed,
  revocable, expirable — but **accepted by no endpoint**; `auth.js` knows
  only Supabase JWTs), webhook endpoints (plaintext signing secret,
  manual test-ping only via `deliverWebhook`), and a hardcoded catalog.
  The catalog claimed `rest_api`/`webhooks` were "verified" — overstated:
  no endpoint authenticated a key, and webhooks were never dispatched
  automatically.
- `api/widget.js` + `public/widget.js`: working scoped-key widget with
  Shadow DOM, domain allowlist and rate limits — but the public config
  response omitted `enabled`/`launcher_position`, so the dashboard
  kill-switch and launcher position never reached the widget; customer
  name/email were accepted by the API but never collected/sent.
- No event system (mutations emit nothing; `audit_logs` is actor-centric),
  no incoming-webhook framework (Stripe billing receiver excepted), no
  email connector, no e-commerce/messaging connectors
  (honestly `not_implemented` in the catalog), no omnichannel model
  (`channel` is free text), no sync engine, no credential encryption.
- `integrations` table (0001) is a legacy generic registry, unused by any
  handler; `processed_webhook_events` serves only Stripe dedupe.

## 1. Findings register

Severity: **C**ritical (false operational claims / secret exposure),
**H**igh (missing core capability), **M**edium, **L**ow.
Status is updated as batches land; live rows stay BLOCKED.

### REST API & credentials (05.3 / 05.17)

| ID | Sev | Finding | Phase 05 fix | Acceptance |
|---|---|---|---|---|
| RA-01 | **C** | API keys generated/hashed/revocable but accepted nowhere — catalog claimed a working REST API | API-key auth (`Authorization: Bearer rw_live_…`) for versioned `/api/v1/*` endpoints; workspace resolved from the key record only | `tests/rest-api-phase05.test.js`: valid key works, invalid/expired/revoked rejected, cross-workspace denied |
| RA-02 | H | No permission scopes; `expires_at` stored but never enforced | `scopes` column + per-endpoint scope checks; expiry/revocation enforced; last-used tracking | scope/expiry/revoke tests |
| RA-03 | M | No pagination contract, rate limiting, idempotency or audit on key-authenticated routes | Shared pagination (`pagination()`), `enforceRateLimit` per key, `Idempotency-Key` support on creates, audit logging | tests for each |

### Events (05.4)

| ID | Sev | Finding | Phase 05 fix | Acceptance |
|---|---|---|---|---|
| EV-01 | H | Business mutations (conversation/ticket/agent/knowledge/message) emit no events; nothing drives webhooks/notifications | `event_outbox` with envelope (id, type, schema version, workspace, timestamp, resource, payload snapshot); `emitEvent` hooked into conversations/tickets/agents/messages/knowledge handlers + chat escalations | unit tests incl. failed-write ⇒ no event; harness checks |
| EV-02 | M | No dedupe/idempotency on event creation | Unique `(workspace_id, idempotency_key)`; bounded, redacted payloads (no message bodies beyond bounded previews, no secrets/PII beyond ids) | unit tests |

### Outbound webhooks (05.5)

| ID | Sev | Finding | Phase 05 fix | Acceptance |
|---|---|---|---|---|
| WH-01 | H | Test-ping only; no automatic dispatch on business events | Outbox dispatcher creates `webhook_deliveries` for subscribed active endpoints; worker + on-demand flush | mock-receiver tests end-to-end |
| WH-02 | H | No delivery history, attempts, retries or backoff | Delivery records with attempts, exponential backoff (bounded), dead-letter after max attempts, manual retry endpoint | retry/backoff unit tests with fake clock/fetch |
| WH-03 | **C** | Signing secrets stored plaintext | AES-256-GCM encrypted at rest (`credentials.js`); rotation endpoint; secrets never serialized after creation | crypto tests; no-plaintext assertions |
| WH-04 | M | No deactivation (delete only), no delivery diagnostics | `is_active` toggle, delivery history API with sanitized errors/status codes | API tests |

### Incoming webhooks & omnichannel (05.6 / 05.14)

| ID | Sev | Finding | Phase 05 fix | Acceptance |
|---|---|---|---|---|
| IW-01 | H | No incoming framework (authenticity, dedupe, normalization) beyond Stripe | Connector verification adapters (Slack v0 HMAC, WhatsApp `X-Hub-Signature-256` + verify token, Shopify/WooCommerce HMAC), `incoming_events` dedupe ledger, size limits, malformed-payload handling | signature/dedupe/malformed/cross-tenant tests |
| OM-01 | H | No normalized cross-channel model; external identities unrecorded; duplicate conversations/messages possible | `omnichannel.js` normalization + apply: conversation/message reuse by `(workspace, channel, external_message_id)`, partial unique indexes, sender/delivery-status fields in metadata | normalization + dedupe + isolation tests |

### Widget (05.7)

| ID | Sev | Finding | Phase 05 fix | Acceptance |
|---|---|---|---|---|
| WG-01 | M | Public config omits `enabled`/`launcher_position` — dashboard settings dead | Expose both fields server-side; widget honors them (kill-switch works) | handler/widget tests |
| WG-02 | M | Customer name/email never collected or sent (API supports them) | Optional identity prompt persisted locally, sent with chat requests | widget tests (jsdom) |
| WG-03 | M | Failed sends lose the user's text; no retry affordance; no Escape/close, no `aria-expanded` | Retry button preserving draft, Escape closes + returns focus, `aria-expanded` on bubble, error state announced | jsdom widget tests |
| WG-04 | L | No disposable test pages for embedding layouts | `tests/fixtures/widget/` host pages (plain, dark, narrow/mobile) exercised in jsdom | fixture tests |

### Email (05.8)

| ID | Sev | Finding | Phase 05 fix | Acceptance |
|---|---|---|---|---|
| EM-01 | H | No email connector/templates/delivery tracking; catalog said not_configured | Provider-independent connector: templates (invitation, assignment, escalation, reply, status, integration failure), capture transport for dev/tests, optional HTTPS relay transport, `email_deliveries` with dedupe + retry; honest `not_configured` until a transport is configured | fixture delivery tests via capture transport |

### Commerce & messaging connectors (05.9–05.13)

| ID | Sev | Finding | Phase 05 fix | Acceptance |
|---|---|---|---|---|
| CC-01 | H | Shopify/WooCommerce/WP/Slack/WhatsApp connectors absent (catalog honest) | Read-oriented adapters over documented APIs with injected fetch: Shopify (Admin REST products/policies + orders read), WooCommerce (REST products/categories/orders read + signed webhooks), WordPress (public REST content import + install plugin package), Slack (postMessage notifications + signed incoming events), WhatsApp Cloud API (verification, message/status normalization, guarded send) | contract tests vs synthetic fixtures per connector; live rows BLOCKED |
| CC-02 | H | No connection testing/status semantics per connector | Registry-declared capabilities + bounded `testConnection` per connector; workspace connection records with sanitized last-test state | status tests |

### Sync (05.16)

| ID | Sev | Finding | Phase 05 fix | Acceptance |
|---|---|---|---|---|
| SY-01 | H | No reusable external-source sync; manual per-source reindex only | Generic sync engine: paginated fetch → normalize → hash-compare → create/update/delete knowledge through the versioned indexing core; `sync_runs` history; failures preserve serving knowledge | fixture tests for added/modified/deleted + interrupted-run idempotency |

### Status, dashboard, docs (05.18–05.20)

| ID | Sev | Finding | Phase 05 fix | Acceptance |
|---|---|---|---|---|
| ST-01 | H | Catalog statuses hardcoded globally; "verified" overstated (RA-01); per-workspace state ignored | Computed per-workspace status from connection records (not_configured → configured_unverified → connected_verified / degraded / failed / disconnected) with last-test/last-event/last-delivery/sync facts | status unit tests |
| DX-01 | M | Dashboard lacks scopes/expiry, delivery history, connector management | Integrations page completed: API keys (scopes/expiry/revoke), webhooks (events, deliveries, retry, deactivate, rotate), connector cards (configure/test/disconnect/sync), widget section | frontend tests |
| DOC-01 | M | No integration architecture/OpenAPI docs | `INTEGRATIONS_ARCHITECTURE.md` (incl. connector-dev contract), `REST_API_REFERENCE.md`, `WEBHOOKS_GUIDE.md`, `WIDGET_INSTALLATION_GUIDE.md`, `GET /api/openapi` spec test-guarded against handler files | docs cross-checked against routes |

### Verified already-good (kept, regression-covered)

Widget Shadow-DOM isolation + scoped public key + domain allowlist +
rate limits; SSRF-guarded signed delivery (`validateUrl` +
`assertHostResolvesPublicly`); SHA-256-hashed API keys with revoke;
audit logging on key/webhook mutations; Stripe receiver pattern
(signature + `processed_webhook_events` dedupe); honest
`not_implemented` catalog entries for absent connectors.

## 2. BLOCKED (external evidence still required)

- Live Shopify/WooCommerce/Slack/WhatsApp verification: partner apps,
  merchant stores, Meta business verification, WhatsApp number/window
  approval and Slack workspace installs require an authorized operator.
- Real email delivery: operator-configured provider transport;
  the shipped mock transport proves pipeline logic only (labelled
  mock in every status surface).
- Hosted Supabase apply of migration 0010 (and 0006–0009) + real
  Auth/SMTP/Stripe: no staging credentials. Migration is additive and
  verified on local PostgreSQL.
- Playwright/browser execution and downloadable WordPress runtime:
  fixtures + static checks only in this environment.

## 3. Validation evidence (completion record)

Delivered in five batches on top of Phase 04 (`ba42250`):

1. `9ad6d13` — audit ledger, migration 0010, credential/event/registry
   core, nested `/api/v1` + `/api/webhooks` local routing parity.
2. `97f9cc8` — signed webhook delivery engine, scoped REST API v1 +
   OpenAPI, encrypted webhook secrets, event emission in the five
   business handlers + knowledge worker, widget WG-01 fix.
3. `c383be3` — incoming framework, omnichannel ingestion, sync engine,
   generic connector, widget WG-02/WG-03.
4. `a3df67c` — Slack / Shopify / WooCommerce / WordPress (+plugin) /
   WhatsApp / email connectors.
5. `f5a07d5` — dashboard completion, integrations worker, local
   verification script; docs + harness Phase 05 checks follow in the
   closing docs commit.

Final gate results (this branch):

- `npm ci --ignore-scripts` — clean, 0 vulnerabilities.
- `npm run typecheck` — clean.
- `npm run lint` — 0 errors (185 pre-existing-style warnings, mostly
  `any` in the new dashboard; baseline was 171).
- `npm run test` — **313/313 across 30 files** (250 Phase 01–04 +
  63 new Phase 05: integrations-core 14, webhooks 12, REST API 11,
  incoming/omnichannel 7, sync 5, connectors 13, +1 harness-adjacent).
- `npm run build` — OK (pre-existing chunk-size warning only).
- `npm audit --audit-level=high` — 0 vulnerabilities.
- `python3 scripts/check-sql.py` — OK for migrations 0001–0010.
- `python3 scripts/verify-postgres.py` — **107/107** (94 prior + 13
  Phase 05: scopes column, connection uniqueness/status CHECK,
  RLS manager-vs-viewer behavior, outbox/incoming/delivery/email
  uniqueness, service-only `incoming_events`, omnichannel partial
  unique indexes, sync ledger).
- `node scripts/verify-integrations.mjs` — **20/20** network-free
  contract checks (signatures, AES-GCM, fan-out→dead-letter, key auth
  matrix, dedupe, omnichannel, sync preservation).

CI on PR #7 (ubuntu/windows/postgres) must be green before merge; do
not merge with red checks.

### Still BLOCKED (unchanged, by design)

Live connector verification (all providers), real email transport,
hosted Supabase application of migrations 0006–0010, real Auth/SMTP/
Stripe, browser/Playwright execution, Docker. Evidence for those must
come from an authorized operator environment; fixture tests are the
ceiling here and statuses say so.
