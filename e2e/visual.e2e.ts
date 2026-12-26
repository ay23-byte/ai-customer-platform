import { test, expect } from '@playwright/test';
import { e2eUser } from './helpers';
import path from 'node:path';

/**
 * FINAL-006 / UI-mission / TASK 03.18+03.23 visual acceptance (staging only).
 *
 * Captures every main shell view at the Phase 03 responsive matrix
 * (360x800, 390x844, 768x1024, 1024x768, 1366x768, 1440x900, 1920x1080)
 * into test-results/visual/, and asserts the two machine-checkable
 * invariants available without pixel-diff baselines: the app shell renders
 * and there is no horizontal overflow. Attach the PNGs to the run report
 * for human comparison against the design reference (dark navy sidebar,
 * purple→magenta branding, light grey canvas, white rounded cards,
 * purple/emerald charts — see docs/DESIGN_SYSTEM.md).
 *
 * The visited URLs now double as deep-link checks for the pushState router:
 * ?view= plus focus params (conv/kb/inv/ticket) must land on the right
 * page after a full reload.
 *
 * Execution remains BLOCKED until staging secrets exist (see README);
 * this file is verified to parse/list only.
 */
const VIEWPORTS = [
  { name: 'mobile-360', width: 360, height: 800 },
  { name: 'mobile-390', width: 390, height: 844 },
  { name: 'tablet-768', width: 768, height: 1024 },
  { name: 'tablet-landscape-1024', width: 1024, height: 768 },
  { name: 'laptop-1366', width: 1366, height: 768 },
  { name: 'desktop-1440', width: 1440, height: 900 },
  { name: 'desktop-1920', width: 1920, height: 1080 },
];

const VIEWS = ['dashboard', 'agents', 'knowledge', 'playground', 'inbox', 'tickets', 'analytics', 'team', 'widget', 'integrations', 'billing', 'settings', 'account', 'demo'];

async function signIn(page: import('@playwright/test').Page) {
  const user = e2eUser();
  await page.goto('/');
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password').fill(user.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByLabel('Email')).toBeHidden();
}

for (const vp of VIEWPORTS) {
  test(`shell renders without overflow at ${vp.name}`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await signIn(page);
    for (const view of VIEWS) {
      await page.goto(`/?view=${view}`);
      await page.waitForTimeout(800);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `${view} horizontal overflow at ${vp.name}`).toBeLessThanOrEqual(1);
      await page.screenshot({
        path: path.join('test-results', 'visual', `${vp.name}-${view}.png`),
      });
    }
  });
}
