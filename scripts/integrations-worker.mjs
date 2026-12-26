#!/usr/bin/env node
// ResolveAI background integrations worker (Phase 05).
//
// Drains the durable queues so deliveries recover even when no API request
// happens to trigger dispatch:
//   - webhook_deliveries due for (re)attempt (bounded exponential retries)
//   - email_deliveries due for (re)attempt via the resolved transport
//   - optional one-shot connector sync: --sync <connector> runs a single
//     sync for every workspace connection of that type, then exits
//     (combine with --once for cron-style use).
//
// Usage:
//   node scripts/integrations-worker.mjs [--once] [--poll-ms 5000]
//                                        [--sync shopify|woocommerce|wordpress]
// Requires SUPABASE_URL (or VITE_SUPABASE_URL) + SUPABASE_SERVICE_ROLE_KEY
// (loaded from .env like the knowledge worker). Credentials never printed.
import { createClient } from '@supabase/supabase-js';
import { loadDotEnv } from './env-file.mjs';
import { processDueDeliveries } from '../api/_lib/integrations/delivery.js';
import { processEmailQueue, resolveTransport } from '../api/_lib/integrations/email.js';
import { runConnectorSync } from '../api/_lib/integrations/sync.js';
import '../api/_lib/integrations/connectors/index.js';

function parseArgs(argv) {
  const args = { once: false, pollMs: 5000, sync: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => { const v = argv[++i]; if (v === undefined) throw new Error(`${a} requires a value`); return v; };
    if (a === '--once') args.once = true;
    else if (a === '--poll-ms') args.pollMs = Number(val());
    else if (a === '--sync') args.sync = val();
    else if (a === '--help' || a === '-h') args.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!Number.isFinite(args.pollMs) || args.pollMs < 100) throw new Error('--poll-ms must be >= 100');
  return args;
}

let args;
try { args = parseArgs(process.argv.slice(2)); }
catch (e) { console.error(`error: ${e.message}`); process.exit(2); }
if (args.help) {
  console.log('Usage: node scripts/integrations-worker.mjs [--once] [--poll-ms 5000] [--sync <connector>]');
  process.exit(0);
}

loadDotEnv();
const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
if (!url || !key) {
  console.error('error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  process.exit(2);
}
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

let transport;
try { transport = resolveTransport(); }
catch (e) { console.error(`error: ${e.message}`); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let stopping = false;
process.on('SIGTERM', () => { stopping = true; });
process.on('SIGINT', () => { stopping = true; });

async function runSyncForConnector(connectorType) {
  const { data: conns, error } = await db.from('integration_connections').select('*').eq('connector', connectorType);
  if (error) throw error;
  for (const conn of conns || []) {
    const result = await runConnectorSync(db, { workspaceId: conn.workspace_id, connectorType });
    console.log(JSON.stringify({
      event: 'integration_sync_run', connector: connectorType, workspace_id: conn.workspace_id,
      ok: result.ok, reason: result.reason || null, counts: result.counts || null,
    }));
  }
}

if (args.sync) {
  try { await runSyncForConnector(args.sync); }
  catch (e) { console.error(JSON.stringify({ event: 'integration_sync_error', error: String(e?.message || e) })); process.exit(1); }
  if (args.once || !process.argv.includes('--poll-ms')) process.exit(0);
}

while (!stopping) {
  try {
    const hooks = await processDueDeliveries(db, { limit: 25 });
    const mails = await processEmailQueue(db, { transport, limit: 25 });
    console.log(JSON.stringify({
      event: 'integrations_worker_tick',
      webhooks: hooks, email: mails, transport: transport.name,
    }));
  } catch (e) {
    console.error(JSON.stringify({ event: 'integrations_worker_error', error: String(e?.message || e) }));
    if (args.once) process.exit(1);
  }
  if (args.once) break;
  await sleep(args.pollMs);
}
console.log(JSON.stringify({ event: 'integrations_worker_stop', stopping }));
