#!/usr/bin/env node
// ResolveAI background knowledge worker (TASK 04.6).
//
// Processes knowledge_jobs (Postgres-backed queue, migration 0009) using
// lease claims: run as many copies as you like — claim_knowledge_job uses
// FOR UPDATE SKIP LOCKED, and a crashed worker's job becomes claimable
// again once its lease expires (default 600s). Retries are bounded by
// max_attempts on the job row; failures preserve the previously-valid
// chunk version of the source (see api/_lib/ai/indexing.js).
//
// Usage:
//   node scripts/knowledge-worker.mjs [--once] [--max-jobs N]
//                                     [--poll-ms 2000] [--lease-seconds 600]
// Requires SUPABASE_URL (or VITE_SUPABASE_URL) + SUPABASE_SERVICE_ROLE_KEY
// plus an embedding provider key for semantic indexing (without one, jobs
// still complete in keyword-only mode and record embedding_error).
// Credentials are never printed. SIGTERM/SIGINT finish the current job.
import { createClient } from '@supabase/supabase-js';
import { loadDotEnv } from './env-file.mjs';
import { runNextJob } from '../api/_lib/ai/indexing.js';
import { emitEvent } from '../api/_lib/integrations/events.js';
import { dispatchEvent } from '../api/_lib/integrations/delivery.js';

function parseArgs(argv) {
  const args = { once: false, maxJobs: Infinity, pollMs: 2000, leaseSeconds: 600 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => { const v = argv[++i]; if (v === undefined) throw new Error(`${a} requires a value`); return v; };
    if (a === '--once') args.once = true;
    else if (a === '--max-jobs') args.maxJobs = Number(val());
    else if (a === '--poll-ms') args.pollMs = Number(val());
    else if (a === '--lease-seconds') args.leaseSeconds = Number(val());
    else if (a === '--help' || a === '-h') args.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!Number.isFinite(args.maxJobs) || args.maxJobs < 1) throw new Error('--max-jobs must be a positive number');
  if (!Number.isFinite(args.pollMs) || args.pollMs < 100) throw new Error('--poll-ms must be >= 100');
  if (!Number.isFinite(args.leaseSeconds) || args.leaseSeconds < 30) throw new Error('--lease-seconds must be >= 30');
  return args;
}

let args;
try { args = parseArgs(process.argv.slice(2)); }
catch (e) { console.error(`error: ${e.message}`); process.exit(2); }
if (args.help) {
  console.log('Usage: node scripts/knowledge-worker.mjs [--once] [--max-jobs N] [--poll-ms 2000] [--lease-seconds 600]');
  process.exit(0);
}

loadDotEnv();
const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('error: missing Supabase configuration — set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (environment or .env). See .env.example.');
  process.exit(2);
}

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
let stopping = false;
process.on('SIGTERM', () => { stopping = true; });
process.on('SIGINT', () => { stopping = true; });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let processed = 0;
while (!stopping && processed < args.maxJobs) {
  let outcome;
  try {
    outcome = await runNextJob(db, { leaseSeconds: args.leaseSeconds });
  } catch (e) {
    console.error(JSON.stringify({ event: 'knowledge_worker_claim_error', error: String(e?.message || e) }));
    if (args.once) process.exit(1);
    await sleep(args.pollMs);
    continue;
  }
  if (!outcome) {
    if (args.once) break;
    await sleep(args.pollMs);
    continue;
  }
  processed++;
  console.log(JSON.stringify({
    event: 'knowledge_job_processed',
    job_id: outcome.job.id, source_id: outcome.job.knowledge_source_id,
    ok: outcome.ok, attempts: outcome.job.attempts,
    chunk_count: outcome.chunkCount ?? null, embedding: outcome.embedding ?? null,
    ...(outcome.ok ? {} : { error: String(outcome.error || 'failed').slice(0, 300), exhausted: outcome.exhausted ?? null }),
  }));
  // Phase 05: publish the durable knowledge event + fan out webhooks.
  try {
    const job = outcome.job;
    const ev = await emitEvent(db, {
      workspaceId: job.workspace_id,
      type: outcome.ok ? 'knowledge.indexed' : 'knowledge.failed',
      resourceType: 'knowledge_source',
      resourceId: job.knowledge_source_id,
      payload: {
        knowledge_source_id: job.knowledge_source_id,
        ok: outcome.ok === true,
        chunk_count: outcome.chunkCount ?? null,
        embedding: outcome.embedding ?? null,
        exhausted: outcome.ok ? null : (outcome.exhausted ?? null),
      },
      idempotencyKey: `${outcome.ok ? 'knowledge.indexed' : 'knowledge.failed'}:${job.knowledge_source_id}:job:${job.id}`,
    });
    if (ev.ok && ev.event) await dispatchEvent(db, ev.event);
  } catch (e) {
    console.error(JSON.stringify({ event: 'knowledge_event_emit_error', error: String(e?.message || e) }));
  }
  if (args.once) break;
}
console.log(JSON.stringify({ event: 'knowledge_worker_stop', processed, stopping }));
