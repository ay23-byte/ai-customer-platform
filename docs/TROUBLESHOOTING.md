# Troubleshooting Guide — ResolveAI

Symptom-first guide. For system design see `ARCHITECTURE.md`; for
provisioning see `ADMIN_MANUAL.md` and `DEPLOYMENT_GUIDE.md`.

## The app loads but sign-in always fails

- **Check the browser-side Supabase values.** `VITE_SUPABASE_URL` and
  `VITE_SUPABASE_ANON_KEY` are baked in at **build time** by Vite. Changing
  them in `.env` without rebuilding (`npm run build` / redeploy) has no
  effect on an already-built bundle.
- Confirm the Supabase project URL/key pair belong to the same project.
- Email confirmation: new accounts must confirm via the email link before
  sign-in succeeds (Supabase Auth setting). Check spam folders; configure
  custom SMTP for reliable delivery (Supabase Dashboard → Authentication →
  Emails).

## Every API call returns 401

- Session expired or missing. The app listens for a `resolveai:session-expired`
  signal from the API layer and returns you to the login screen — sign in again.
- Requests must carry `Authorization: Bearer <access token>` **and**
  `X-Workspace-Id` once a workspace exists. Missing workspace header →
  400/403 by design; client-supplied workspace ids are always re-checked
  against membership.

## API returns 503 `*_not_configured`

The server is missing the matching secret. `GET /api/health` shows which
pieces are configured (`database_configured`, `ai_providers_configured`,
`billing_configured`) without exposing values:

| Code | Missing |
|---|---|
| `database_not_configured` | `SUPABASE_URL` / `SUPABASE_ANON_KEY` |
| `database (SUPABASE_SERVICE_ROLE_KEY)_not_configured` | service-role key (server-only paths) |
| `AI provider ..._not_configured` | no `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` |
| billing errors | `STRIPE_SECRET_KEY` (+ price ids / webhook secret) |

Chat returning 503 with an honest message is **correct behaviour** when no
AI provider is configured — the product never invents a fallback answer.

## The widget doesn't appear on my site

1. The embed snippet must load `/widget.js` from the deployed app origin.
2. The workspace's public key must match (`widget_public_key`), and the
   visitor's origin must be in the widget's allowed domains.
3. Test the config endpoint directly:
   `GET /api/widget-config?key=pk_...` — 404 means key/domain mismatch.
4. Ad-blockers and strict CSP on the *host* site can block the script —
   check the host page's console.

## Knowledge ingestion fails

- **URL import:** fetches respect `robots.txt`, redirect limits, size caps
  and SSRF protection (private/reserved IPs are refused on purpose).
  A URL that only works inside your VPN will fail — that is the guard working.
- **File upload:** only PDF, DOCX, TXT, Markdown and CSV, max 10 MB, and the
  file's magic bytes must match its extension. Renamed files are rejected.
- After a successful import the source must reach status `ready` with
  chunks > 0 before the chatbot can cite it.

## Stripe subscription doesn't activate after checkout

Payment state changes **only** from verified webhooks — never from the
browser. If activation doesn't happen:

1. Stripe Dashboard → Developers → Webhooks: endpoint must be
   `https://<deployment>/api/billing-webhook` with events
   `checkout.session.completed`, `customer.subscription.created|updated|deleted|resumed`,
   `invoice.paid|invoice.payment_failed|invoice.finalized`, `charge.refunded`.
2. `STRIPE_WEBHOOK_SECRET` must be the signing secret of *that* endpoint
   (test vs live mode matters).
3. Signature verification uses the **raw** request body — any proxy that
   parses/re-serialises JSON breaks it.
4. Re-send the event from the Stripe dashboard; processing is idempotent
   (`processed_webhook_events`), so retries are safe.

## Migrations fail to apply

- Apply in order `0001` → `0005`. `vector` (pgvector) and `pgcrypto`
  extensions must be available (both are on Supabase by default).
- **Upgrading a prototype database?** Run
  `supabase/legacy/convert_legacy_ids.sql` *before* 0001–0004, after a
  verified backup. It converts serial/bigint keys to UUIDs in place.
- Verify any environment locally first:
  `python3 scripts/verify-postgres.py` (needs Postgres + pgvector;
  39 checks including isolation and restore).

## 429 Too Many Requests

Rate limiting is persistent (Postgres counters, migration 0005) with
per-user/per-IP keys. Responses carry `X-RateLimit-Limit`,
`X-RateLimit-Remaining`, `X-RateLimit-Reset`. Chat is limited per user,
widget traffic per key+IP, invites and exports more strictly. If a legit
user is throttled, wait for the window reset; counters live in
`public.rate_limit_windows` (service-role readable).

## Docker issues

- `docker compose up --build` serves the app on **8080**. Runtime secrets
  come from `.env` (`env_file`) — editing `.env` requires container restart.
- Healthcheck: `GET /api/health`. If it fails, check container logs; the
  usual cause is missing Supabase env values.
- The optional `db` profile (pgvector Postgres) is for migration rehearsal
  only — the app uses Supabase Auth/PostgREST, not raw Postgres.

## Build warnings

- Rollup's chunk-size warning is informational. `npm run lint` currently
  reports pre-existing `any` warnings (0 errors) — see Known Limitations.

## Fresh clone: `npm run dev` errors or API says not configured

- Since Phase 01 the dev scripts are plain `vite` — **no `.env` file is
  required to start the server** on Windows/macOS/Linux. If you see
  `node: --env-file=.env: not found` you are on a pre-Phase-01 checkout.
- With no `.env`, the UI loads and `GET /api/health` reports
  `database_configured:false` (structured JSON, not a crash). Copy
  `.env.example` → `.env` and fill values to enable features; restart dev.
- `.env` parsing tolerates BOM, CRLF, quotes and comments
  (`scripts/env-file.mjs`); real environment variables always win over file values.
- Windows path errors importing API handlers were fixed via `pathToFileURL`
  in `scripts/vite-api-plugin.js` / `scripts/server.mjs`.

## `reindex-knowledge.mjs` refuses to run

- `--workspace` and `--confirm` (same UUID) are both required — this is an
  explicit-operator-authorization guard, not a bug. Mismatched UUIDs are refused.
- Missing Supabase config exits with a message naming the variables to set
  (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`); values are never printed.
- Use `--dry-run` first: it reports planned/skipped counts and writes nothing.
  `--embedder mock` is for offline rehearsal only (deterministic vectors).

## Password reset link lands on the dashboard instead of “set new password”

- Fixed in Phase 02: the app gate honors `?reset=1` even though the
  recovery link also creates a session. If you see the dashboard,
  you're on a pre-Phase-02 build (or the email link lost its query
  string — request a fresh reset link).
- After setting the new password you are signed out and must log in
  with it (recovery sessions are not kept).

## “Email not confirmed” at sign-in

- Verify via the inbox link first, then sign in. The sign-in screen
  offers **Resend confirmation email** in this state. Check spam;
  confirmation mail requires SMTP configured on the Supabase project
  (hosted setup — see `docs/AUTHENTICATION_GUIDE.md`).

## Invite acceptance says “invalid or expired invite”

- Causes: token already used (single-use), cancelled by an admin,
  expired (7 days), or the signed-in account email differs from the
  invited email. Ask an admin to cancel/reissue from Team → Invitations.

## Account deletion returns `sole_owner_blocked` (409)

- You are the only owner of the listed workspaces. Transfer ownership
  (Team → member → “Make owner”), or delete/archive those workspaces
  first (Settings danger zone), then retry account deletion.

## Cannot transfer ownership / leave workspace errors

- Transfer: only the current owner can transfer, and the target must
  already be a workspace member.
- Leave: the sole owner cannot leave — transfer ownership first.
  Both operations are transactional; an error means nothing changed.

## Workspace export looks incomplete

- Tables are capped at 20,000 rows each (flagged under `truncated[]`
  in the JSON). Knowledge chunks export content/metadata **without**
  embedding vectors (re-embed after import). API keys, webhook signing
  secrets and invite tokens are never exported, by design.
