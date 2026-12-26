import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readdirSync, existsSync } from 'node:fs';
import { authenticateApiKey, requireScope } from '../api/_lib/integrations/auth-api-key.js';
import { hashCredential } from '../api/_lib/integrations/credentials.js';
import { buildOpenApiSpec } from '../api/_lib/integrations/openapi.js';
import { FakeDb } from './fake-db.js';

const hoisted = vi.hoisted(() => ({ db: null }));
vi.mock('../api/_lib/db.js', () => ({
  serviceDb: () => hoisted.db,
  userDb: () => hoisted.db,
  anonDb: () => hoisted.db,
}));

const agentsHandler = (await import('../api/v1/agents.js')).default;
const ticketsHandler = (await import('../api/v1/tickets.js')).default;
const conversationsHandler = (await import('../api/v1/conversations.js')).default;
const messagesHandler = (await import('../api/v1/messages.js')).default;
const metricsHandler = (await import('../api/v1/metrics.js')).default;

const WS1 = '11111111-1111-1111-1111-111111111111';
const WS2 = '22222222-2222-2222-2222-222222222222';
const RAW = 'rw_live_testkey1234567890abcdef';
const READONLY_RAW = 'rw_live_readonly1234567890abc';

function keyRow(over = {}) {
  return {
    id: 'key-1', workspace_id: WS1, name: 'test', key_hash: hashCredential(RAW),
    scopes: ['agents:read', 'conversations:read', 'conversations:write', 'messages:write', 'tickets:read', 'tickets:write', 'metrics:read'],
    expires_at: null, revoked_at: null, last_used_at: null, ...over,
  };
}

function seed(extra = {}) {
  hoisted.db = new FakeDb({
    api_keys: [
      keyRow(),
      keyRow({ id: 'key-ro', key_hash: hashCredential(READONLY_RAW), scopes: ['tickets:read'] }),
      keyRow({ id: 'key-revoked', key_hash: hashCredential('rw_live_revoked'), revoked_at: '2026-01-01T00:00:00Z' }),
      keyRow({ id: 'key-expired', key_hash: hashCredential('rw_live_expired'), expires_at: '2020-01-01T00:00:00Z' }),
    ],
    agents: [{ id: '33333333-3333-3333-3333-333333333333', workspace_id: WS1, name: 'Agent A', created_at: '2026-01-01T00:00:00Z' }],
    tickets: [{ id: '44444444-4444-4444-4444-444444444444', workspace_id: WS2, title: 'Other ws ticket', status: 'open', created_at: '2026-01-01T00:00:00Z' }],
    conversations: [{ id: '55555555-5555-5555-5555-555555555555', workspace_id: WS1, status: 'open', subject: 'Hi', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }],
    messages: [], event_outbox: [], webhook_endpoints: [], webhook_deliveries: [],
    ...extra,
  });
  return hoisted.db;
}

function mockRes() {
  return {
    headers: {}, dataset: {},
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    getHeader(k) { return this.headers[String(k).toLowerCase()]; },
    end(body) { this.body = body; },
    statusCode: null,
  };
}
function call(handler, { method = 'GET', url = '/api/v1/agents', token = RAW, body = undefined, headers = {} } = {}) {
  const req = {
    method, url, body,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
  };
  const res = mockRes();
  return handler(req, res).then(() => res);
}
const json = (res) => JSON.parse(res.body);

beforeEach(() => seed());

describe('API key authentication (05.3 / RA-01 RA-02)', () => {
  it('accepts a valid key and stamps last_used_at', async () => {
    const db = seed();
    const res = mockRes();
    const auth = await authenticateApiKey({ headers: { authorization: `Bearer ${RAW}` } }, res, { db, rateLimit: false });
    expect(auth.workspaceId).toBe(WS1);
    expect(auth.scopes).toContain('tickets:write');
    expect(db.rows('api_keys')[0].last_used_at).toBeTruthy();
  });
  it('rejects missing, unknown, revoked and expired keys', async () => {
    const db = seed();
    const attempt = (token) => authenticateApiKey(
      { headers: token ? { authorization: `Bearer ${token}` } : {} }, mockRes(), { db, rateLimit: false },
    );
    await expect(attempt(null)).rejects.toMatchObject({ status: 401 });
    await expect(attempt('rw_live_nope')).rejects.toMatchObject({ status: 401 });
    await expect(attempt('rw_live_revoked')).rejects.toMatchObject({ status: 401, message: expect.stringMatching(/revoked/i) });
    await expect(attempt('rw_live_expired')).rejects.toMatchObject({ status: 401, message: expect.stringMatching(/expired/i) });
  });
  it('requireScope forbids keys without the scope (403)', () => {
    expect(() => requireScope({ scopes: ['tickets:read'] }, 'tickets:write')).toThrow(/lacks required scope/);
    expect(() => requireScope({ scopes: ['tickets:write'] }, 'tickets:write')).not.toThrow();
  });
});

describe('REST handlers (05.3)', () => {
  it('GET agents returns the paginated envelope; 401 without key; 403 without scope', async () => {
    const ok = await call(agentsHandler, {});
    expect(ok.statusCode).toBe(200);
    const body = json(ok);
    expect(body.data).toHaveLength(1);
    expect(body.pagination).toMatchObject({ limit: 50, offset: 0, total: 1 });

    const noKey = await call(agentsHandler, { token: null });
    expect(noKey.statusCode).toBe(401);

    const wrongScope = await call(agentsHandler, { token: READONLY_RAW });
    expect(wrongScope.statusCode).toBe(403);
  });

  it('tenant isolation: a key cannot read another workspace ticket', async () => {
    const res = await call(ticketsHandler, { url: '/api/v1/tickets/44444444-4444-4444-4444-444444444444' });
    expect(res.statusCode).toBe(404);
  });

  it('POST ticket creates, emits ticket.created, and replays idempotently', async () => {
    const db = hoisted.db;
    const first = await call(ticketsHandler, {
      method: 'POST', url: '/api/v1/tickets',
      body: { title: 'Printer broken' },
      headers: { 'idempotency-key': 'req-123' },
    });
    expect(first.statusCode).toBe(201);
    const created = json(first).data;
    expect(created.title).toBe('Printer broken');
    expect(created.workspace_id).toBe(WS1);
    expect(db.rows('tickets').filter((t) => t.workspace_id === WS1)).toHaveLength(1);
    const events = db.rows('event_outbox').filter((e) => e.type === 'ticket.created');
    expect(events).toHaveLength(1);
    expect(events[0].resource_id).toBe(created.id);
    expect(events[0].payload).toMatchObject({ ticket_id: created.id, title: 'Printer broken' });

    const replay = await call(ticketsHandler, {
      method: 'POST', url: '/api/v1/tickets',
      body: { title: 'Printer broken' },
      headers: { 'idempotency-key': 'req-123' },
    });
    expect(replay.statusCode).toBe(200);
    expect(json(replay).data.id).toBe(created.id);
    expect(db.rows('tickets').filter((t) => t.workspace_id === WS1)).toHaveLength(1);
  });

  it('POST ticket with read-only key is forbidden (scope)', async () => {
    const res = await call(ticketsHandler, { method: 'POST', url: '/api/v1/tickets', token: READONLY_RAW, body: { title: 'X' } });
    expect(res.statusCode).toBe(403);
  });

  it('PATCH conversation to resolved emits conversation.resolved', async () => {
    const db = hoisted.db;
    const res = await call(conversationsHandler, {
      method: 'PATCH', url: '/api/v1/conversations/55555555-5555-5555-5555-555555555555',
      body: { status: 'resolved' },
    });
    expect(res.statusCode).toBe(200);
    expect(json(res).data.status).toBe('resolved');
    expect(db.rows('event_outbox').some((e) => e.type === 'conversation.resolved')).toBe(true);
  });

  it('messages: agent append works, sender spoofing is rejected', async () => {
    const ok = await call(messagesHandler, {
      method: 'POST', url: '/api/v1/messages',
      body: { conversation_id: '55555555-5555-5555-5555-555555555555', content: 'We are on it.' },
    });
    expect(ok.statusCode).toBe(201);
    expect(json(ok).data.sender).toBe('agent');

    const spoof = await call(messagesHandler, {
      method: 'POST', url: '/api/v1/messages',
      body: { conversation_id: '55555555-5555-5555-5555-555555555555', content: 'fake', sender: 'customer' },
    });
    expect(spoof.statusCode).toBe(400);
    expect(hoisted.db.rows('messages')).toHaveLength(1);
    // payloads never carry message bodies
    const ev = hoisted.db.rows('event_outbox').find((e) => e.type === 'message.created');
    expect(JSON.stringify(ev.payload)).not.toContain('We are on it');
  });

  it('metrics requires metrics:read and returns counters', async () => {
    const ok = await call(metricsHandler, { url: '/api/v1/metrics' });
    expect(ok.statusCode).toBe(200);
    expect(json(ok).data.conversations.total).toBe(1);
    const ro = await call(metricsHandler, { url: '/api/v1/metrics', token: READONLY_RAW });
    expect(ro.statusCode).toBe(403);
  });
});

describe('OpenAPI accuracy (05.20)', () => {
  it('spec paths correspond to real v1 handler files and vice versa', () => {
    const spec = buildOpenApiSpec();
    const files = readdirSync('api/v1').filter((f) => f.endsWith('.js')).map((f) => f.replace(/\.js$/, ''));
    for (const name of files) {
      expect(existsSync(`api/v1/${name}.js`)).toBe(true);
      expect(Object.keys(spec.paths)).toContain(`/${name}`);
    }
    expect(spec.components.securitySchemes.ApiKeyAuth.type).toBe('http');
    expect(spec.paths['/tickets'].post.parameters[0].$ref).toContain('IdempotencyKey');
  });
});
