import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  // 'e2e' specs run under Playwright's own runner/workflow, not app lint.
  globalIgnores(['dist', 'node_modules', 'supabase/.branches', 'coverage', 'e2e', 'playwright-report', 'test-results']),
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    rules: {
      // The inherited prototype components use loosely-typed API payloads
      // (`any`) throughout. Downgraded to a warning (visible in CI, tracked
      // in docs/IMPLEMENTATION_LEDGER.md) instead of hidden — new code
      // should type API responses; do not add new `any` casually.
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
  {
    files: ['api/**/*.js', 'scripts/**/*.js', 'tests/**/*.js', '*.config.js'],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.node,
    },
  },
  {
    files: ['public/widget.js'],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 2020,
      globals: { ...globals.browser, crypto: 'readonly' },
    },
  },
])
