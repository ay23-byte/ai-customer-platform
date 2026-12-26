// Central server-side configuration. Every secret is read here and never
// sent to the browser. Client-safe values use the VITE_ prefix only.
export function supabaseUrl() {
  return process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
}
export function supabaseAnonKey() {
  return process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
}
export function supabaseServiceKey() {
  return process.env.SUPABASE_SERVICE_ROLE_KEY || '';
}
// Placeholder detection (07.24/07.25): scripts/install.sh seeds .env from
// .env.example, whose values (https://YOUR_PROJECT.supabase.co,
// your-anon-key, sk_test_...) must count as NOT configured everywhere —
// health readiness, db factories, billing — so a fresh buyer gets honest
// *_not_configured 503s instead of network calls to a fake project.
// Single source of truth: scripts/check-env.mjs imports this too.
export function looksPlaceholder(v) {
  if (typeof v !== 'string') return true;
  const t = v.trim();
  if (!t) return true;
  return /your[-_]|example\.com|placeholder|\.\.\.$/i.test(t);
}
const isSet = (v) => !looksPlaceholder(v);
export const isDbConfigured = () => isSet(supabaseUrl()) && isSet(supabaseAnonKey());
export const isServiceConfigured = () => isSet(supabaseUrl()) && isSet(supabaseServiceKey());

export function appUrl() {
  return (process.env.APP_URL || '').replace(/\/$/, '');
}
// Comma-separated browser origins allowed to call authenticated APIs.
// Empty in production means: same-origin + APP_URL only (plus localhost in dev).
export function allowedOrigins() {
  const list = (process.env.APP_ALLOWED_ORIGINS || '')
    .split(',').map((s) => s.trim()).filter(Boolean);
  const url = appUrl();
  // A malformed APP_URL must never crash every CORS check (availability):
  // ignore it for origin purposes; snippet/checkout callers surface the
  // misconfiguration where it matters.
  if (url) { try { list.push(new URL(url).origin); } catch { /* ignore malformed APP_URL */ } }
  if (process.env.NODE_ENV !== 'production') {
    list.push('http://localhost:5173', 'http://127.0.0.1:5173');
  }
  return [...new Set(list)];
}
export function isOriginAllowed(origin) {
  if (!origin) return true; // non-browser / same-origin server calls
  if (process.env.ALLOW_ALL_ORIGINS === '1' && process.env.NODE_ENV !== 'production') return true;
  return allowedOrigins().includes(origin);
}

export function intEnv(name, fallback) {
  const v = parseInt(process.env[name] || '', 10);
  return Number.isFinite(v) ? v : fallback;
}
export function jsonEnv(name, fallback) {
  try { return process.env[name] ? JSON.parse(process.env[name]) : fallback; }
  catch { return fallback; }
}

// --- AI providers (server-side keys only) ---------------------------------
export const AI_PROVIDERS = ['openai', 'anthropic', 'gemini', 'openai-compatible'];
export function providerConfig(name, overrides = {}) {
  const p = (name || 'openai').toLowerCase();
  const conf = {
    openai: { apiKey: process.env.OPENAI_API_KEY || '', model: process.env.OPENAI_MODEL || 'gpt-4o-mini', baseUrl: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''), embeddingModel: process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small' },
    anthropic: { apiKey: process.env.ANTHROPIC_API_KEY || '', model: process.env.ANTHROPIC_MODEL || 'claude-3-5-haiku-latest', baseUrl: (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com/v1').replace(/\/$/, ''), embeddingModel: '' },
    gemini: { apiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY || '', model: process.env.GEMINI_MODEL || 'gemini-2.0-flash', baseUrl: (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, ''), embeddingModel: process.env.GEMINI_EMBEDDING_MODEL || 'text-embedding-004' },
    'openai-compatible': { apiKey: process.env.AI_COMPATIBLE_API_KEY || process.env.OPENAI_API_KEY || '', model: process.env.AI_COMPATIBLE_MODEL || '', baseUrl: (process.env.AI_COMPATIBLE_BASE_URL || '').replace(/\/$/, ''), embeddingModel: process.env.AI_COMPATIBLE_EMBEDDING_MODEL || '' },
  }[p];
  if (!conf) return null;
  if (overrides.model) conf.model = overrides.model;
  if (overrides.baseUrl) conf.baseUrl = String(overrides.baseUrl).replace(/\/$/, '');
  return { name: p, ...conf };
}
export function configuredProviders() {
  return AI_PROVIDERS.filter((p) => {
    const c = providerConfig(p);
    return c && isSet(c.apiKey) && (!c.baseUrl || c.baseUrl.startsWith('https://'));
  });
}
// Ordered fallback chain: agent/env primary first, then AI_FALLBACK_PROVIDERS.
export function parseProviderChain(primary, env = process.env) {
  const head = (primary || env.AI_PROVIDER || 'openai').toLowerCase();
  const rest = (env.AI_FALLBACK_PROVIDERS || '')
    .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return [...new Set([head, ...rest])].filter((p) => AI_PROVIDERS.includes(p));
}

// --- Billing (Stripe) -------------------------------------------------------
export const isBillingConfigured = () => isSet(process.env.STRIPE_SECRET_KEY);
export function stripePriceIds() {
  const fromJson = jsonEnv('STRIPE_PRICE_IDS', {});
  return {
    trial: fromJson.trial || process.env.STRIPE_PRICE_TRIAL || '',
    starter: fromJson.starter || process.env.STRIPE_PRICE_STARTER || '',
    professional: fromJson.professional || process.env.STRIPE_PRICE_PROFESSIONAL || '',
    business: fromJson.business || process.env.STRIPE_PRICE_BUSINESS || '',
  };
}
