import { createHmac } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import {
  signPayload, buildSignatureHeader, verifyWebhookSignature, buildEnvelope,
  enqueueDeliveries, dispatchEvent, processDueDeliveries, manualRetryDelivery,
  resolveEndpointSecret,
} from '../api/_lib/integrations/delivery.js';
import { queueEmail, processEmailQueue, createMockTransport, renderTemplate, escapeHtml } from '../api/_lib/integrations/email.js';
import { FakeDb } from './fake-db.js';

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
const privateLookup = async () => [{ address: '127.0.0.1', family: 4 }];
const okFetch = async () => ({ ok: true, status: 200, headers: { get: () => null } });
const failFetch = async () => ({ ok: false, status: 500, headers: { get: () => null } });

const WS = 'ws-1';
const endpoint = (over = {}) => ({
  id: 'ep-1', workspace_id: WS, url: 'https://hooks.example.test/incoming',
  events: ['ticket.created'], active: true, signing_secret: 'test-secret', ...over,
});
const event = (over = {}) => ({
  id: 'ev-1', workspace_id: WS, type: 'ticket.created', schema_version: 1,
  resource_type: 'ticket', resource_id: 't-1', payload: { ticket_id: 't-1', status: 'open' },
  created_at: '2026-01-01T00:00:00.000Z', ...over,
});

describe('webhook signatures (05.5)', () => {
  it('signs t=,v1= and verifies within tolerance; rejects tamper/stale', () => {
    const body = JSON.stringify({ a: 1 });
    const ts = 1_700_000_000;
    const header = buildSignatureHeader('s3cret', ts, body);
    expect(header.startsWith('t=1700000000,v1=')).toBe(true);
    expect(verifyWebhookSignature('s3cret', header, body, { nowSec: ts + 10 })).toBe(true);
    expect(verifyWebhookSignature('s3cret', header, `${body} `, { nowSec: ts + 10 })).toBe(false);
    expect(verifyWebhookSignature('s3cret', header, body, { nowSec: ts + 9999 })).toBe(false);
    expect(verifyWebhookSignature('wrong', header, body, { nowSec: ts })).toBe(false);
    // legacy sha256= form: HMAC over the raw body only
    void signPayload;
    const legacyHeader = `sha256=${createHmac('sha256', 's3cret').update(body).digest('hex')}`;
    expect(verifyWebhookSignature('s3cret', legacyHeader, body, { nowSec: ts })).toBe(true);
  });
  it('builds the documented envelope without secrets', () => {
    const env = buildEnvelope(event({ payload: { ticket_id: 't-1' } }));
    expect(env.type).toBe('ticket.created');
    expect(env.data.ticket_id).toBe('t-1');
    expect(JSON.stringify(env)).not.toContain('secret');
  });
  it('resolves legacy plaintext and encrypted endpoint secrets', () => {
    expect(resolveEndpointSecret(endpoint())).toBe('test-secret');
    expect(resolveEndpointSecret({ signing_secret: '', signing_secret_encrypted: null })).toBeNull();
  });
});

describe('delivery engine (05.5)', () => {
  it('fans out only to subscribed active endpoints and delivers signed POSTs', async () => {
    const db = new FakeDb({
      webhook_endpoints: [
        endpoint(),
        endpoint({ id: 'ep-2', events: ['conversation.resolved'] }),
        endpoint({ id: 'ep-3', active: false }),
      ],
      event_outbox: [event()],
      webhook_deliveries: [],
    });
    const calls = [];
    const fetchImpl = async (url, opts) => { calls.push({ url, opts }); return okFetch(); };
    const result = await dispatchEvent(db, event(), { fetchImpl, lookup: publicLookup });
    expect(result).toMatchObject({ enqueued: 1, delivered: 1, failed: 0, dead: 0 });
    expect(calls).toHaveLength(1);
    const header = calls[0].opts.headers['X-ResolveAI-Signature'];
    expect(verifyWebhookSignature('test-secret', header, calls[0].opts.body)).toBe(true);
    const rows = db.rows('webhook_deliveries');
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('delivered');
    expect(rows[0].attempts).toBe(1);
    expect(rows[0].response_status).toBe(200);
  });

  it('enqueue is idempotent per (endpoint,event)', async () => {
    const db = new FakeDb({ webhook_endpoints: [endpoint()], event_outbox: [event()], webhook_deliveries: [] });
    await enqueueDeliveries(db, event());
    const again = await enqueueDeliveries(db, event());
    expect(again).toHaveLength(0);
    expect(db.rows('webhook_deliveries')).toHaveLength(1);
  });

  it('retries failed deliveries with backoff, then marks dead at max attempts', async () => {
    const db = new FakeDb({
      webhook_endpoints: [endpoint()],
      event_outbox: [event()],
      webhook_deliveries: [{
        id: 'd-1', workspace_id: WS, endpoint_id: 'ep-1', event_id: 'ev-1', event_type: 'ticket.created',
        status: 'failed', attempts: 2, next_attempt_at: new Date().toISOString(), created_at: new Date().toISOString(),
      }],
    });
    const first = await processDueDeliveries(db, { fetchImpl: failFetch, lookup: publicLookup });
    expect(first).toMatchObject({ attempted: 1, failed: 1 });
    let row = db.rows('webhook_deliveries')[0];
    expect(row.attempts).toBe(3);
    expect(row.next_attempt_at > new Date().toISOString()).toBe(true);

    // Exhaust the budget
    row.attempts = 4; row.next_attempt_at = new Date().toISOString();
    const second = await processDueDeliveries(db, { fetchImpl: failFetch, lookup: publicLookup });
    expect(second).toMatchObject({ attempted: 1, dead: 1 });
    row = db.rows('webhook_deliveries')[0];
    expect(row.status).toBe('dead');
    expect(row.attempts).toBe(5);
  });

  it('manual retry resets budget and can deliver', async () => {
    const db = new FakeDb({
      webhook_endpoints: [endpoint()],
      event_outbox: [event()],
      webhook_deliveries: [{
        id: 'd-9', workspace_id: WS, endpoint_id: 'ep-1', event_id: 'ev-1', event_type: 'ticket.created',
        status: 'dead', attempts: 5, next_attempt_at: new Date().toISOString(), created_at: new Date().toISOString(),
      }],
    });
    const result = await manualRetryDelivery(db, WS, 'd-9', { fetchImpl: okFetch, lookup: publicLookup });
    expect(result.status).toBe('delivered');
    expect(result.delivery.status).toBe('delivered');
    expect(result.delivery.attempts).toBe(1);
  });

  it('SSRF: hosts resolving to private addresses are never fetched', async () => {
    const db = new FakeDb({ webhook_endpoints: [endpoint()], event_outbox: [event()], webhook_deliveries: [] });
    let fetched = false;
    const fetchImpl = async () => { fetched = true; return okFetch(); };
    const result = await dispatchEvent(db, event(), { fetchImpl, lookup: privateLookup });
    expect(fetched).toBe(false);
    expect(result.failed).toBe(1);
    expect(db.rows('webhook_deliveries')[0].error).toMatch(/private|resolve/i);
  });

  it('honours Retry-After on 429 (capped)', async () => {
    const db = new FakeDb({
      webhook_endpoints: [endpoint()],
      event_outbox: [event()],
      webhook_deliveries: [{
        id: 'd-2', workspace_id: WS, endpoint_id: 'ep-1', event_id: 'ev-1', event_type: 'ticket.created',
        status: 'pending', attempts: 0, next_attempt_at: new Date().toISOString(), created_at: new Date().toISOString(),
      }],
    });
    const fetchImpl = async () => ({ ok: false, status: 429, headers: { get: (h) => (h === 'retry-after' ? '120' : null) } });
    await processDueDeliveries(db, { fetchImpl, lookup: publicLookup });
    const row = db.rows('webhook_deliveries')[0];
    const delayMs = new Date(row.next_attempt_at).getTime() - Date.now();
    expect(delayMs).toBeLessThanOrEqual(60_000); // capped
    expect(delayMs).toBeGreaterThan(30_000);
  });
});

describe('email queue + mock transport (05.8)', () => {
  it('renders templates with HTML escaping', () => {
    const r = renderTemplate('ticket_created', { title: '<script>x</script>', description: 'a & b', ticket_id: 't-1' });
    expect(r.subject).toBe('Ticket created: <script>x</script>');
    expect(r.html).not.toContain('<script>x</script>');
    expect(r.html).toContain('&lt;script&gt;');
    expect(escapeHtml('"q"')).toBe('&quot;q&quot;');
    expect(() => renderTemplate('nope')).toThrow(/unknown email template/);
  });
  it('queues idempotently and sends via mock transport with ledger update', async () => {
    const db = new FakeDb({ email_deliveries: [] });
    const transport = createMockTransport();
    const q1 = await queueEmail(db, { workspaceId: WS, template: 'test_email', to: 'a@example.test', dedupeKey: 'k-1' });
    const q2 = await queueEmail(db, { workspaceId: WS, template: 'test_email', to: 'a@example.test', dedupeKey: 'k-1' });
    expect(q1.deduped).toBe(false);
    expect(q2.deduped).toBe(true);
    const counts = await processEmailQueue(db, { transport });
    expect(counts).toMatchObject({ attempted: 1, sent: 1 });
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0].to).toBe('a@example.test');
    const row = db.rows('email_deliveries')[0];
    expect(row.status).toBe('sent');
    expect(row.transport).toBe('mock');
  });
  it('failed sends retry then die at the attempt bound', async () => {
    const db = new FakeDb({ email_deliveries: [] });
    await queueEmail(db, { workspaceId: WS, template: 'test_email', to: 'b@example.test', dedupeKey: 'k-2' });
    const boom = { name: 'mock', send: async () => { throw new Error('transport down'); } };
    for (let i = 0; i < 5; i++) {
      const row = db.rows('email_deliveries')[0];
      row.next_attempt_at = new Date().toISOString();
      await processEmailQueue(db, { transport: boom });
    }
    const row = db.rows('email_deliveries')[0];
    expect(row.status).toBe('dead');
    expect(row.attempts).toBe(5);
    expect(row.error).toContain('transport down');
  });
});
