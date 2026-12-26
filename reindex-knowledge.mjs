// ResolveAI knowledge reindexing utility (TASK 01.5).
//
// Re-embeds knowledge chunks for ONE explicitly-confirmed workspace.
// Usage:
//   node reindex-knowledge.mjs --workspace <uuid> --confirm <same-uuid> [--dry-run]
//                              [--force] [--batch-size 20] [--retries 2]
//                              [--embedder live|mock]
// Requires SUPABASE_URL (or VITE_SUPABASE_URL) + SUPABASE_SERVICE_ROLE_KEY
// in the environment or a local .env. Credentials are never printed.
// Core logic lives in scripts/reindex-lib.mjs (unit-tested).
import { createClient } from '@supabase/supabase-js';
import { loadDotEnv } from './scripts/env-file.mjs';
import { parseReindexArgs, createLiveEmbedder, mockEmbed, runReindex } from './scripts/reindex-lib.mjs';

const USAGE = `Usage: node reindex-knowledge.mjs --workspace <uuid> --confirm <same-uuid> [options]
  --dry-run            report what would change, write nothing
  --force              re-embed every chunk (default: only missing/invalid embeddings)
  --batch-size <1..100>  chunks per batch (default 20)
  --retries <0..5>     embedding retries per chunk with backoff (default 2)
  --embedder <live|mock>  'mock' = deterministic offline vectors (tests/rehearsal only)`;

let args;
try {
  args = parseReindexArgs(process.argv.slice(2));
} catch (e) {
  console.error(`error: ${e.message}\n\n${USAGE}`);
  process.exit(2);
}
if (args.help) { console.log(USAGE); process.exit(0); }

loadDotEnv();

const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('error: missing Supabase configuration — set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (environment or .env). See .env.example.');
  process.exit(2);
}

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const embed = args.embedder === 'mock' ? mockEmbed : createLiveEmbedder();

try {
  const stats = await runReindex({
    db,
    workspaceId: args.workspaceId,
    embed,
    force: args.force,
    dryRun: args.dryRun,
    batchSize: args.batchSize,
    retries: args.retries,
  });
  console.log(JSON.stringify({
    workspace: args.workspaceId,
    mode: { dryRun: args.dryRun, force: args.force, embedder: args.embedder },
    ...stats,
  }, null, 2));
  if (stats.failures.length) {
    console.error(`completed with ${stats.failed} failed chunk(s); see failures above. Existing embeddings were preserved.`);
    process.exit(1);
  }
} catch (e) {
  console.error(`error: ${e.message}`);
  process.exit(1);
}
