# FINAL-006 — Playwright E2E (staging)

End-to-end tests for the full lifecycle listed in FINAL-006. They run
**only against a disposable staging deployment** with disposable accounts —
never production, never real customer accounts.

## Status

Scaffolded 2026-12-25. **Not yet run green anywhere**: this environment has
no staging Supabase project (see `docs/FINAL_PRODUCTION_LEDGER.md`), and
Playwright browser downloads are unavailable in the sandbox. The suite is
wired into `.github/workflows/e2e.yml` (manual `workflow_dispatch`); that
workflow **fails loudly** when staging secrets are absent instead of
pretending to pass. First green run requires the secrets below.

## Required GitHub secrets (staging only)

| Secret | Purpose |
|---|---|
| `E2E_BASE_URL` | Staging app URL (the deployed ResolveAI staging instance) |
| `E2E_USER_EMAIL` / `E2E_USER_PASSWORD` | Disposable staging account #1 |
| `E2E_USER2_EMAIL` / `E2E_USER2_PASSWORD` | Disposable staging account #2 (isolation checks) |
| `E2E_SUPABASE_URL` | Staging Supabase project URL |
| `E2E_SUPABASE_ANON_KEY` | Staging anon key (Auth REST token minting for API specs) |

## Run locally

```bash
npm ci --ignore-scripts
npx playwright install chromium          # browser download required
E2E_BASE_URL=https://staging.example.com \
E2E_USER_EMAIL=... E2E_USER_PASSWORD=... \
E2E_USER2_EMAIL=... E2E_USER2_PASSWORD=... \
E2E_SUPABASE_URL=https://<staging>.supabase.co E2E_SUPABASE_ANON_KEY=... \
npx playwright test --config e2e/playwright.config.mjs
```

## Coverage

Active specs:

- `auth.e2e.ts` — unauthenticated gate, wrong-password rejection, sign-in
  with a disposable account (real Auth UI selectors).
- `isolation.e2e.ts` — second account denied first account's workspace
  (API + `X-Workspace-Id` tampering), own-workspace list exclusion,
  unauthenticated API rejection.

Roadmap (add specs as staging capabilities land — do not stub-pass these):

- Registration + email confirmation, password recovery, session expiry
  (needs staging SMTP/Auth mail capture).
- Workspace/agent creation, knowledge ingestion (PDF/DOCX/TXT/CSV/URL),
  widget embedding, conversations, escalation, ticket assignment/replies.
- Analytics views, team invites/membership removal, data export/deletion.
- Sandbox subscription checkout + usage-limit enforcement (FINAL-003
  Stripe sandbox credentials; test-mode only).
