# ResolveAI Marketing Website

A self-contained static marketing site (no build step): plain HTML/CSS/JS
that any static host can serve.

## Deploy

Serve this `marketing/` directory with any static host, e.g.:

```bash
# quick local preview
npx serve marketing        # or: python3 -m http.server -d marketing 8080

# Vercel
vercel marketing           # from repo root; or set as a separate project

# Netlify / Cloudflare Pages / nginx
# point the static root at marketing/
```

## Before publishing — REQUIRED customisation

1. **App URL:** Login / Register / trial buttons use `APP_URL` in `app.js`
   (default `/`, correct when the app is served from the same domain root).
   If the app lives on another origin, change that one value.
2. **Contact email:** replace `hello@example.com` (footer + `app.js`
   mailto) with a real monitored address.
3. **Legal pages:** `privacy.html` / `terms.html` are drafts marked
   `noindex` with bracketed fields — complete them with qualified counsel
   and remove `noindex` when published.
4. **Documentation links** point at the current GitHub repository; repoint
   them after ownership transfer.
5. **Screenshots:** hero visuals are labelled HTML/CSS interface previews.
   Capture genuine screenshots from a staging deployment seeded with
   sample content and swap them in:

   ```bash
   npm i -D @playwright/test && npx playwright install chromium
   E2E_BASE_URL=https://your-staging.example.com \
   E2E_USER_EMAIL=demo@example.com E2E_USER_PASSWORD=... \
   node marketing/capture-screenshots.mjs
   ```

   Review every capture for personal data before use.

## Content rules (already applied — keep them)

- No fabricated customers, testimonials, logos, or performance statistics.
- Pricing shown matches the plan catalogue configured in
  `api/_lib/billing.js`; the owner confirms final pricing before enabling
  paid plans.
- The interactive demo (hero section “Live demo”) uses clearly labelled
  sample businesses and pre-written sample answers; it is not connected
  to a live AI backend.

## Structure

| File | Purpose |
|---|---|
| `index.html` | Home: hero, features, demo, how-it-works, use cases, pricing, FAQ, docs, contact |
| `privacy.html` / `terms.html` | Draft legal pages (counsel review required) |
| `styles.css` | All styling (responsive, reduced-motion aware) |
| `app.js` | Mobile nav, scroll reveal, sample-data demo, contact mailto |
| `capture-screenshots.mjs` | Utility to capture genuine listing screenshots |
