import { readFileSync } from 'node:fs';
import { handleCors, sendJson } from './_lib/http.js';
import { isDbConfigured, isBillingConfigured, configuredProviders } from './_lib/env.js';
import { anonDb } from './_lib/db.js';

// Liveness/readiness probe (07.25). Reports configuration booleans only —
// never secret values, URLs with keys, or internal topology. Liveness is
// always 200 while the process runs; readiness consumers should check
// `database_reachable`. `version` comes from package.json when readable
// (standalone server / repo checkout), else APP_VERSION env, else 'unknown'.
let APP_VERSION = process.env.APP_VERSION || 'unknown';
try {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  if (pkg?.version) APP_VERSION = pkg.version;
} catch { /* serverless bundling may not expose the file; env fallback above */ }

async function databaseReachable(timeoutMs = 2000) {
  if (!isDbConfigured()) return false;
  try {
    await Promise.race([
      anonDb().from('workspaces').select('id', { count: 'exact', head: true }).limit(0),
      new Promise((_, reject) => setTimeout(() => reject(new Error('db probe timeout')), timeoutMs)),
    ]);
    return true;
  } catch { return false; }
}

export default async function handler(req, res) {
  if (handleCors(req, res, { methods: 'GET, OPTIONS' })) return;
  if (req.method !== 'GET') return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'GET only' } });
  const ai = configuredProviders();
  sendJson(res, 200, {
    status: 'ok', service: 'resolveai-api', version: APP_VERSION,
    time: new Date().toISOString(),
    database_configured: isDbConfigured(),
    database_reachable: await databaseReachable(),
    ai_providers_configured: ai, // provider names only
    billing_configured: isBillingConfigured(),
    environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'development',
  });
}
