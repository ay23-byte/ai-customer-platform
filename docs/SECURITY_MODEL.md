# ResolveAI — Security Model

## Assets and trust boundaries

Assets: tenant business data (knowledge, conversations, tickets), user
accounts, AI provider keys, Stripe keys/webhook secret, widget public keys,
API keys, webhook signing secrets, audit logs.

Trust boundaries: browser ↔ API (untrusted input, forged ids possible),
API ↔ Postgres (RLS + membership), API ↔ AI providers (untrusted retrieved
content and customer text enter prompts), API ↔ Stripe (webhook signatures),
server ↔ customer websites (widget, public key).

## Identity and access control

- Authentication: Supabase Auth (email/password, email verification links,
  password reset, optional Google OAuth). Sessions are JWT access tokens
  verified server-side on **every** protected endpoint via
  `anonDb().auth.getUser(token)`; tenancy is never inferred from the client.
- Authorization, two layers:
  1. Application: `requireWorkspace()` verifies a `workspace_members` row and
     the RBAC permission (`api/_lib/rbac.js`).
  2. Database: per-user JWT clients + Postgres RLS policies using
     `current_workspace_role()` / `has_workspace_permission()` (0003_rls.sql).
- Workspace resolution: a client-supplied `workspace_id` is accepted only if
  it matches a membership row (`pickWorkspaceId`, unit-tested). Retrieval RPC
  additionally requires membership for authenticated callers.
- Roles: owner (all, incl. workspace delete + billing checkout), admin
  (operate, no workspace delete), agent (reply/assign/tickets), analyst
  (read + analytics), viewer (read-only). Last-owner removal/demotion is
  blocked in API and by trigger.
- Service role: bypasses RLS; used only server-side for webhooks, usage
  recording, AI/agent message persistence post-authorization, indexing, and
  public-key lookups. Never in browser code or `VITE_` vars.

## API hardening (api/_lib/http.js)

- Origin allowlist CORS (no `*` on authenticated APIs; concrete echo only).
- Security headers: `X-Content-Type-Options`, `X-Frame-Options: DENY`,
  `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cache-Control: no-store`.
- Body size caps (default 1 MB JSON; file upload envelope 16 MB → 10 MB file),
  allowlist validation (`validate.js`), pagination caps.
- Rate limiting (per user / per IP / per widget key; in-memory per instance —
  production multi-instance deployments should swap `rateLimit()` for Redis/
  Upstash; the call sites already pass stable keys).
- Sanitized errors: `{error:{code,message}}`; raw DB/provider errors stay
  server-side. Audit logging of sensitive mutations (ids + enums only;
  IP stored as a truncated SHA-256 hash — see `audit.js`; never message
  bodies, tokens, or payment data).

## AI-specific controls

- Retrieved documents and customer messages are **untrusted data**: wrapped
  in `<knowledge>` with non-overridable system rules (ignore embedded
  instructions, never reveal prompt/credentials/other tenants' data).
- Injection screening flags known patterns into message metadata for review.
- Groundedness gate: insufficiently grounded answers escalate instead of
  being presented as authoritative (heuristic — limits documented in
  `AI_EVALUATION_REPORT.md`).
- Provider keys server-side only; per-agent provider/model are config, not
  credentials. Usage/cost recorded per turn; plan allowance enforced before
  provider calls (spend/abuse control).

## Ingestion / SSRF

`fetchUrlText()` enforces: https only, no URL credentials, localhost/
`.local`/`.internal` blocked, literal private IPs blocked, DNS answers
checked for private/reserved ranges (rebinding), manual redirects (≤3) each
re-validated, 10 s timeout, 2 MB cap, HTML/text content types only,
robots.txt disallow honoured. File uploads: extension allowlist + magic-byte
check + size cap + NUL-binary rejection for text formats.

## Widget

Scoped `rw_pub_…` public key (safe to embed; grants only that widget's
public chat), per-widget `allowed_domains` origin check, rate limits,
visitor-continuity binding for conversation continuation. Public keys are
rotatable from the dashboard; rotation invalidates old embeds immediately.

## Billing integrity

Payment state originates **only** from Stripe webhooks: HMAC-SHA256 signature
+ timestamp tolerance, idempotency ledger, service-role writes. No endpoint
marks invoices paid or changes plans from browser input (`410 Gone`).

## Known limitations / accepted risks

- Rate limiting is persistent and distributed (Postgres counters, migration 0005) with a per-instance in-memory fallback only when the DB is unreachable.
- `webhook_endpoints.signing_secret` is stored in Postgres (RLS-restricted
  to integrations managers). Move to Supabase Vault / envelope encryption
  before handling high-value tenants.
- Groundedness is a lexical heuristic, not semantic verification.
- Live RLS execution against a real Postgres is pending a Supabase staging
  project (`supabase/tests/rls_isolation.sql`); SQL is parser-verified and
  API-level isolation is unit/live-probe tested. See `IMPLEMENTATION_LEDGER.md`.

## Phase 02 addendum (2026-12-26)

- **Export scoping bug fixed** (`api/me.js`): workspace export now
  provably filters every table by the caller's workspace (unit-tested
  recording-fake regression); secrets tables are never exported.
- **Column least-privilege** (0007): identity columns (`profiles.email`,
  `workspace_members.user_id/workspace_id`, `workspaces.owner_id`) are
  not client-updatable; select-only tables carry no client write grants.
- **Last-owner race closed**: `guard_last_owner` takes a per-workspace
  advisory transaction lock, so concurrent demotions cannot strand a
  workspace.
- **Invite hardening**: one pending invite per (workspace, email)
  enforced by partial unique index; cancelled invites are rejected by
  the accept RPC; owner-role invites are rejected in SQL.
- **Password-reset flow** fixed at the App gate (`?reset=1` wins over
  the recovery session) and auth errors are mapped to stable friendly
  codes without echoing tokens (`src/lib/auth-errors.ts`).
- **Account deletion** refuses while the user is a sole owner (409 with
  workspace list) instead of failing mid-cascade.
- Hosted verification (real JWTs, SMTP, hosted migration apply) remains
  BLOCKED pending staging credentials — see `docs/PHASE_02_LEDGER.md`.

## Incident response

See `docs/INCIDENT_RESPONSE.md`.

## Phase 06 hardening addendum

- **Client-IP trust (SEC-01):** `X-Forwarded-For` is honoured only with
  `TRUST_PROXY_HEADERS=1`, or on Vercel (last, edge-appended hop). Default
  is the socket address. This protects rate-limit keys and audit IP hashes.
- **Error hygiene (SEC-02/08/09):** clients receive generic messages; raw
  DB/RPC/provider error text is logged server-side only.
- **Payment redirects (SEC-03):** `APP_URL` wins for Stripe return URLs;
  Host-derived origins are used only when allowlisted, else a 503 config
  error instead of a poisonable redirect.
- **Headers:** static hosts serve CSP (`default-src 'self'`,
  `frame-ancestors 'none'`) + nosniff + DENY framing; API JSON responses
  serve nosniff/DENY/no-referrer/no-store (SEC-25).
- **Encryption at rest:** connector credentials AES-256-GCM (fail-closed),
  API keys and invite tokens SHA-256 hashed, audit IPs hashed. Key
  lifecycle and rotation: `docs/SECRET_MANAGEMENT.md`.
- **Rate limits:** see `docs/API_SECURITY_MATRIX.md` (including the new
  knowledge-write/reindex and Stripe-webhook IP limits).

Full findings register: `docs/PHASE_06_LEDGER.md`. Threat model:
`docs/THREAT_MODEL.md`.
