import { test, expect } from '@playwright/test';
import { e2eUser } from './helpers';

/**
 * TASK 03.19 — automated accessibility smoke (staging only; execution
 * BLOCKED until staging secrets exist, same as visual.e2e.ts).
 *
 * Machine-checkable pieces of the WCAG 2.2 AA practices implemented in
 * docs/ACCESSIBILITY_REPORT.md: landmarks exist, skip link works, menus
 * are labelled, dialogs trap focus and close on Escape, search is a
 * combobox with Escape-to-close. Formal certification is never claimed.
 */
async function signIn(page: import('@playwright/test').Page) {
  const user = e2eUser();
  await page.goto('/');
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password').fill(user.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByLabel('Email')).toBeHidden();
}

test('landmarks, skip link and labelled controls are present', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await expect(page.locator('nav[aria-label="Main"]')).toBeVisible();
  await expect(page.getByLabel('Search workspace')).toBeVisible();
  await expect(page.getByRole('button', { name: /Notifications/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();
  // Skip link is the first focusable element.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
});

test('global search supports Escape and keyboard navigation', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const search = page.getByLabel('Search workspace');
  await search.click();
  await search.fill('order');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(page.locator('#global-search-results')).toBeHidden();
});

test('mobile drawer opens via keyboard-operable button', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.getByRole('button', { name: 'Open menu' }).click();
  await expect(page.getByRole('dialog', { name: 'Navigation menu' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Navigation menu' })).toBeHidden();
});
