#!/usr/bin/env node
// Environment configuration validator (07.24).
//
//   npm run check:env            # report: documented vs set vs placeholder
//   npm run check:env -- --strict # exit 1 if any MANDATORY var is missing/placeholder
//
// Classifies every variable documented in .env.example as mandatory
// (frontend build / API database), feature-gated (needed only when that
// feature is enabled), or optional. Values are never printed — only
// set / unset / looks-like-a-placeholder.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadDotEnv } from './env-file.mjs';
import { looksPlaceholder as envLooksPlaceholder } from '../api/_lib/env.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// Honour ./.env like the dev servers do (real env wins). Never fails hard.
try { loadDotEnv(root); } catch { /* fall through with process.env only */ }

const MANDATORY = new Set([
  'VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', // frontend build (browser-safe publishable)
  'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', // API
]);
const FEATURE = new Map([
  ['INTEGRATION_ENCRYPTION_KEY', 'integrations (connector credential encryption)'],
  ['OPENAI_API_KEY', 'AI chat/embeddings (openai)'],
  ['ANTHROPIC_API_KEY', 'AI chat (anthropic)'],
  ['GEMINI_API_KEY', 'AI chat/embeddings (gemini)'],
  ['AI_COMPATIBLE_API_KEY', 'AI chat (openai-compatible)'],
  ['STRIPE_SECRET_KEY', 'billing checkout/portal'],
  ['STRIPE_WEBHOOK_SECRET', 'billing webhook state changes'],
  ['SMTP_PASS', 'outbound email (when a real transport is configured)'],
]);

function documentedKeys() {
  const text = readFileSync(path.join(root, '.env.example'), 'utf8');
  const keys = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*#?\s*([A-Z][A-Z0-9_]*)=/.exec(line);
    if (m && !keys.includes(m[1])) keys.push(m[1]);
  }
  return keys;
}

// Single source of truth in api/_lib/env.js (07.25): the same predicate
// gates health readiness + db/billing *_not_configured behaviour.
const looksPlaceholder = envLooksPlaceholder;

export function classify(documented, env = process.env) {
  return documented.map((key) => {
    const v = env[key];
    const set = typeof v === 'string' && v.trim() !== '';
    const tier = MANDATORY.has(key) ? 'mandatory' : FEATURE.has(key) ? `feature: ${FEATURE.get(key)}` : 'optional';
    return { key, tier, set, placeholder: set && looksPlaceholder(v) };
  });
}

function main() {
  const strict = process.argv.includes('--strict');
  const rows = classify(documentedKeys());
  const by = (t) => rows.filter((r) => r.tier === t || r.tier.startsWith(t));
  const mandatoryBad = by('mandatory').filter((r) => !r.set || r.placeholder);
  console.log('ResolveAI environment check (07.24)\n');
  for (const tier of ['mandatory', 'feature', 'optional']) {
    const group = by(tier);
    if (!group.length) continue;
    console.log(`-- ${tier} (${group.length}) --`);
    for (const r of group) {
      const state = !r.set ? 'UNSET' : r.placeholder ? 'PLACEHOLDER?' : 'set';
      console.log(`  ${r.key.padEnd(38)} ${r.tier === 'mandatory' || tier !== 'mandatory' ? '' : ''}${state}${r.tier.startsWith('feature') ? `  [${r.tier}]` : ''}`);
    }
    console.log('');
  }
  console.log('Aliases also honoured by api/_lib/env.js: NEXT_PUBLIC_SUPABASE_URL/ANON_KEY, GOOGLE_AI_API_KEY (= GEMINI_API_KEY).');
  console.log('Platform-set (never in .env): NODE_ENV, PORT (standalone server), VERCEL/VERCEL_ENV.');
  if (mandatoryBad.length) {
    console.log(`\nMANDATORY missing/placeholder: ${mandatoryBad.map((r) => r.key).join(', ')}`);
    if (strict) { console.error('check:env --strict FAILED'); process.exit(1); }
    console.log('(--strict would fail; app runs degraded: APIs report *_not_configured honestly)');
  } else {
    console.log('\nAll mandatory variables are set.');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
