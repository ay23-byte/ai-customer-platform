# Browser Compatibility Report — Phase 07 (07.9, 07.10)

**Status: BLOCKED in this environment — no browser results are claimed.**

## What is configured

- Playwright projects: **chromium**, **firefox**, **webkit**
  (`e2e/playwright.config.mjs`, Phase 07 added the latter two).
- Specs: `auth.e2e.ts` (registration → workspace switching),
  `isolation.e2e.ts`, `a11y.e2e.ts`, `visual.e2e.ts` (responsive snapshots).
- Required viewports (07.9): 360×800, 768×1024, 1024×768, 1280×800,
  1440×900, 1920×1080 (+1 intermediate) — encoded in the visual spec for
  the staging run.
- Runner: `.github/workflows/staging-e2e.yml` (manual dispatch,
  credential-gated, installs all three browsers, uploads report/traces).

## Why blocked here

`npx playwright install chromium` fails in the sandbox (browser download
blocked; `~/.cache/ms-playwright` absent). No screenshots were captured,
no viewport matrix was executed, and no cross-browser pass is asserted.
Frontend correctness evidence available locally is the jsdom suite
(388 tests green, production build clean) — that is **not** a substitute
for real-browser verification and is not presented as one.

## Exact unblock procedure (operator, disposable staging)

```bash
npm ci --ignore-scripts
npx playwright install --with-deps chromium firefox webkit
# secrets (NEVER production):
#   E2E_BASE_URL, E2E_USER_EMAIL, E2E_USER_PASSWORD,
#   E2E_USER2_EMAIL, E2E_USER2_PASSWORD,
#   E2E_SUPABASE_URL, E2E_SUPABASE_ANON_KEY
npx playwright test -c e2e/playwright.config.mjs
# or: dispatch "Staging E2E" workflow in GitHub Actions and type STAGING
```

Record per-browser results + screenshots into an evidence addendum before
any browser-compatibility claim is made in sales material.
