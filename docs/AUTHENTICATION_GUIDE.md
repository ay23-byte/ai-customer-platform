# ResolveAI — Authentication Guide

Status key: **[implemented]** in code · **[verified-local]** by unit/PG
tests · **[BLOCKED-hosted]** needs a real Supabase project to prove.

## Architecture

- Identity lives in **Supabase Auth** (`auth.users`). The app never
  stores passwords. Browser client (`src/lib/supabase.ts`) uses only the
  anon/publishable key with `persistSession + autoRefreshToken +
  detectSessionInUrl` **[implemented]**.
- `public.profiles` mirrors `auth.users` 1:1 (`id` FK CASCADE). Created
  by the `on_auth_user_created` trigger (`handle_new_user`, 0004);
  email changes sync back via `sync_profile_email` (0007)
  **[verified-local]**. `create_workspace`/`accept_workspace_invite`
  repair a missing profile row instead of failing (0007)
  **[verified-local]**.
- Server APIs verify the bearer JWT via `anonDb().auth.getUser()` on
  every request (`api/_lib/auth.js`); workspace access additionally
  requires a matching `workspace_members` row — **client-supplied
  workspace ids are never trusted** (`pickWorkspaceId`, unit-tested)
  **[verified-local]**.
- Data access uses a per-user JWT client so Postgres RLS applies in
  addition to API checks. Service-role client is server-only
  (webhooks, usage, widget lookups, exports, account deletion)
  **[implemented]**.

## Flows

| Flow | Implementation | Verified |
|---|---|---|
| Register | `signUp` with `display_name` metadata → profile trigger | UI mapping unit-tested; hosted **[BLOCKED-hosted]** |
| Email verification | `emailRedirectTo` = app origin; `needsEmailConfirm = !data.session`; notice + resend (`resendConfirmation`) | Friendly-error mapping unit-tested; hosted **[BLOCKED-hosted]** |
| Duplicate account | Mapped to “already exists — sign in or reset” (`auth-errors.ts`) | Unit-tested |
| Login (email/password) | `signInWithPassword`; errors mapped (invalid credentials is enumeration-safe) | Unit-tested; hosted **[BLOCKED-hosted]** |
| Unverified login attempt | “Email not confirmed” → inline **Resend confirmation email** button | Unit-tested |
| Google OAuth | Optional button (`signInWithOAuth`); errors mapped to “not enabled on this deployment” | Provider must be enabled in Supabase dashboard — optional, never required |
| Logout | `signOut()` clears session state immediately | **[implemented]** |
| Session restore | `getSession()` on load + `onAuthStateChange`; rejection-safe (loading screen cannot stick) | **[implemented]** (fixed Phase 02) |
| Session expiry | Auto-refresh on; API 401 → `resolveai:session-expired` event → sign-out → login screen; expired sessions render no protected content (Gate) | **[implemented]** |
| Password recovery | `resetPasswordForEmail` → `/?reset=1` → update-password screen (Gate honors `reset=1` even with the recovery session — fixed Phase 02) → success signs out the recovery session and shows login | Flow logic reviewed + typechecked; hosted mail **[BLOCKED-hosted]** |
| Password update (logged in) | Profile & Security → `updateUser({password})`, min 8 chars in UI, weak-password errors mapped | **[implemented]** |
| Invalid session | Server: 401 `unauthorized`; client: forced sign-out via expired-event | **[implemented]** |

## Error handling

All auth failures pass through `friendlyAuthError()` (`src/lib/auth-errors.ts`):
stable messages + machine codes (`invalid_credentials`,
`email_not_confirmed`, `already_registered`, `weak_password`,
`rate_limited`, `oauth_unavailable`, `session_expired`). Raw provider
text is suppressed when it looks like a token/internal. Tokens are
never logged by app code; audit logs store actor/workspace ids and
event types only.

## Profiles (TASK 02.4)

- `PUT /api/me`: display_name (trimmed, ≤120), avatar_url (https only,
  ≤2048, empty clears → initials fallback in UI), preferences
  (validated flat map: ≤20 snake_case keys, boolean/short-string
  values — e.g. `email_notifications`, `weekly_digest`).
  Mass assignment impossible: only those fields are writable
  (DB column grants enforce the same, 0007) **[verified-local]**.
- Avatar **upload** (file storage) is **not implemented** — no storage
  buckets ship in migrations; initials fallback is the supported path.
- `POST /api/me {action:'export-profile'}`: own profile + memberships.
- `DELETE /api/me {confirm_email}`: deletes the Auth user (FK cascade
  removes profile + memberships). Refused with `409 sole_owner_blocked`
  (listing workspaces) while the user is any workspace's sole owner —
  transfer or delete those first **[verified-local]**.

## What remains BLOCKED (hosted)

Registration/login/confirmation/reset against a **hosted** Supabase Auth
instance, SMTP delivery of confirmation/reset emails, and Google OAuth
end-to-end — all require a staging project + authorized test accounts.
The eval/UI code paths are complete and unit-tested; no hosted result
is claimed anywhere in this repository.
