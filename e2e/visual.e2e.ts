import { test, expect } from '@playwright/test';
import { e2eUser } from './helpers';
import path from 'node:path';

/**
 * FINAL-006 / UI-mission visual acceptance (staging only).
 *
 * Captures every main shell view at desktop, laptop, tablet and mobile
 * widths into test-results/visual/, and asserts the two machine-checkable
 * invariants available without pixel-diff baselines: the app shell renders
 * and there is no horizontal overflow. Attach the PNGs to the run report
 * for human comparison against the design reference (dark navy sidebar,
 * purple→magenta branding, light grey canvas, white rounded cards,
 * purple/emerald charts).
 *
 * Execution remains BLOCKED until staging secrets exist (see README);
 * this file is verified to parse/list only.
 */
const VIEWPORTS = [
  { name: 'desktop-1440', width: 1440, height: 900 },
  { name: 'laptop-1280', width: 1280, height: 800 },
  { name: 'tablet-834', width: 834, height: 1112 },
  { name: 'mobile-390', width: 390, height: 844 },
];

const VIEWS = ['dashboard', 'knowledge', 'inbox', 'analytics', 'billing', 'demo', 'team', 'widget'];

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
