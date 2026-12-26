# Secret Management (Phase 06.6 / 06.7)

## Inventory

| Secret | Where it lives | Scope | Rotation trigger |
|---|---|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` (`VITE_…` in browser) | env / platform secrets | publishable — safe in browser; RLS is the control | project compromise |
| `SUPABASE_SERVICE_ROLE_KEY` | server env only, never `VITE_` | bypasses RLS — highest value | any suspected leak; staff departure with access |
| `INTEGRATION_ENCRYPTION_KEY` | server env only | decrypts all stored connector credentials (AES-256-GCM) | compromise or scheduled rotation (runbook below) |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`/`GOOGLE_AI_API_KEY`, `AI_COMPATIBLE_API_KEY` | server env only | per-provider spend + data egress | provider-side rotation |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | server env only | billing mutation via verified webhooks only | Stripe dashboard rotation |
| `SMTP_PASS` (when email transport is configured) | server env only | outbound mail identity | provider rotation |
| Workspace API keys `rw_live_…` | SHA-256 hash in DB; plaintext shown once | scoped, revocable, expirable per workspace | dashboard revoke + re-issue |
| Webhook signing secrets | encrypted column (Phase 05) | outbound delivery signing | dashboard rotate (clears legacy plaintext) |
| Invite tokens | SHA-256 hash in DB | 7-day expiry, single use | automatic |

Non-secret configuration (`APP_URL`, `APP_ALLOWED_ORIGINS`,
`TRUST_PROXY_HEADERS`, `STRIPE_PRICE_*`, model names) is documented in
`.env.example` — keep it that way (placeholders only, never real values).

## Rules enforced in this repo

- `.env*` files are gitignored except `.env.example`; the release script
  (`scripts/package-release.sh`) excludes env files from the buyer tarball
  and **aborts** if any variant other than `.env.example` is inside.
- Vite exposes only `VITE_`-prefixed vars; the server reads secrets
  explicitly in `api/_lib/env.js`. The service-role key must never appear
  in `src/` or any `VITE_` variable (grep-verifiable).
- CI runs least-privilege (`permissions: contents: read`), SHA-pinned
  actions (SEC-20), and a working-tree secret-pattern scan.
- Application secrets are fail-closed: missing `INTEGRATION_ENCRYPTION_KEY`
  makes credential encryption/decryption throw a 503-style config error
  rather than storing plaintext (Phase 05).

## Git-history scan (Phase 06 audit)

Method: for each pattern (PEM private keys, service-role JWT assignment,
live Stripe keys, `sk-proj-…`, AWS access-key IDs), `git grep` across all
reachable commits, reporting **filenames only** (never values). Result:
**clean** — no matches in history or worktree. This is a point-in-time
scan, not a guarantee about locally-held clones; re-run before any public
release (command shape in PHASE_06_LEDGER.md method note).

## `INTEGRATION_ENCRYPTION_KEY` lifecycle (SEC-21)

Generate once (32 random bytes):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

**Losing this key** makes every stored connector credential undecryptable;
operators must re-enter credentials per connector (statuses degrade to
`configured_unverified` honestly rather than erroring silently).

**Rotation runbook** (single-key design — no dual-key decrypt fallback):

1. Pause workers (`knowledge-worker`, `integrations-worker`) and drain the
   outbox so no delivery is mid-flight.
2. With the *old* key still in env, run a one-off operator script using
   `api/_lib/integrations/credentials.js` (`decryptSecret`/`encryptSecret`)
   over `integration_connections.credentials_encrypted` and
   `webhook_endpoints.signing_secret_encrypted` (new-style values), writing
   re-encrypted values under a staging env var holding the *new* key.
3. Swap `INTEGRATION_ENCRYPTION_KEY` to the new value; restart app+workers.
4. Run each connector's dashboard *Test* action; only then resume workers.
5. Destroy the old key material per your key-custody policy.

Dual-key (versioned) decryption is recorded as future work in
KNOWN_LIMITATIONS.md.

## Compromise response (summary; full playbook in INCIDENT_RESPONSE.md)

1. Rotate `SUPABASE_SERVICE_ROLE_KEY` (Supabase dashboard) + restart app.
2. Rotate `INTEGRATION_ENCRYPTION_KEY` per runbook; re-issue provider keys.
3. Revoke all workspace API keys (dashboard) and rotate webhook secrets.
4. Force session sign-out for affected users (Supabase Auth dashboard).
5. Review `audit_logs` for the exposure window; preserve evidence before
   rotating anything that would overwrite it.
