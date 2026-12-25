import { test, expect } from '@playwright/test';
import { e2eUser } from './helpers';

/**
 * FINAL-006 auth flows against disposable staging accounts.
 * Selectors target the real Auth UI (aria-labels Email/Password, "Sign in").
 */

test.describe('authentication (staging)', () => {
  test('unauthenticated visitor sees the login form', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByLabel('Password')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  });

  test('wrong password is rejected and stays on the login form', async ({ page }) => {
    const user = e2eUser();
    await page.goto('/');
    await page.getByLabel('Email').fill(user.email);
    await page.getByLabel('Password').fill('definitely-wrong-password-123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    // Still on the auth form (error surfaced by the app), not inside the shell.
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByLabel('Password')).toBeVisible();
  });

  test('disposable staging account can sign in', async ({ page }) => {
    const user = e2eUser();
    await page.goto('/');
    await page.getByLabel('Email').fill(user.email);
    await page.getByLabel('Password').fill(user.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    // After successful sign-in the Auth form unmounts (dashboard or
    // onboarding renders instead, depending on the account's state).
    await expect(page.getByLabel('Email')).toBeHidden();
    await expect(page.getByLabel('Password')).toBeHidden();
  });
});
