// Capture genuine ResolveAI application screenshots for marketplace listings.
// Requires a running staging deployment + disposable account.
// Usage:
//   npm i -D @playwright/test && npx playwright install chromium
//   E2E_BASE_URL=https://your-staging.example.com \
//   E2E_USER_EMAIL=demo@example.com E2E_USER_PASSWORD=... \
//   node marketing/capture-screenshots.mjs
// Output: marketing/screenshots/*.png (desktop + mobile).
// NOTE: do not capture with real customer data — use a disposable workspace
// seeded with sample content, or blur/redact anything personal afterwards.
import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = (process.env.E2E_BASE_URL || '').replace(/\/$/, '');
if (!base) {
  console.error('BLOCKED: set E2E_BASE_URL to a running staging deployment.');
  process.exit(2);
}
const email = process.env.E2E_USER_EMAIL;
const password = process.env.E2E_USER_PASSWORD;
const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'screenshots');
await mkdir(outDir, { recursive: true });

const shots = [
  { name: 'login', path: '/', auth: false },
  { name: 'dashboard', path: '/', auth: true },
  { name: 'demo-workspace', path: '/', auth: true, hash: '?view=demo' },
  { name: 'knowledge', path: '/', auth: true, hash: '?view=knowledge' },
  { name: 'inbox', path: '/', auth: true, hash: '?view=inbox' },
  { name: 'analytics', path: '/', auth: true, hash: '?view=analytics' },
  { name: 'billing', path: '/', auth: true, hash: '?view=billing' },
  { name: 'widget-settings', path: '/', auth: true, hash: '?view=widget' },
];

const browser = await chromium.launch();
try {
  for (const viewport of [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    const ctx = await browser.newContext({ viewport });
    const page = await ctx.newPage();
    if (email && password) {
      await page.goto(base + '/');
      const emailInput = page.getByLabel('Email');
      if (await emailInput.isVisible().catch(() => false)) {
        await emailInput.fill(email);
        await page.getByLabel('Password').fill(password);
        await page.getByRole('button', { name: 'Sign in' }).click();
        await page.getByLabel('Email').waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});
      }
    }
    for (const shot of shots) {
      if (shot.auth && !(email && password)) continue;
      await page.goto(base + (shot.hash || ''), { waitUntil: 'networkidle' }).catch(() => {});
      await page.waitForTimeout(1200);
      const file = path.join(outDir, `${shot.name}-${viewport.name}.png`);
      await page.screenshot({ path: file, fullPage: false });
      console.log('captured', file);
    }
    await ctx.close();
  }
  console.log('Done. Review every image for personal data before publishing.');
} finally {
  await browser.close();
}
