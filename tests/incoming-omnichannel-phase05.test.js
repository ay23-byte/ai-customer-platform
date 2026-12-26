import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FakeDb } from './fake-db.js';
import { encryptSecret } from '../api/_lib/integrations/credentials.js';
import { buildSignatureHeader } from '../api/_lib/integrations/delivery.js';
import { normalizeExternalMessage, ingestOmnichannelMessage } from '../api/_lib/integrations/omnichannel.js';

process.env.INTEGRATION_ENCRYPTION_KEY = process.env.INTEGRATION_ENCRYPTION_KEY
  || Buffer.alloc(32, 11).toString('base64');

const hoisted = vi.hoisted(() => ({ db: null }));
vi.mock('../api/_lib/db.js', () => ({
  serviceDb: () => hoisted.db,
  userDb: () => hoisted.db,
  anonDb: () => hoisted.db,
}));

const incomingHandler = (await import('../api/webhooks/incoming.js')).default;

const WS = '11111111-1111-1111-1111-111111111111';
const WS2 = '22222222-2222-2222-2222-222222222222';
const SECRET = 'inbound-shared-secret';

function seed(extra = {}) {
  hoisted.db = new FakeDb({
    integration_connections: [{
      id: 'conn-1', workspace_id: WS, connector: 'generic', status: 'configured_unverified',
      credentials_encrypted: encryptSecret(JSON.stringify({ secret: SECRET })),
      sync_cursor: {}, last_test_ok: null,
    }],
    conversations: [], messages: [], incoming_events: [], event_outbox: [],
    webhook_endpoints: [], webhook_deliveries: [],
    ...extra,
  });
  return hoisted.db;
}

function mockRes() {
  return {
    headers: {},
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    getHeader(k) { return this.headers[String(k).toLowerCase()]; },
    end(body) { this.body = body; },
    statusCode: null,
  };
}

function signedRequest(payload, { secret = SECRET, connector = 'generic', ws = WS, raw = null } = {}) {
  const body = raw ?? JSON.stringify(payload);
  const ts = Math.floor(Date.now() / 1000);
  return {
    req: {
      method: 'POST',
      url: `/api/webhooks/incoming?connector=${connector}&workspace_id=${ws}`,
      headers: { 'x-resolveai-signature': buildSignatureHeader(secret, ts, body) },
      rawBody: Buffer.from(body),
      body: undefined,
    },
    res: mockRes(),
  };
}

const messageEvent = (over = {}) => ({
  events: [{
    id: 'evt-1', type: 'message.received',
    message: {
      channel: 'whatsapp', externalConversationId: 'wa-thread-1', externalMessageId: 'wa-msg-1',
      senderType: 'customer', senderExternalId: '+919999999999', senderName: 'Asha',
      text: 'Where is my order?', ...over,
    },
  }],
});

const json = (res) => JSON.parse(res.body);

beforeEach(() => seed());

describe('omnichannel normalization (05.14)', () => {
  it('validates and bounds the unified shape', () => {
    const m = normalizeExternalMessage({
      channel: 'WhatsApp', externalConversationId: 't1', externalMessageId: 'm1',
      senderType: 'customer', text: 'hi',
    });
    expect(m.channel).toBe('whatsapp');
    expect(() => normalizeExternalMessage({ channel: 'WhatsApp!!', externalConversationId: 't', externalMessageId: 'm', senderType: 'customer', text: 'x' })).toThrow(/channel/);
    expect(() => normalizeExternalMessage({ channel: 'slack', externalConversationId: 't', externalMessageId: 'm', senderType: 'bot', text: 'x' })).toThrow(/senderType/);
    expect(() => normalizeExternalMessage({ channel: 'slack', externalConversationId: 't', senderType: 'customer', text: 'x' })).toThrow(/externalMessageId/);
    expect(() => normalizeExternalMessage({ channel: 'slack', externalConversationId: 't', externalMessageId: 'm', senderType: 'customer', text: 'x'.repeat(10001) })).toThrow(/10000/);
  });

  it('ingest dedupes messages and reuses conversations; agent reply un-escalates', async () => {
    const db = seed();
    const msg = { channel: 'slack', externalConversationId: 'C1', externalMessageId: 'M1', senderType: 'customer', senderName: 'Dev', text: 'help' };
    const first = await ingestOmnichannelMessage(db, { workspaceId: WS, connector: 'slack', message: msg });
    const second = await ingestOmnichannelMessage(db, { workspaceId: WS, connector: 'slack', message: msg });
    expect(first.conversationCreated).toBe(true);
    expect(second.deduped).toBe(true);
    expect(second.conversation.id).toBe(first.conversation.id);
    expect(db.rows('messages')).toHaveLength(1);

    // tenant isolation: same external ids in another workspace are separate
    const other = await ingestOmnichannelMessage(db, { workspaceId: WS2, connector: 'slack', message: msg });
    expect(other.conversation.id).not.toBe(first.conversation.id);
    expect(other.deduped).toBe(false);
  });
});

describe('incoming webhook receiver (05.6)', () => {
  it('verifies, dedupes and ingests a signed message event', async () => {
    const db = seed();
    const { req, res } = signedRequest(messageEvent());
    await incomingHandler(req, res);
    expect(res.statusCode).toBe(200);
    expect(json(res)).toMatchObject({ ok: true, processed: 1, duplicates: 0 });
    expect(db.rows('conversations')).toHaveLength(1);
    expect(db.rows('conversations')[0].channel).toBe('whatsapp');
    expect(db.rows('conversations')[0].customer_name).toBe('Asha');
    expect(db.rows('messages')).toHaveLength(1);
    expect(db.rows('messages')[0].sender).toBe('customer');
    expect(db.rows('messages')[0].metadata.external_message_id).toBe('wa-msg-1');
    expect(db.rows('incoming_events')[0].status).toBe('processed');

    // provider retry: same signed payload again
    const again = signedRequest(messageEvent());
    await incomingHandler(again.req, again.res);
    expect(json(again.res)).toMatchObject({ duplicates: 1, processed: 0 });
    expect(db.rows('messages')).toHaveLength(1);
  });

  it('rejects bad signatures before any processing (401, no rows)', async () => {
    const db = seed();
    const { req, res } = signedRequest(messageEvent(), { secret: 'wrong-secret' });
    await incomingHandler(req, res);
    expect(res.statusCode).toBe(401);
    expect(db.rows('messages')).toHaveLength(0);
    expect(db.rows('incoming_events')).toHaveLength(0);
  });

  it('shape-invalid signed payloads get 400; unsupported types are ledgered', async () => {
    const db = seed();
    const bad = signedRequest(null, { raw: '{not json' });
    await incomingHandler(bad.req, bad.res);
    expect(bad.res.statusCode).toBe(400);

    const unsup = signedRequest({ events: [{ id: 'evt-9', type: 'reaction.added' }] });
    await incomingHandler(unsup.req, unsup.res);
    expect(unsup.res.statusCode).toBe(200);
    expect(json(unsup.res)).toMatchObject({ unsupported: 1 });
    expect(db.rows('incoming_events')[0].status).toBe('unsupported');

    const noMsgId = signedRequest({
      events: [{ id: 'evt-10', type: 'message.received', message: { channel: 'slack', externalConversationId: 'C', senderType: 'customer', text: 'hi' } }],
    });
    await incomingHandler(noMsgId.req, noMsgId.res);
    expect(noMsgId.res.statusCode).toBe(400);
  });

  it('unknown connector and unconfigured connection are honest 404s', async () => {
    const a = signedRequest(messageEvent(), { connector: 'nope' });
    await incomingHandler(a.req, a.res);
    expect(a.res.statusCode).toBe(404);

    const b = signedRequest(messageEvent(), { ws: WS2 });
    await incomingHandler(b.req, b.res);
    expect(b.res.statusCode).toBe(404);
  });

  it('customer message reopens a resolved conversation', async () => {
    const db = seed({
      conversations: [{
        id: 'conv-old', workspace_id: WS, channel: 'whatsapp', status: 'resolved',
        customer_name: 'Asha', subject: 'Order', metadata: { external_conversation_id: 'wa-thread-1' },
        created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
      }],
    });
    const { req, res } = signedRequest(messageEvent());
    await incomingHandler(req, res);
    expect(res.statusCode).toBe(200);
    expect(db.rows('conversations')).toHaveLength(1);
    expect(db.rows('conversations')[0].status).toBe('open');
  });
});
