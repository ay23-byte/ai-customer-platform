import { randomUUID } from 'node:crypto';
import { isOriginAllowed } from './env.js';

export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status; this.code = code; this.details = details;
  }
}
export const badRequest = (m, d) => new HttpError(400, 'bad_request', m, d);
export const unauthorized = (m = 'Authentication required') => new HttpError(401, 'unauthorized', m);
export const forbidden = (m = 'Not permitted') => new HttpError(403, 'forbidden', m);
export const notFound = (m = 'Not found') => new HttpError(404, 'not_found', m);
export const notConfigured = (what) => new HttpError(503, `${what}_not_configured`, `${what} is not configured on this server`);

export function requestId() { return randomUUID(); }
export function clientIp(req) {
  // X-Forwarded-For is attacker-controlled unless a trusted proxy sits in
  // front. Only honour it when the operator has declared one:
  // TRUST_PROXY_HEADERS=1 (any proxy that overwrites/appends correctly), or
  // automatically on Vercel (VERCEL=1; the edge appends the real client IP
  // last, so take the final hop, not a spoofable first entry). Rate-limit
  // keys and audit IP hashes depend on this not being spoofable.
  const trustProxy = process.env.TRUST_PROXY_HEADERS === '1' || process.env.VERCEL === '1';
  if (trustProxy) {
    const xf = req.headers['x-forwarded-for'];
    if (xf) {
      const parts = String(xf).split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length) return process.env.VERCEL === '1' ? parts[parts.length - 1] : parts[0];
    }
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cache-Control', 'no-store');
}

/**
 * CORS with an explicit origin allowlist (never `*` for authenticated APIs).
 * Returns true if the request has been fully handled (preflight).
 * opts.publicWidget: allow any origin (widget must work on customer sites)
 * but still echo back the concrete origin, never a bare wildcard with credentials.
 */
export function handleCors(req, res, { methods = 'GET, POST, PUT, DELETE, OPTIONS', publicWidget = false } = {}) {
  applySecurityHeaders(res);
  const origin = req.headers.origin;
  const allowed = publicWidget ? Boolean(origin) : (!origin || isOriginAllowed(origin));
  if (allowed && origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', methods);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Workspace-Id, Idempotency-Key');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  if (req.method === 'OPTIONS') {
    if (!allowed) { sendError(res, new HttpError(403, 'cors_origin_not_allowed', 'Origin not allowed')); return true; }
    res.statusCode = 204; res.end(); return true;
  }
  if (origin && !allowed) {
    sendError(res, new HttpError(403, 'cors_origin_not_allowed', 'Origin not allowed'));
    return true;
  }
  return false;
}

export function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(obj));
}
export function sendError(res, err) {
  if (err instanceof HttpError) {
    sendJson(res, err.status, { error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
  } else {
    console.error('[api] unhandled error', err?.message, err?.stack);
    sendJson(res, 500, { error: { code: 'internal_error', message: 'Internal server error' } });
  }
}
export function wrap(handler) {
  return async (req, res) => {
    try { await handler(req, res); }
    catch (err) { if (!res.headersSent) sendError(res, err); }
  };
}

export function requireMethod(req, ...methods) {
  if (!methods.includes(req.method)) throw new HttpError(405, 'method_not_allowed', `Method ${req.method} not allowed`);
}

// Read JSON body ourselves so behaviour is identical on Vercel and in local
// dev. Accepts an already-parsed body (Vercel) or a raw stream. Enforces a
// hard size cap to prevent resource-exhaustion abuse.
export async function readBody(req, { limitBytes = 1_000_000, raw = false } = {}) {
  if (req.rawBody !== undefined) return raw ? req.rawBody : safeJson(req.rawBody);
  if (req.body !== undefined && req.body !== null && req.body !== '') {
    if (raw) return typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    return typeof req.body === 'string' ? safeJson(req.body) : req.body;
  }
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limitBytes) throw new HttpError(413, 'payload_too_large', `Request body exceeds ${limitBytes} bytes`);
    chunks.push(chunk);
  }
  const buf = Buffer.concat(chunks);
  req.rawBody = buf;
  if (raw) return buf;
  if (!buf.length) return {};
  return safeJson(buf.toString('utf8'));
}
function safeJson(s) {
  try { return JSON.parse(s); } catch { throw badRequest('Request body must be valid JSON'); }
}

// --- In-memory rate limiting: FALLBACK only (used by ./ratelimit.js when
// the persistent Postgres limiter is unavailable). Per-instance sliding
// window; production limits are enforced in the DB (migration 0005). ------
const buckets = new Map();
export function rateLimit(key, { limit = 60, windowMs = 60_000 } = {}) {
  const now = Date.now();
  const hit = buckets.get(key);
  if (!hit || now - hit.start >= windowMs) {
    buckets.set(key, { start: now, count: 1 });
    return { allowed: true, remaining: limit - 1, resetAt: now + windowMs };
  }
  hit.count += 1;
  if (buckets.size > 10000) { // opportunistic cleanup
    for (const [k, v] of buckets) if (now - v.start >= windowMs) buckets.delete(k);
  }
  return { allowed: hit.count <= limit, remaining: Math.max(0, limit - hit.count), resetAt: hit.start + windowMs };
}
// enforceRateLimit lives in ./ratelimit.js (persistent DB-backed limiter
// with this in-memory limiter as fallback).
export function queryOf(req) {
  if (req.query && typeof req.query === 'object') return req.query;
  const url = new URL(req.url || '/', 'http://internal');
  return Object.fromEntries(url.searchParams.entries());
}
export function pagination(query, { maxLimit = 100 } = {}) {
  const limit = Math.min(maxLimit, Math.max(1, parseInt(query.limit || '50', 10) || 50));
  const offset = Math.max(0, parseInt(query.offset || '0', 10) || 0);
  return { limit, offset, range: [offset, offset + limit - 1] };
}
