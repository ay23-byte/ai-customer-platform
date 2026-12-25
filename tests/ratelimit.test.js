import { describe, it, expect } from 'vitest';
import { enforceRateLimit } from '../api/_lib/ratelimit.js';
import { HttpError } from '../api/_lib/http.js';

// In the test environment no Supabase service credentials are configured,
// so enforceRateLimit exercises its documented in-memory fallback. The
// persistent Postgres path is covered by scripts/verify-postgres.py.
function mockRes() {
  return { headers: {}, setHeader(k, v) { this.headers[k] = v; } };
}
const uniq = () => `test-${Date.now()}-${Math.random().toString(36).slice(2)}`;

describe('enforceRateLimit (fallback path)', () => {
  it('allows up to the limit, then rejects with 429', async () => {
    const key = uniq();
    const r1 = await enforceRateLimit({}, mockRes(), key, { limit: 2, windowMs: 60_000 });
    expect(r1.allowed).toBe(true);
    const r2 = await enforceRateLimit({}, mockRes(), key, { limit: 2, windowMs: 60_000 });
    expect(r2.allowed).toBe(true);
    expect(r2.remaining).toBe(0);
    await expect(enforceRateLimit({}, mockRes(), key, { limit: 2, windowMs: 60_000 }))
      .rejects.toMatchObject({ status: 429, code: 'rate_limited' });
  });

  it('sets standard rate-limit headers', async () => {
    const res = mockRes();
    await enforceRateLimit({}, res, uniq(), { limit: 5, windowMs: 60_000 });
    expect(res.headers['X-RateLimit-Limit']).toBe('5');
    expect(res.headers['X-RateLimit-Remaining']).toBe('4');
    expect(Number(res.headers['X-RateLimit-Reset'])).toBeGreaterThan(0);
  });

  it('tracks different keys independently', async () => {
    const a = uniq(); const b = uniq();
    await enforceRateLimit({}, mockRes(), a, { limit: 1, windowMs: 60_000 });
    // b is a fresh bucket and must not be affected by a's exhaustion
    const rb = await enforceRateLimit({}, mockRes(), b, { limit: 1, windowMs: 60_000 });
    expect(rb.allowed).toBe(true);
    await expect(enforceRateLimit({}, mockRes(), a, { limit: 1, windowMs: 60_000 }))
      .rejects.toBeInstanceOf(HttpError);
  });
});
