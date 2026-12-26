import { defineConfig } from '@playwright/test';

// FINAL-006 Playwright configuration.
// Runs ONLY against a disposable staging deployment (never production).
// Required env (see e2e/README.md): E2E_BASE_URL, E2E_USER_EMAIL,
// E2E_USER_PASSWORD, E2E_USER2_EMAIL, E2E_USER2_PASSWORD,
// E2E_SUPABASE_URL, E2E_SUPABASE_ANON_KEY.
// Plain .mjs config to avoid TS-config transform issues under Node 22 ESM.
// Test files use the .e2e.ts suffix so the unit runner never picks them up.
export default defineConfig({
  testDir: '.',
  testMatch: '**/*.e2e.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5173',
    trace: 'retain-on-failure',
  },
  // Multi-browser coverage (07.10): default local runs use chromium only
  // (`--project=chromium`); staging CI installs + runs all three.
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
});
