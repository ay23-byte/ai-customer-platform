# Screenshot Gallery — Capture Manifest (Phase 08.13)

**Status: BLOCKED in this environment.** The sandbox has no browser and
Playwright browser downloads fail (proven Phase 07:
`npx playwright install chromium` → ChildProcess failure, no browsers in
`~/.cache/ms-playwright`). Per instructions, **no generated mockups are
substituted** for screenshots. The marketing site's CSS "interface preview"
cards are labelled previews in-page and are *not* presented as screenshots.

## Required shots (capture on the final RC, seeded demo workspace)

Destination when captured: `marketing/screenshots/` (created by
`marketing/capture-screenshots.mjs` flow) + copies in the buyer package
`12-Product-Screenshots/`. Consistent 1440×900 desktop (mobile shot 360×800),
HiDPI, demo workspace only, no credentials visible, `[DEMO]` labels intact.

| # | Shot | Route/screen | Status |
|---|---|---|---|
| 1 | Main dashboard | Dashboard | BLOCKED — no browser |
| 2 | Global search | Ctrl+K overlay | BLOCKED |
| 3 | AI agent management | AI Agents / agent edit | BLOCKED |
| 4 | Knowledge base | Knowledge list | BLOCKED |
| 5 | Document upload | Add-source dialog | BLOCKED |
| 6 | AI playground | Playground | BLOCKED |
| 7 | Supported response + citations | Playground answer w/ citation | BLOCKED |
| 8 | Human escalation | Escalation notice/ticket link | BLOCKED |
| 9 | Support inbox | Inbox thread view | BLOCKED |
| 10 | Ticket management | Tickets detail | BLOCKED |
| 11 | Analytics | Analytics page | BLOCKED |
| 12 | Team management | Team settings | BLOCKED |
| 13 | Integration management | Integrations page | BLOCKED |
| 14 | Widget customization | Widget Settings + preview | BLOCKED |
| 15 | Embedded website chatbot | widget on test page | BLOCKED |
| 16 | Mobile dashboard | 360×800 dashboard | BLOCKED |
| 17 | Authentication interface | Sign-in page | BLOCKED |
| 18 | Marketing homepage | marketing/index.html | BLOCKED |

## Capture procedure (operator, disposable staging + demo seed)

```bash
npm ci --ignore-scripts
npx playwright install --with-deps chromium
# apply supabase/demo/seed-demo.sql to the disposable DB; sign in as demo owner
node marketing/capture-screenshots.mjs   # adjust base URL/creds per script header
```

Then: eyeball every image for credentials/customer data (there must be
none), keep `[DEMO]` labelling visible where the UI shows it, and record
capture commit + date in this file before using any image commercially.
Until then, sales materials must rely on the live/seeded demo, not images.

## Credential-free sample preview

The CI job **credential-free browser preview** exercises `/?preview=demo`
and produces a labelled synthetic preview screenshot at 390, 768 and 1440 px
when it passes. These are not authenticated dashboard or live-AI screenshots.
The full capture list above remains pending staging verification.
