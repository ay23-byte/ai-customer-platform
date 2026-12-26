// Phase 07.3 targeted coverage-raise tests for critical backend modules
// (auth, ratelimit DB path, audit, env, billing form builders, http body
// handling, validate branches, db factories, WP/Woo/Website connectors).
// DB access is through the Phase-05 vi.hoisted mock pattern + FakeDb —
// no live Supabase is contacted.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { FakeDb } from './fake-db.js';

const hoisted = vi.hoisted(() => ({
  serviceDb: null, userDb: null, anonDb: null, getUserResult: null,
}));
vi.mock('../api/_lib/db.js', () => ({
  serviceDb: () => hoisted.serviceDb,
  userDb: () => hoisted.userDb,
  anonDb: () => hoisted.anonDb,
}));

import {
  optInt, optBool, optEnum, reqUuid, optUuid, stringArray, pick, reqString, sanitizeSearch,
} from '../api/_lib/validate.js';
import {
  providerConfig, configuredProviders, parseProviderChain, stripePriceIds, intEnv, jsonEnv,
} from '../api/_lib/env.js';
import { readBody, pagination, sendError, HttpError, requireMethod } from '../api/_lib/http.js';
import {
  PLANS, getPlan, entitlementViolations, messagesRemaining,
  createCheckoutSession, createPortalSession,
} from '../api/_lib/billing.js';
import { bearerToken, verifyUser, requireWorkspace } from '../api/_lib/auth.js';
import { enforceRateLimit } from '../api/_lib/ratelimit.js';
import { logAudit } from '../api/_lib/audit.js';
import wordpress from '../api/_lib/integrations/connectors/wordpress.js';
import woocommerce from '../api/_lib/integrations/connectors/woocommerce.js';
import website from '../api/_lib/integrations/connectors/website.js';

const ENV_KEYS = [
  'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY',
  'STRIPE_SECRET_KEY', 'STRIPE_PRICE_IDS', 'STRIPE_PRICE_STARTER', 'STRIPE_PRICE_PROFESSIONAL',
  'STRIPE_PRICE_BUSINESS', 'STRIPE_PRICE_TRIAL',
  'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_AI_API_KEY',
  'AI_PROVIDER', 'AI_FALLBACK_PROVIDERS', 'TRUST_PROXY_HEADERS', 'VERCEL', 'APP_URL', 'APP_ALLOWED_ORIGINS',
];
let saved = {};
beforeEach(() => {
  saved = {};
  for (const k of ENV_KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  hoisted.serviceDb = null; hoisted.userDb = null; hoisted.anonDb = null; hoisted.getUserResult = null;
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  }
});
const WS = '11111111-1111-1111-1111-111111111111';
const fakeRes = () => ({
  headers: {}, statusCode: 200, body: null,
  setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
  end(s) { this.body = s; },
});
const serviceEnv = () => {
  process.env.SUPABASE_URL = 'https://proj.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-key';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
};

describe('validate branches (07.3)', () => {
  it('optInt coerces and bounds', () => {
    expect(optInt({ n: '42' }, 'n')).toBe(42);
    expect(optInt({ n: 7 }, 'n')).toBe(7);
    expect(optInt({}, 'n', { fallback: 3 })).toBe(3);
    expect(optInt({ n: null }, 'n', { fallback: 9 })).toBe(9);
    expect(() => optInt({ n: 3.5 }, 'n')).toThrow(/integer/);
    expect(() => optInt({ n: 'abc' }, 'n')).toThrow(/integer/);
    expect(() => optInt({ n: 1 }, 'n', { min: 2 })).toThrow(/>= 2/);
    expect(() => optInt({ n: 99 }, 'n', { max: 10 })).toThrow(/<= 10/);
  });
  it('optBool/optEnum strictness', () => {
    expect(optBool({ b: true }, 'b')).toBe(true);
    expect(optBool({}, 'b', false)).toBe(false);
    expect(() => optBool({ b: 'yes' }, 'b')).toThrow(/boolean/);
    expect(optEnum({ m: 'a' }, 'm', ['a', 'b'])).toBe('a');
    expect(optEnum({}, 'm', ['a'], { fallback: 'a' })).toBe('a');
    expect(() => optEnum({ m: 'z' }, 'm', ['a', 'b'])).toThrow(/one of/);
  });
  it('uuid helpers', () => {
    expect(reqUuid({ id: WS }, 'id')).toBe(WS);
    expect(() => reqUuid({ id: 'nope' }, 'id')).toThrow(/valid id/);
    expect(optUuid({ id: '' }, 'id', 'fb')).toBe('fb');
    expect(optUuid({}, 'id')).toBeNull();
    expect(() => optUuid({ id: 'x' }, 'id')).toThrow(/valid id/);
  });
  it('stringArray bounds', () => {
    expect(stringArray({ t: ['a', 'b'] }, 't')).toEqual(['a', 'b']);
    expect(stringArray({}, 't', { fallback: [] })).toEqual([]);
    expect(() => stringArray({ t: ['a', 'b', 'c'] }, 't', { maxItems: 2 })).toThrow(/array/);
    expect(() => stringArray({ t: ['toolong'] }, 't', { maxLen: 3 })).toThrow(/array/);
    expect(() => stringArray({ t: [1] }, 't')).toThrow(/array/);
    expect(() => stringArray({ t: 'nope' }, 't')).toThrow(/array/);
  });
  it('pick allowlists; reqString type/length; sanitizeSearch strips filter syntax', () => {
    expect(pick({ a: 1, b: 2, c: 3 }, ['a', 'c'])).toEqual({ a: 1, c: 3 });
    expect(() => reqString({ s: 42 }, 's')).toThrow(/must be a string/);
    expect(() => reqString({ s: 'abcdef' }, 's', { max: 3 })).toThrow(/exceeds/);
    expect(() => reqString({ s: '' }, 's')).toThrow(/required/);
    expect(reqString({ s: '' }, 's', { allowEmpty: true })).toBe('');
    expect(sanitizeSearch('a,b(c)d*e%f_g\\h')).toBe('a b c d e f g h');
    expect(sanitizeSearch('x'.repeat(200), 10)).toHaveLength(10);
  });
});

describe('env helpers (07.3)', () => {
  it('providerConfig defaults, overrides, unknown', () => {
    expect(providerConfig('nope')).toBeNull();
    const openai = providerConfig('openai');
    expect(openai.model).toBeTruthy();
    expect(openai.baseUrl.endsWith('/')).toBe(false);
    const custom = providerConfig('openai', { model: 'm1', baseUrl: 'https://gw.example.com/v1/' });
    expect(custom.model).toBe('m1');
    expect(custom.baseUrl).toBe('https://gw.example.com/v1');
  });
  it('configuredProviders requires https base URLs', () => {
    process.env.OPENAI_API_KEY = 'k';
    process.env.OPENAI_BASE_URL = 'http://insecure.example.com/v1';
    expect(configuredProviders()).not.toContain('openai');
    delete process.env.OPENAI_BASE_URL;
    expect(configuredProviders()).toContain('openai');
  });
  it('parseProviderChain dedupes and filters unknowns', () => {
    expect(parseProviderChain('anthropic', { AI_FALLBACK_PROVIDERS: 'gemini,anthropic,bogus' }))
      .toEqual(['anthropic', 'gemini']);
    expect(parseProviderChain(null, {})).toEqual(['openai']);
  });
  it('stripePriceIds JSON wins; malformed JSON falls back', () => {
    process.env.STRIPE_PRICE_IDS = '{"starter":"price_json"}';
    process.env.STRIPE_PRICE_STARTER = 'price_env';
    expect(stripePriceIds().starter).toBe('price_json');
    process.env.STRIPE_PRICE_IDS = '{broken';
    expect(stripePriceIds().starter).toBe('price_env');
  });
  it('intEnv/jsonEnv fallbacks', () => {
    expect(intEnv('NOPE_X', 7)).toBe(7);
    process.env.SOME_INT = '12';
    expect(intEnv('SOME_INT', 7)).toBe(12);
    process.env.SOME_INT = 'abc';
    expect(intEnv('SOME_INT', 7)).toBe(7);
    delete process.env.SOME_INT;
    expect(jsonEnv('NOPE_X', { a: 1 })).toEqual({ a: 1 });
    process.env.SOME_JSON = '{"a":2}';
    expect(jsonEnv('SOME_JSON', {})).toEqual({ a: 2 });
    process.env.SOME_JSON = '{broken';
    expect(jsonEnv('SOME_JSON', { d: 4 })).toEqual({ d: 4 });
    delete process.env.SOME_JSON;
  });
});

describe('http helpers (07.3)', () => {
  const streamReq = (chunks) => ({
    [Symbol.asyncIterator]: async function* () { for (const c of chunks) yield Buffer.from(c); },
  });
  it('readBody parses streams, raw mode returns Buffer, caps at 413', async () => {
    expect(await readBody(streamReq(['{"a":', '1}']))).toEqual({ a: 1 });
    const raw = await readBody(streamReq(['hello']), { raw: true });
    expect(Buffer.isBuffer(raw) && raw.toString()).toBe('hello');
    await expect(readBody(streamReq(['0123456789']), { limitBytes: 4 })).rejects.toMatchObject({ status: 413 });
    await expect(readBody(streamReq(['not json']))).rejects.toMatchObject({ status: 400 });
  });
  it('readBody passthrough for pre-parsed/raw bodies', async () => {
    expect(await readBody({ body: { x: 1 } })).toEqual({ x: 1 });
    expect(await readBody({ body: '{"x":2}' })).toEqual({ x: 2 });
    expect(await readBody({ rawBody: Buffer.from('{"y":3}') })).toEqual({ y: 3 });
    expect(await readBody({ rawBody: Buffer.from('raw') }, { raw: true }).then((b) => b.toString())).toBe('raw');
  });
  it('pagination clamps', () => {
    expect(pagination({}, { maxLimit: 100 })).toEqual({ limit: 50, offset: 0, range: [0, 49] });
    expect(pagination({ limit: '500', offset: '-3' }, { maxLimit: 100 }).limit).toBe(100);
    expect(pagination({ limit: '500', offset: '-3' }).offset).toBe(0);
    expect(pagination({ limit: '10', offset: '20' })).toEqual({ limit: 10, offset: 20, range: [20, 29] });
  });
  it('sendError genericizes unknown errors; requireMethod 405', () => {
    const res = fakeRes();
    sendError(res, new Error('db exploded at secret-table'));
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('secret-table');
    const res2 = fakeRes();
    sendError(res2, new HttpError(422, 'nope', 'Safe message', { field: 'x' }));
    expect(res2.statusCode).toBe(422);
    expect(res2.body).toContain('Safe message');
    expect(res2.body).toContain('"field":"x"');
    expect(() => requireMethod({ method: 'DELETE' }, 'GET')).toThrow(expect.objectContaining({ status: 405 }));
  });
});

describe('billing form builders (07.3)', () => {
  const okFetch = (capture, json = { id: 'cs_1', url: 'https://checkout.stripe.com/x' }) => async (url, opts) => {
    capture.url = url; capture.opts = opts;
    return { ok: true, status: 200, json: async () => json };
  };
  it('checkout session posts subscription form with workspace metadata', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_x';
    process.env.STRIPE_PRICE_STARTER = 'price_123';
    const cap = {};
    const out = await createCheckoutSession({
      workspaceId: WS, planKey: 'starter', successUrl: 'https://app.example.com/ok',
      cancelUrl: 'https://app.example.com/no', customerEmail: 'a@b.co', fetchImpl: okFetch(cap),
    });
    expect(out.id).toBe('cs_1');
    expect(cap.url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(cap.opts.headers.Authorization).toBe('Bearer sk_test_x');
    expect(cap.opts.body.get('mode')).toBe('subscription');
    expect(cap.opts.body.get('line_items[0][price]')).toBe('price_123');
    expect(cap.opts.body.get('metadata[workspace_id]')).toBe(WS);
    expect(cap.opts.body.get('metadata[plan]')).toBe('starter');
    expect(cap.opts.body.get('client_reference_id')).toBe(WS);
  });
  it('checkout without configured price fails 503; portal needs customer', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_x';
    await expect(createCheckoutSession({
      workspaceId: WS, planKey: 'business', successUrl: 's', cancelUrl: 'c', fetchImpl: okFetch({}),
    })).rejects.toMatchObject({ status: 503 });
    await expect(createPortalSession({ customerId: null, returnUrl: 'r', fetchImpl: okFetch({}) }))
      .rejects.toMatchObject({ status: 400 });
    const cap = {};
    await createPortalSession({ customerId: 'cus_9', returnUrl: 'https://app.example.com/b', fetchImpl: okFetch(cap, { id: 'bps_1' }) });
    expect(cap.url).toBe('https://api.stripe.com/v1/billing_portal/sessions');
    expect(cap.opts.body.get('customer')).toBe('cus_9');
  });
  it('stripe non-ok surfaces billing_provider_error 502', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_x';
    const badFetch = async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'Invalid API Key' } }) });
    await expect(createPortalSession({ customerId: 'cus_9', returnUrl: 'r', fetchImpl: badFetch }))
      .rejects.toMatchObject({ status: 502, code: 'billing_provider_error' });
  });
  it('plan entitlements', () => {
    expect(getPlan('nope')).toBe(PLANS.trial);
    const sub = { plan_name: 'professional' };
    const violations = entitlementViolations({ subscription: sub, agentCount: 9999, seatCount: 9999, messagesUsed: 99999999 });
    expect(violations).toHaveLength(3);
    expect(violations.join(' ')).toMatch(/Agent limit/);
    expect(violations.join(' ')).toMatch(/Seat limit/);
    expect(violations.join(' ')).toMatch(/AI message allowance/);
    expect(entitlementViolations({ subscription: sub, agentCount: 0, seatCount: 0, messagesUsed: 0 })).toEqual([]);
    expect(messagesRemaining(sub, 99999999)).toBe(0);
    expect(messagesRemaining(null, 0)).toBe(PLANS.trial.includedMessages);
  });
});

describe('auth helpers with mocked Supabase (07.3)', () => {
  const req = (headers = {}) => ({ headers, query: {}, body: {} });
  it('bearerToken parsing', () => {
    expect(bearerToken(req({ authorization: 'Bearer abc.def' }))).toBe('abc.def');
    expect(bearerToken(req({ authorization: 'bearer  spaced ' }))).toBe('spaced');
    expect(bearerToken(req({ authorization: 'Basic xyz' }))).toBeNull();
    expect(bearerToken(req())).toBeNull();
  });
  it('verifyUser rejects missing/invalid tokens with 401', async () => {
    hoisted.anonDb = { auth: { getUser: async () => ({ data: { user: null }, error: { message: 'bad jwt' } }) } };
    hoisted.userDb = new FakeDb({});
    await expect(verifyUser(req())).rejects.toMatchObject({ status: 401 });
    await expect(verifyUser(req({ authorization: 'Bearer junk' }))).rejects.toMatchObject({ status: 401 });
  });
  it('requireWorkspace enforces RBAC + role validity', async () => {
    hoisted.anonDb = { auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'a@b.co' } }, error: null }) } };
    const mkDb = (role) => new FakeDb({
      workspace_members: [{ workspace_id: WS, user_id: 'u1', role }],
    });
    // viewer may not manage settings
    hoisted.userDb = mkDb('viewer');
    await expect(requireWorkspace(req({ authorization: 'Bearer t' }), { permission: 'settings:manage' }))
      .rejects.toMatchObject({ status: 403 });
    // agent may reply to conversations
    hoisted.userDb = mkDb('agent');
    const ok = await requireWorkspace(req({ authorization: 'Bearer t', 'x-workspace-id': WS }), { permission: 'conversations:reply' });
    expect(ok.workspaceId).toBe(WS);
    expect(ok.role).toBe('agent');
    // bogus stored role is refused outright
    hoisted.userDb = mkDb('superuser');
    await expect(requireWorkspace(req({ authorization: 'Bearer t' }))).rejects.toMatchObject({ status: 403 });
  });
});

describe('ratelimit DB path (07.3)', () => {
  const req = () => ({ headers: {}, socket: { remoteAddress: '198.51.100.3' } });
  const key = () => `rl:${Math.random().toString(36).slice(2)}`;
  it('uses consume_rate_limit RPC + sets headers when configured', async () => {
    serviceEnv();
    hoisted.serviceDb = { rpc: async () => ({ data: [{ allowed: true, remaining: 4, reset_at: new Date(Date.now() + 60000).toISOString() }], error: null }) };
    const res = fakeRes();
    const r = await enforceRateLimit(req(), res, key(), { limit: 5, windowMs: 60000 });
    expect(r.allowed).toBe(true);
    expect(res.headers['x-ratelimit-limit']).toBe('5');
    expect(res.headers['x-ratelimit-remaining']).toBe('4');
  });
  it('RPC denial throws 429; RPC error falls back to memory', async () => {
    serviceEnv();
    hoisted.serviceDb = { rpc: async () => ({ data: [{ allowed: false, remaining: 0, reset_at: new Date().toISOString() }], error: null }) };
    await expect(enforceRateLimit(req(), fakeRes(), key(), { limit: 5, windowMs: 60000 }))
      .rejects.toMatchObject({ status: 429 });
    hoisted.serviceDb = { rpc: async () => ({ data: null, error: { message: 'rpc down' } }) };
    const k = key();
    await enforceRateLimit(req(), fakeRes(), k, { limit: 1, windowMs: 60000 });
    await expect(enforceRateLimit(req(), fakeRes(), k, { limit: 1, windowMs: 60000 }))
      .rejects.toMatchObject({ status: 429 });
  });
});

describe('audit logging (07.3)', () => {
  const req = () => ({ headers: {}, socket: { remoteAddress: '203.0.113.5' } });
  it('skips silently when service key absent', async () => {
    hoisted.serviceDb = new FakeDb({});
    expect(await logAudit(req(), { action: 'x.y' })).toBe(false);
  });
  it('writes hashed-IP row when configured', async () => {
    serviceEnv();
    hoisted.serviceDb = new FakeDb({});
    const ok = await logAudit(req(), {
      workspaceId: WS, actorId: 'u1', action: 'ticket.updated', targetType: 'ticket', targetId: 't1', metadata: { to: 'resolved' },
    });
    expect(ok).toBe(true);
    const row = hoisted.serviceDb.rows('audit_logs')[0];
    expect(row.action).toBe('ticket.updated');
    expect(row.workspace_id).toBe(WS);
    expect(row.ip_hash).toMatch(/^[0-9a-f]{16}$/);
    expect(row.metadata).toEqual({ to: 'resolved' });
  });
  it('returns false (never throws) when insert fails', async () => {
    serviceEnv();
    hoisted.serviceDb = { from: () => ({ insert: async () => { throw new Error('insert boom'); } }) };
    expect(await logAudit(req(), { action: 'x.y' })).toBe(false);
  });
});

describe('db factories against the REAL module (07.3)', () => {
  it('throws 503 *_not_configured without env; caches service client with env', async () => {
    const realDb = await vi.importActual('../api/_lib/db.js');
    expect(() => realDb.serviceDb()).toThrow(expect.objectContaining({ status: 503 }));
    expect(() => realDb.userDb('t')).toThrow(expect.objectContaining({ status: 503 }));
    expect(() => realDb.anonDb()).toThrow(expect.objectContaining({ status: 503 }));
    serviceEnv();
    const a = realDb.serviceDb();
    const b = realDb.serviceDb();
    expect(a).toBe(b);
    expect(typeof a.from).toBe('function');
    expect(typeof realDb.userDb('tok').from).toBe('function');
  });
});

describe('connector contracts: wordpress / woocommerce / website (07.3)', () => {
  const wpFetch = (capture, json, ok = true, status = 200) => async (url, opts) => {
    capture.url = url; capture.opts = opts;
    return { ok, status, json: async () => json };
  };
  it('wordpress testConnection gates config/credentials then verifies', async () => {
    const conn = { config: {} };
    expect((await wordpress.testConnection({ connection: conn, credentials: {}, fetchImpl: wpFetch({}, {}) })).ok).toBe(false);
    const conn2 = { config: { site_url: 'https://wp.example.com' } };
    expect((await wordpress.testConnection({ connection: conn2, credentials: {}, fetchImpl: wpFetch({}, {}) })).ok).toBe(false);
    const cap = {};
    const good = await wordpress.testConnection({
      connection: conn2, credentials: { username: 'u', app_password: 'p' },
      fetchImpl: wpFetch(cap, { name: 'Site Admin' }),
    });
    expect(good.ok).toBe(true);
    expect(good.detail).toContain('Site Admin');
    expect(cap.url).toContain('/wp-json/wp/v2/users/me');
    expect(cap.opts.headers.Authorization).toMatch(/^Basic /);
    const bad = await wordpress.testConnection({
      connection: conn2, credentials: { username: 'u', app_password: 'p' },
      fetchImpl: wpFetch({}, {}, false, 401),
    });
    expect(bad.ok).toBe(false);
    expect(bad.detail).toContain('401');
  });
  it('wordpress syncPage paginates and applyItem imports into knowledge', async () => {
    const conn = { config: { site_url: 'https://wp.example.com' } };
    const creds = { username: 'u', app_password: 'p' };
    const posts = [{ id: 7, title: { rendered: 'Hello' }, content: { rendered: '<p>World</p>' }, link: 'https://wp.example.com/p7' }];
    const page = await wordpress.syncPage({ connection: conn, credentials: creds, cursor: null, fetchImpl: wpFetch({}, posts) });
    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toBeNull();
    const fifty = await wordpress.syncPage({
      connection: conn, credentials: creds, cursor: { page: 3 },
      fetchImpl: wpFetch({}, Array.from({ length: 50 }, (_, i) => ({ id: i }))),
    });
    expect(fifty.nextCursor).toEqual({ page: 4 });
    await expect(wordpress.syncPage({ connection: conn, credentials: creds, fetchImpl: wpFetch({}, {}, false, 500) }))
      .rejects.toThrow(/500/);
    const db = new FakeDb({});
    await wordpress.applyItem({ db, workspaceId: WS, item: posts[0] });
    expect(db.rows('knowledge_sources')).toHaveLength(1);
    expect(db.rows('knowledge_sources')[0].workspace_id).toBe(WS);
  });
  it('woocommerce gates and verifies; syncPage throws unconfigured', async () => {
    const conn = { config: { store_url: 'https://shop.example.com' } };
    const creds = { consumer_key: 'ck', consumer_secret: 'cs' };
    const good = await woocommerce.testConnection({ connection: conn, credentials: creds, fetchImpl: wpFetch({}, {}) });
    expect(good.ok).toBe(true);
    expect((await woocommerce.testConnection({ connection: { config: {} }, credentials: creds, fetchImpl: wpFetch({}, {}) })).ok).toBe(false);
    await expect(woocommerce.syncPage({ connection: conn, credentials: {}, fetchImpl: wpFetch({}, []) }))
      .rejects.toThrow(/not configured/);
    const page = await woocommerce.syncPage({ connection: conn, credentials: creds, cursor: null, fetchImpl: wpFetch({}, [{ id: 1, name: 'Mug' }]) });
    expect(page.items[0].name).toBe('Mug');
  });
  it('woocommerce syncPage paginates, errors map, applyItem renders product text into knowledge', async () => {
    const conn = { config: { store_url: 'https://shop.example.com' } };
    const creds = { consumer_key: 'ck', consumer_secret: 'cs' };
    await expect(woocommerce.syncPage({ connection: { config: {} }, credentials: creds, fetchImpl: wpFetch({}, []) }))
      .rejects.toThrow(/store_url is not configured/);
    await expect(woocommerce.syncPage({ connection: conn, credentials: creds, fetchImpl: wpFetch({}, {}, false, 503) }))
      .rejects.toThrow(/503/);
    const fifty = await woocommerce.syncPage({
      connection: conn, credentials: creds, cursor: { page: 2 },
      fetchImpl: wpFetch({}, Array.from({ length: 50 }, (_, i) => ({ id: i }))),
    });
    expect(fifty.nextCursor).toEqual({ page: 3 });
    const db = new FakeDb({});
    const item = {
      id: 42, name: 'Trail Mug', sku: 'TM-42', price: '19.99', stock_status: 'instock',
      short_description: '<p>Insulated <b>steel</b> mug</p>', permalink: 'https://shop.example.com/p/tm-42',
      attributes: [{ name: 'Size', options: ['350ml', '500ml'] }, { name: 'Color', options: ['Red'] }],
    };
    await woocommerce.applyItem({ db, workspaceId: WS, item });
    const rows = db.rows('knowledge_sources');
    expect(rows).toHaveLength(1);
    expect(rows[0].workspace_id).toBe(WS);
    const content = rows[0].content || rows[0].text || '';
    expect(content).toContain('Trail Mug');
    expect(content).toContain('SKU TM-42');
    expect(content).toContain('Size: 350ml, 500ml');
    expect(content).toContain('Insulated');
    expect(content).not.toContain('<b>');
  });
  it('connectors/index.js registers every shipped connector (07.3)', async () => {
    await import('../api/_lib/integrations/connectors/index.js');
    const { listConnectors } = await import('../api/_lib/integrations/registry.js');
    const types = listConnectors().map((c) => c.type).sort();
    expect(types).toEqual(['email', 'generic', 'shopify', 'slack', 'website', 'whatsapp', 'woocommerce', 'wordpress']);
  });
  it('website testConnection reflects widget_configurations state', async () => {
    const missing = new FakeDb({});
    expect((await website.testConnection({ db: missing, workspaceId: WS })).ok).toBe(false);
    const enabled = new FakeDb({ widget_configurations: [{ id: 'w1', workspace_id: WS, enabled: true }] });
    expect((await website.testConnection({ db: enabled, workspaceId: WS })).ok).toBe(true);
    const disabled = new FakeDb({ widget_configurations: [{ id: 'w1', workspace_id: WS, enabled: false }] });
    const d = await website.testConnection({ db: disabled, workspaceId: WS });
    expect(d.ok).toBe(true);
    expect(d.detail).toMatch(/disabled/);
  });
});
