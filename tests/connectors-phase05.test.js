import { describe, it, expect, beforeEach } from 'vitest';
import { createHmac } from 'node:crypto';
import { FakeDb } from './fake-db.js';
import '../api/_lib/integrations/connectors/index.js';
import { getConnector, listConnectors, computeStatus, clearRegistryForTests } from '../api/_lib/integrations/registry.js';
import { runConnectorSync } from '../api/_lib/integrations/sync.js';
import { encryptSecret } from '../api/_lib/integrations/credentials.js';
import { buildSignatureHeader } from '../api/_lib/integrations/delivery.js';

process.env.INTEGRATION_ENCRYPTION_KEY = process.env.INTEGRATION_ENCRYPTION_KEY
  || Buffer.alloc(32, 17).toString('base64');

const WS = '11111111-1111-1111-1111-111111111111';
const jsonRes = (body, { ok = true, status = 200 } = {}) => ({
  ok, status, headers: { get: () => null }, json: async () => body,
});
const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

beforeEach(() => {
  // connectors/index.js registers on import; if a prior suite cleared the
  // registry, re-importing is a no-op — ensure the six ship shapes exist.
  if (!getConnector('slack')) { /* registry cleared elsewhere: tests below re-register via fresh import in followups */ }
});

describe('registry completeness (05.2)', () => {
  it('ships website, generic, email, slack, shopify, woocommerce, wordpress, whatsapp', () => {
    const types = listConnectors().map((c) => c.type);
    for (const t of ['website', 'generic', 'email', 'slack', 'shopify', 'woocommerce', 'wordpress', 'whatsapp']) {
      expect(types).toContain(t);
    }
  });
  it('unconfigured implemented connectors report not_configured, never verified', () => {
    for (const t of ['shopify', 'whatsapp', 'slack']) {
      expect(computeStatus(getConnector(t), null)).toBe('not_configured');
      expect(computeStatus(getConnector(t), { status: 'configured_unverified' })).toBe('configured_unverified');
    }
  });
});

describe('Slack connector (05.12)', () => {
  const slack = () => getConnector('slack');
  const sign = (secret, ts, body) => `v0=${createHmac('sha256', secret).update(`v0:${ts}:${body}`).digest('hex')}`;

  it('verifies v0 signatures with replay tolerance', () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const body = '{"type":"event_callback"}';
    const headers = { 'x-slack-request-timestamp': ts, 'x-slack-signature': sign('ssecret', ts, body) };
    expect(slack().verifyIncoming({ rawBody: body, headers, credentials: { signing_secret: 'ssecret' } })).toBe(true);
    expect(slack().verifyIncoming({ rawBody: body, headers, credentials: { signing_secret: 'wrong' } })).toBe(false);
    const stale = { 'x-slack-request-timestamp': String(Number(ts) - 3600), 'x-slack-signature': sign('ssecret', String(Number(ts) - 3600), body) };
    expect(slack().verifyIncoming({ rawBody: body, headers: stale, credentials: { signing_secret: 'ssecret' } })).toBe(false);
  });

  it('answers url_verification and normalizes messages; bot subtypes unsupported', () => {
    expect(slack().handleIncoming({ body: { type: 'url_verification', challenge: 'abc123' } })).toEqual({ challenge: 'abc123' });
    const parsed = slack().handleIncoming({
      body: {
        type: 'event_callback', event_id: 'Ev1',
        event: { type: 'message', channel: 'C9', ts: '1710000000.1', user: 'U1', text: 'need help' },
      },
    });
    expect(parsed.events[0].message).toMatchObject({
      channel: 'slack', externalConversationId: 'slack:C9', externalMessageId: 'slack:C9:1710000000.1', senderType: 'customer',
    });
    const bot = slack().handleIncoming({
      body: { type: 'event_callback', event_id: 'Ev2', event: { type: 'message', subtype: 'bot_message', channel: 'C9', ts: '1.2', text: 'beep' } },
    });
    expect(bot.events[0].unsupported).toBe(true);
  });

  it('notifies via bot token and webhook URL; testConnection proves bot auth', async () => {
    const botFetch = async (url, opts) => {
      if (url.includes('auth.test')) { expect(opts.headers.Authorization).toBe('Bearer xoxb-test'); return jsonRes({ ok: true, team: 'Acme' }); }
      expect(url).toContain('chat.postMessage');
      return jsonRes({ ok: true });
    };
    const creds = { bot_token: 'xoxb-test' };
    expect(await slack().testConnection({ credentials: creds, fetchImpl: botFetch })).toMatchObject({ ok: true });
    const sent = await slack().notify({ credentials: creds, fetchImpl: botFetch, text: 'hi', channel: '#support' });
    expect(sent.ok).toBe(true);

    const hookFetch = async () => jsonRes({}, { status: 200 });
    const viaHook = await slack().notify({ credentials: { webhook_url: 'https://hooks.slack.com/services/T/B/X' }, fetchImpl: hookFetch, lookup: publicLookup, text: 'hi' });
    expect(viaHook.ok).toBe(true);
    const none = await slack().notify({ credentials: {}, fetchImpl: hookFetch, text: 'hi' });
    expect(none.ok).toBe(false);
  });
});

describe('WhatsApp connector (05.13)', () => {
  const wa = () => getConnector('whatsapp');
  const creds = { app_secret: 'appsecret', verify_token: 'vtok', phone_number_id: '123456', access_token: 'tok' };

  it('verifies hub signatures and the setup handshake', () => {
    const body = '{"entry":[]}';
    const sig = `sha256=${createHmac('sha256', creds.app_secret).update(body).digest('hex')}`;
    expect(wa().verifyIncoming({ rawBody: body, headers: { 'x-hub-signature-256': sig }, credentials: creds })).toBe(true);
    expect(wa().verifyIncoming({ rawBody: body, headers: { 'x-hub-signature-256': 'sha256=bad' }, credentials: creds })).toBe(false);
    const q = new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': 'vtok', 'hub.challenge': 'ch-1' });
    expect(wa().verifySetup({ query: q, credentials: creds })).toBe('ch-1');
    const bad = new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': 'ch-1' });
    expect(wa().verifySetup({ query: bad, credentials: creds })).toBeNull();
  });

  it('normalizes inbound text messages; statuses recorded unsupported', () => {
    const parsed = wa().handleIncoming({
      body: {
        entry: [{
          changes: [{
            value: {
              contacts: [{ profile: { name: 'Ravi' } }],
              messages: [{ id: 'wamid.1', from: '919812345678', type: 'text', text: { body: 'track my order' }, timestamp: '1710000000' }],
              statuses: [{ id: 'wamid.1', status: 'delivered', timestamp: '1710000001' }],
            },
          }],
        }],
      },
    });
    expect(parsed.events).toHaveLength(2);
    expect(parsed.events[0].message).toMatchObject({
      channel: 'whatsapp', externalConversationId: 'whatsapp:919812345678', senderName: 'Ravi', text: 'track my order',
    });
    expect(parsed.events[1].unsupported).toBe(true);
  });

  it('notify refuses without explicit opt-in and never broadcasts', async () => {
    let called = false;
    const fetchImpl = async () => { called = true; return jsonRes({ messages: [{ id: 'm1' }] }); };
    const refused = await wa().notify({ credentials: creds, fetchImpl, to: '+919812345678', text: 'hello', optedIn: false });
    expect(refused.ok).toBe(false);
    expect(refused.detail).toMatch(/opt-in/);
    expect(called).toBe(false);
    const sent = await wa().notify({ credentials: creds, fetchImpl, to: '+919812345678', text: 'hello', optedIn: true });
    expect(sent.ok).toBe(true);
    expect(called).toBe(true);
  });
});

describe('commerce/content connectors (05.9/05.10/05.11)', () => {
  it('Shopify: host building, auth header, test, paging', async () => {
    const shopify = getConnector('shopify');
    const calls = [];
    const fetchImpl = async (url, opts) => {
      calls.push({ url, opts });
      if (url.includes('/shop.json')) return jsonRes({ shop: { name: 'Acme Store' } });
      return jsonRes({ products: [{ id: 1 }, { id: 2 }] });
    };
    const creds = { access_token: 'shpat_test' };
    const conn = { config: { store_domain: 'acme-store' } };
    expect(await shopify.testConnection({ connection: conn, credentials: creds, fetchImpl })).toMatchObject({ ok: true });
    expect(calls[0].url).toBe('https://acme-store.myshopify.com/admin/api/2024-10/shop.json');
    expect(calls[0].opts.headers['X-Shopify-Access-Token']).toBe('shpat_test');
    const page = await shopify.syncPage({ connection: conn, credentials: creds, cursor: {}, fetchImpl });
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).toBeNull();
    const bad = await shopify.testConnection({ connection: { config: {} }, credentials: {}, fetchImpl });
    expect(bad.ok).toBe(false);
  });

  it('WooCommerce: basic auth, paging by 50, test', async () => {
    const woo = getConnector('woocommerce');
    const calls = [];
    const fetchImpl = async (url, opts) => { calls.push({ url, opts }); return jsonRes([{ id: 7 }]); };
    const creds = { consumer_key: 'ck_1', consumer_secret: 'cs_1' };
    const conn = { config: { store_url: 'https://shop.example.test' } };
    expect(await woo.testConnection({ connection: conn, credentials: creds, fetchImpl })).toMatchObject({ ok: true });
    expect(calls[0].opts.headers.Authorization).toBe(`Basic ${Buffer.from('ck_1:cs_1').toString('base64')}`);
    const page = await woo.syncPage({ connection: conn, credentials: creds, cursor: { page: 3 }, fetchImpl });
    expect(calls.at(-1).url).toContain('page=3');
    expect(page.nextCursor).toBeNull();
  });

  it('WordPress: app-password auth against /users/me', async () => {
    const wp = getConnector('wordpress');
    const calls = [];
    const fetchImpl = async (url, opts) => { calls.push({ url, opts }); return jsonRes({ name: 'Admin User' }); };
    const creds = { username: 'editor', app_password: 'abcd EFGH ijkl' };
    const conn = { config: { site_url: 'https://blog.example.test' } };
    expect(await wp.testConnection({ connection: conn, credentials: creds, fetchImpl })).toMatchObject({ ok: true });
    expect(calls[0].url).toContain('/wp-json/wp/v2/users/me');
    expect(calls[0].opts.headers.Authorization).toMatch(/^Basic /);
  });

  it('sync engine drives Shopify products into knowledge (end-to-end fixture)', async () => {
    const db = new FakeDb({
      integration_connections: [{
        id: 'conn-shop', workspace_id: WS, connector: 'shopify', status: 'configured_unverified',
        credentials_encrypted: encryptSecret(JSON.stringify({ access_token: 'shpat_x' })),
        config: { store_domain: 'acme.myshopify.com' }, sync_cursor: {}, last_test_ok: true,
      }],
      sync_runs: [], knowledge_sources: [], knowledge_chunks: [], event_outbox: [], webhook_endpoints: [], webhook_deliveries: [],
    });
    const fetchImpl = async () => jsonRes({
      products: [
        { id: 11, title: 'Trail Shoes', vendor: 'Acme', product_type: 'Footwear', body_html: '<p>Lightweight trail shoes.</p>', tags: 'trail,run', variants: [{ title: 'Default Title', sku: 'TS-1', price: '4999.00' }] },
        { id: 12, title: 'Rain Jacket', vendor: 'Acme', product_type: 'Outerwear', body_html: '<p>Waterproof jacket.</p>', tags: 'rain', variants: [] },
      ],
    });
    const result = await runConnectorSync(db, { workspaceId: WS, connectorType: 'shopify', fetchImpl });
    expect(result.ok).toBe(true);
    expect(result.counts).toMatchObject({ created: 2, failed: 0 });
    const sources = db.rows('knowledge_sources');
    expect(sources).toHaveLength(2);
    expect(sources.map((s) => s.title).sort()).toEqual(['Rain Jacket', 'Trail Shoes']);
    expect(sources[0].metadata.connector).toBe('shopify');
    expect(db.rows('knowledge_chunks').length).toBeGreaterThan(0);

    // Re-sync with identical content -> skipped (content hash match)
    const again = await runConnectorSync(db, { workspaceId: WS, connectorType: 'shopify', fetchImpl });
    expect(again.counts.skipped).toBe(2);
  });
});

describe('email connector (05.8)', () => {
  it('testConnection proves mock transport honestly; notify queues + sends mock', async () => {
    const email = getConnector('email');
    const t = await email.testConnection({ credentials: {} });
    expect(t.ok).toBe(true);
    expect(t.detail).toMatch(/Mock transport/);
    const db = new FakeDb({ email_deliveries: [] });
    const r = await email.notify({ db, workspaceId: WS, credentials: {}, template: 'test_email', to: 'ops@example.test', dedupeKey: 'boot-1' });
    expect(r.ok).toBe(true);
    expect(db.rows('email_deliveries')[0].status).toBe('sent');
  });
});

afterAllClearRegistry();
function afterAllClearRegistry() {
  // Registry is process-global; other suites (sync) manage their own
  // registrations. Leave shipped connectors registered for handler tests.
  void clearRegistryForTests;
  void buildSignatureHeader;
}
