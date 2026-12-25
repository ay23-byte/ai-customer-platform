import { handleCors, sendJson } from './_lib/http.js';
import { isDbConfigured, isBillingConfigured, configuredProviders } from './_lib/env.js';

// Liveness/readiness probe. Reports configuration booleans only — never
// secret values, URLs with keys, or internal topology.
export default async function handler(req, res) {
  if (handleCors(req, res, { methods: 'GET, OPTIONS' })) return;
  if (req.method !== 'GET') return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'GET only' } });
  const ai = configuredProviders();
  sendJson(res, 200, {
    status: 'ok', service: 'resolveai-api', time: new Date().toISOString(),
    database_configured: isDbConfigured(),
    ai_providers_configured: ai, // provider names only
    billing_configured: isBillingConfigured(),
    environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'development',
  });
}
