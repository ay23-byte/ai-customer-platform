import { unauthorized, forbidden } from '../http.js';
import { serviceDb } from '../db.js';
import { enforceRateLimit } from '../ratelimit.js';
import { hashCredential } from './credentials.js';
import { hasScope } from './scopes.js';

// API-key authentication for the public REST API (TASK 05.3).
// Keys are presented as `Authorization: Bearer rw_live_...`, SHA-256 hashed
// for lookup, and checked for revocation + expiry on EVERY request. Unknown,
// revoked and expired keys are all rejected; error messages do not reveal
// which condition failed beyond the documented cases.

export const API_KEY_RATE_LIMIT = 300; // per minute, per key

function bearerToken(req) {
  const h = req.headers?.authorization || req.headers?.Authorization || '';
  const m = /^Bearer\s+(.+)$/i.exec(String(h).trim());
  return m ? m[1].trim() : null;
}

/**
 * Authenticate a request. Returns { keyId, workspaceId, scopes, name }.
 * Throws HttpError (401/429) on failure. `db` injectable for tests.
 */
export async function authenticateApiKey(req, res, { db = null, rateLimit = true } = {}) {
  const token = bearerToken(req);
  if (!token) throw unauthorized('API key required (Authorization: Bearer <key>)');
  const client = db || serviceDb();
  const { data: row, error } = await client.from('api_keys')
    .select('id, workspace_id, name, scopes, expires_at, revoked_at')
    .eq('key_hash', hashCredential(token))
    .maybeSingle();
  if (error) throw error;
  const now = new Date();
  if (!row) throw unauthorized('Invalid API key');
  if (row.revoked_at) throw unauthorized('API key has been revoked');
  if (row.expires_at && new Date(row.expires_at) <= now) throw unauthorized('API key has expired');
  if (rateLimit && res) {
    await enforceRateLimit(req, res, `apikey:${row.id}`, { limit: API_KEY_RATE_LIMIT, windowMs: 60_000 });
  }
  // Best-effort last-used stamp; never fail the request for it.
  try {
    await client.from('api_keys').update({ last_used_at: now.toISOString() }).eq('id', row.id);
  } catch { /* observability only */ }
  return { keyId: row.id, workspaceId: row.workspace_id, scopes: Array.isArray(row.scopes) ? row.scopes : [], name: row.name };
}

export function requireScope(auth, scope) {
  if (!hasScope(auth, scope)) {
    throw forbidden(`API key lacks required scope: ${scope}`);
  }
}
