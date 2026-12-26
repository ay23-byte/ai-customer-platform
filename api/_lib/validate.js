import { badRequest } from './http.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v) => typeof v === 'string' && UUID_RE.test(v);

export function reqString(body, field, { max = 5000, required = true, allowEmpty = false } = {}) {
  const v = body?.[field];
  if (v === undefined || v === null || v === '') {
    if (required && !allowEmpty) throw badRequest(`${field} is required`, { field });
    return v ?? '';
  }
  if (typeof v !== 'string') throw badRequest(`${field} must be a string`, { field });
  if (v.length > max) throw badRequest(`${field} exceeds ${max} characters`, { field });
  return v;
}
export function optString(body, field, { max = 5000, fallback = undefined } = {}) {
  const v = body?.[field];
  if (v === undefined || v === null) return fallback;
  if (typeof v !== 'string') throw badRequest(`${field} must be a string`, { field });
  if (v.length > max) throw badRequest(`${field} exceeds ${max} characters`, { field });
  return v;
}
export function optEnum(body, field, values, { fallback = undefined } = {}) {
  const v = body?.[field];
  if (v === undefined || v === null) return fallback;
  if (!values.includes(v)) throw badRequest(`${field} must be one of: ${values.join(', ')}`, { field });
  return v;
}
export function optInt(body, field, { min, max, fallback = undefined } = {}) {
  const v = body?.[field];
  if (v === undefined || v === null) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n)) throw badRequest(`${field} must be an integer`, { field });
  if (min !== undefined && n < min) throw badRequest(`${field} must be >= ${min}`, { field });
  if (max !== undefined && n > max) throw badRequest(`${field} must be <= ${max}`, { field });
  return n;
}
export function optBool(body, field, fallback = undefined) {
  const v = body?.[field];
  if (v === undefined || v === null) return fallback;
  if (typeof v !== 'boolean') throw badRequest(`${field} must be a boolean`, { field });
  return v;
}
export function reqUuid(body, field) {
  const v = body?.[field];
  if (!isUuid(v)) throw badRequest(`${field} must be a valid id`, { field });
  return v;
}
export function optUuid(body, field, fallback = null) {
  const v = body?.[field];
  if (v === undefined || v === null || v === '') return fallback;
  if (!isUuid(v)) throw badRequest(`${field} must be a valid id`, { field });
  return v;
}
/** Accepts '' (clear) or a bare https:// URL with no whitespace, quotes or
 * angle brackets (safe to store and later render as an img/anchor src). */
export function httpsUrlOrEmpty(body, field, { max = 2048 } = {}) {
  const v = optString(body, field, { max });
  if (v === undefined) return undefined;
  if (v === '') return '';
  if (!v.startsWith('https://') || /[\s<>"'`\\]/.test(v)) {
    throw badRequest(`${field} must be an https URL (or empty to clear)`, { field });
  }
  return v;
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function reqEmail(body, field = 'email') {
  const v = reqString(body, field, { max: 254 });
  if (!EMAIL_RE.test(v)) throw badRequest(`${field} must be a valid email address`, { field });
  return v.toLowerCase();
}
/** Allowlist-copy only known keys (prevents mass-assignment). */
export function pick(body, fields) {
  const out = {};
  for (const f of fields) if (body && body[f] !== undefined) out[f] = body[f];
  return out;
}
export function stringArray(body, field, { maxItems = 20, maxLen = 300, fallback = undefined } = {}) {
  const v = body?.[field];
  if (v === undefined || v === null) return fallback;
  if (!Array.isArray(v) || v.length > maxItems || v.some((x) => typeof x !== 'string' || x.length > maxLen)) {
    throw badRequest(`${field} must be an array of up to ${maxItems} short strings`, { field });
  }
  return v;
}

/** Sanitize a user-supplied search term before interpolating into PostgREST
 * ilike/or filters: strip filter-syntax characters (commas, parens, '*'),
 * ilike wildcards (% _) and backslashes, collapse whitespace, cap length. */
export function sanitizeSearch(v, max = 80) {
  const cleaned = String(v ?? '').replace(/[,()*%_\\]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.slice(0, max);
}
