#!/usr/bin/env node
// Phase 05 local verification (no network, no Supabase): exercises the
// delivery engine, REST key auth, incoming dedupe, omnichannel ingest and
// the sync engine against the in-memory FakeDb used by the test suites.
// Prints PASS/FAIL per check and exits non-zero on any failure. This is a
// contract smoke test — the authoritative suites are tests/*phase05.test.js
// and scripts/verify-postgres.py (migration 0010 against real Postgres).
import { createHmac } from 'node:crypto';
import { FakeDb } from '../tests/fake-db.js';
import {
  buildSignatureHeader, verifyWebhookSignature, dispatchEvent, processDueDeliveries,
} from '../api/_lib/integrations/delivery.js';
import { authenticateApiKey } from '../api/_lib/integrations/auth-api-key.js';
import { hashCredential, encryptSecret, decryptSecret } from '../api/_lib/integrations/credentials.js';
import { recordIncomingEvent } from '../api/_lib/integrations/inbound.js';
import { ingestOmnichannelMessage } from '../api/_lib/integrations/omnichannel.js';
import { defineConnector, clearRegistryForTests } from '../api/_lib/integrations/registry.js';
import { runConnectorSync } from '../api/_lib/integrations/sync.js';

process.env.INTEGRATION_ENCRYPTION_KEY = process.env.INTEGRATION_ENCRYPTION_KEY
  || Buffer.alloc(32, 23).toString('base64');

let passed = 0, failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`[PASS] ${name}`); }
  else { failed++; console.log(`[FAIL] ${name}${detail ? ` — ${detail}` : ''}`); }
}

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
const WS = '11111111-1111-1111-1111-111111111111';

// 1) Signature roundtrip + tamper/stale rejection
{
  const body = '{"hello":"world"}';
  const ts = Math.floor(Date.now() / 1000);
  const header = buildSignatureHeader('s3cret', ts, body);
  check('signature verifies', verifyWebhookSignature('s3cret', header, body) === true);
  check('tampered body rejected', verifyWebhookSignature('s3cret', header, `${body}x`) === false);
  check('stale signature rejected', verifyWebhookSignature('s3cret', header, body, { nowSec: ts + 99999 }) === false);
  const legacy = `sha256=${createHmac('sha256', 's3cret').update(body).digest('hex')}`;
  check('legacy sha256= header still verifies', verifyWebhookSignature('s3cret', legacy, body) === true);
}

// 2) Credential encryption roundtrip (05.17)
{
  const blob = encryptSecret('connector-token-value');
  check('AES-GCM ciphertext hides plaintext', !blob.includes('connector-token') && blob.startsWith('v1:'));
  check('AES-GCM decrypts round-trip', decryptSecret(blob) === 'connector-token-value');
}

// 3) Outbound fan-out + retry-to-dead (05.5)
{
  const db = new FakeDb({
    webhook_endpoints: [{ id: 'ep-1', workspace_id: WS, url: 'https://hooks.example.test/x', events: ['ticket.created'], active: true, signing_secret: 'sek' }],
    event_outbox: [{ id: 'ev-1', workspace_id: WS, type: 'ticket.created', payload: { ticket_id: 't-1' } }],
    webhook_deliveries: [],
  });
  let calls = 0;
  const failFetch = async () => { calls++; return { ok: false, status: 503, headers: { get: () => null } }; };
  const evt = db.rows('event_outbox')[0];
  const started = Date.now();
  const r1 = await dispatchEvent(db, evt, { fetchImpl: failFetch, lookup: publicLookup });
  check('fan-out enqueues + attempts', r1.enqueued === 1 && r1.failed === 1);
  for (let i = 0; i < 4; i++) {
    db.rows('webhook_deliveries')[0].next_attempt_at = new Date().toISOString();
    await processDueDeliveries(db, { fetchImpl: failFetch, lookup: publicLookup });
  }
  const row = db.rows('webhook_deliveries')[0];
  check('bounded retries reach dead-letter', row.status === 'dead' && row.attempts === 5, `status=${row.status} attempts=${row.attempts}`);
  check('endpoint actually called 5 times', calls === 5);
  console.log(`[INFO] 5 bounded attempts completed in ${Date.now() - started}ms (mock fetch)`);
}

// 4) API key auth matrix (05.3)
{
  const db = new FakeDb({
    api_keys: [
      { id: 'k1', workspace_id: WS, name: 'ok', key_hash: hashCredential('rw_live_ok'), scopes: ['tickets:read'], expires_at: null, revoked_at: null },
      { id: 'k2', workspace_id: WS, name: 'rev', key_hash: hashCredential('rw_live_rev'), scopes: [], expires_at: null, revoked_at: '2026-01-01T00:00:00Z' },
      { id: 'k3', workspace_id: WS, name: 'exp', key_hash: hashCredential('rw_live_exp'), scopes: [], expires_at: '2020-01-01T00:00:00Z', revoked_at: null },
    ],
  });
  const res = { setHeader() {} };
  const ok = await authenticateApiKey({ headers: { authorization: 'Bearer rw_live_ok' } }, res, { db, rateLimit: false }).catch((e) => e);
  check('valid key authenticates', ok?.workspaceId === WS);
  for (const [label, token] of [['revoked', 'rw_live_rev'], ['expired', 'rw_live_exp'], ['unknown', 'rw_live_nope']]) {
    const err = await authenticateApiKey({ headers: { authorization: `Bearer ${token}` } }, res, { db, rateLimit: false }).catch((e) => e);
    check(`${label} key rejected 401`, err?.status === 401);
  }
}

// 5) Incoming dedupe + omnichannel ingest (05.6/05.14)
{
  const db = new FakeDb({ incoming_events: [], conversations: [], messages: [], event_outbox: [], webhook_endpoints: [], webhook_deliveries: [] });
  let processed = 0;
  const run = () => recordIncomingEvent(db, {
    connector: 'generic', workspaceId: WS, externalEventId: 'evt-1', eventType: 'message.received', rawBody: '{}',
    process: async () => { processed++; return true; },
  });
  const first = await run();
  const second = await run();
  check('first delivery processed', first.outcome === 'processed' && processed === 1);
  check('provider retry deduped', second.duplicate === true && processed === 1);

  const msg = { channel: 'whatsapp', externalConversationId: 'w1', externalMessageId: 'm1', senderType: 'customer', text: 'hi' };
  const a = await ingestOmnichannelMessage(db, { workspaceId: WS, connector: 'whatsapp', message: msg });
  const b = await ingestOmnichannelMessage(db, { workspaceId: WS, connector: 'whatsapp', message: msg });
  check('omnichannel ingest creates once', a.conversationCreated === true && a.deduped === false);
  check('omnichannel re-delivery deduped', b.deduped === true && db.rows('messages').length === 1);
}

// 6) Sync engine partial-failure preservation (05.16)
{
  clearRegistryForTests();
  defineConnector({
    type: 'verify-sync', name: 'Verify Sync', implemented: true,
    async syncPage({ cursor }) {
      return cursor?.page ? { items: [{ id: 'c' }], nextCursor: null } : { items: [{ id: 'a' }, { id: 'b' }], nextCursor: { page: 2 } };
    },
    async applyItem({ db, workspaceId, item }) {
      if (item.id === 'b') throw new Error('bad record');
      const exists = db.rows('synced').some((r) => r.external_id === item.id);
      if (!exists) db.tables.synced.push({ id: `s-${item.id}`, workspace_id: workspaceId, external_id: item.id });
      return exists ? 'skipped' : 'created';
    },
  });
  const db = new FakeDb({
    integration_connections: [{
      id: 'conn-1', workspace_id: WS, connector: 'verify-sync', status: 'configured_unverified',
      credentials_encrypted: null, sync_cursor: {}, last_test_ok: true,
    }],
    sync_runs: [], synced: [],
  });
  const result = await runConnectorSync(db, { workspaceId: WS, connectorType: 'verify-sync' });
  check('sync completes despite one bad record', result.ok === true && result.counts.created === 2 && result.counts.failed === 1);
  check('valid records preserved on partial failure', db.rows('synced').length === 2);
  check('connection degraded honestly after partial sync', db.rows('integration_connections')[0].status === 'degraded');
  clearRegistryForTests();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
