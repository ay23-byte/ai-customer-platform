// Shared bounded-retry policy for deliveries, email and sync (05.5/05.8/05.22).
// Exponential backoff with a hard cap and a maximum attempt count; honouring
// Retry-After when a provider sends it (via nextDelayMs callers passing it in).

export const RETRY_POLICY = {
  maxAttempts: 5,
  baseDelayMs: 1_000,
  maxDelayMs: 60_000,
};

/** Delay before attempt number `attempt` (1-based, the attempt that just
 * failed). retryAfterMs (provider-supplied) wins but is capped. */
export function backoffMs(attempt, { baseDelayMs = RETRY_POLICY.baseDelayMs, maxDelayMs = RETRY_POLICY.maxDelayMs, retryAfterMs = null } = {}) {
  if (retryAfterMs != null && Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    return Math.min(Math.round(retryAfterMs), maxDelayMs);
  }
  const exp = baseDelayMs * 2 ** Math.max(0, attempt - 1);
  return Math.min(Math.round(exp), maxDelayMs);
}

export function nextAttemptStatus(attempts, policy = RETRY_POLICY) {
  return attempts >= policy.maxAttempts ? 'dead' : 'failed';
}

export function nextAttemptAt(attempts, { now = Date.now(), retryAfterMs = null, policy = RETRY_POLICY } = {}) {
  return new Date(now + backoffMs(attempts, { retryAfterMs, baseDelayMs: policy.baseDelayMs, maxDelayMs: policy.maxDelayMs })).toISOString();
}

/** Parse a Retry-After header (seconds or HTTP-date) to ms. */
export function parseRetryAfter(header, now = Date.now()) {
  if (!header) return null;
  const secs = Number(header);
  if (Number.isFinite(secs) && secs >= 0) return secs * 1000;
  const when = Date.parse(header);
  if (!Number.isNaN(when)) return Math.max(0, when - now);
  return null;
}
