import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

// Hermetic tests (Phase 07 clean-room finding): the merged production Vite
// config loads ./.env (created by scripts/install.sh with PLACEHOLDER
// values) into the Vitest worker process, which flips *_configured checks
// in negative-path tests. Pin the configuration-discovery vars to empty
// strings via Vitest's `test.env` (applied after any .env file loading) so
// tests are hermetic regardless of the developer's/buyer's local .env.
// Individual test files may set real test values with vi.stubEnv / explicit
// process.env assignment inside their own tests.
const HERMETIC_ENV = {
  SUPABASE_URL: '',
  NEXT_PUBLIC_SUPABASE_URL: '',
  VITE_SUPABASE_URL: '',
  SUPABASE_ANON_KEY: '',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: '',
  VITE_SUPABASE_ANON_KEY: '',
  SUPABASE_SERVICE_ROLE_KEY: '',
  OPENAI_API_KEY: '',
  ANTHROPIC_API_KEY: '',
  GOOGLE_AI_API_KEY: '',
  GEMINI_API_KEY: '',
  STRIPE_SECRET_KEY: '',
  STRIPE_WEBHOOK_SECRET: '',
  STRIPE_PRICE_ID: '',
  STRIPE_PORTAL_RETURN_URL: '',
  APP_URL: '',
  RESOLVEAI_ENCRYPTION_KEY: '',
  WIDGET_TRUSTED_ORIGINS: '',
  TRUST_PROXY_HEADERS: '',
};

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      env: HERMETIC_ENV,
      // Avoid oversubscribing CPU/memory on small buyer/CI machines.
      // Unbounded file workers can starve jsdom and cause false timeouts.
      maxWorkers: 4,
      // Pin discovery to THIS repo's tests/: the buyer-package staging
      // tree (dist-buyer/01-Source-Code) contains a full source copy, and
      // Vitest's default glob would otherwise execute that duplicate
      // suite (found in the 0012 hotfix: 776 = 2x388 tests).
      include: ['tests/**/*.test.{js,mjs,ts,tsx}'],
    },
  }),
);
