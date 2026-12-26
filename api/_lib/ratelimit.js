import { HttpError, rateLimit } from './http.js';
import { serviceDb } from './db.js';
import { isServiceConfigured } from './env.js';

/**
 * Persistent distributed rate limiting (FINAL-005).
 *
 * Primary path: the `consume_rate_limit` Postgres RPC (migration 0005) —
 * fixed-window counters shared across all serverless instances, executed
 * atomically server-side with the service-role client.
 *
 * Fallback: if the service DB is not configured (local dev, unit tests) or
 * the RPC errors, degrade to the per-instance in-memory limiter in http.js
 * rather than failing open. Limits therefore always apply somewhere; the
 * fallback is weaker under multi-instance scale-out and is logged.
 */
export async function enforceRateLimit(req, res, key, { limit = 60, windowMs = 60_000 } = {}) {
  let r = null;
  if (isServiceConfigured()) {
    try {
      const { data, error } = await serviceDb().rpc('consume_rate_limit', {
        p_key: key,
        p_window_seconds: Math.max(1, Math.ceil(windowMs / 1000)),
        p_limit: limit,
      });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;
      if (row && typeof row.allowed === 'boolean') {
        r = {
          allowed: row.allowed,
          remaining: Number(row.remaining ?? 0),
          resetAt: new Date(row.reset_at).getTime(),
        };
      }
    } catch (e) {
      console.warn('[ratelimit] persistent limiter unavailable, using in-memory fallback:', e?.message || e);
      r = null;
    }
  }
  r ??= rateLimit(key, { limit, windowMs });
  res.setHeader?.('X-RateLimit-Limit', String(limit));
  res.setHeader?.('X-RateLimit-Remaining', String(r.remaining));
  res.setHeader?.('X-RateLimit-Reset', String(Math.ceil(r.resetAt / 1000)));
  if (!r.allowed) {
    throw new HttpError(429, 'rate_limited', 'Too many requests — slow down and retry shortly');
  }
  return r;
}
