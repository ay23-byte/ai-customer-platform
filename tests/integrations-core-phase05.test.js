import { describe, it, expect } from 'vitest';
import {
  encryptSecret, decryptSecret, decryptSecretOrLegacy, isEncryptedSecret,
  hashCredential, generateApiKey, safeEqual, sha256Hex, isEncryptionConfigured,
} from '../api/_lib/integrations/credentials.js';
import { API_SCOPES, hasScope, normalizeScopes } from '../api/_lib/integrations/scopes.js';
import { emitEvent, sanitizeEventPayload, EVENT_TYPES } from '../api/_lib/integrations/events.js';
import { defineConnector, computeStatus, catalogEntry, clearRegistryForTests, listConnectors } from '../api/_lib/integrations/registry.js';
import { backoffMs, nextAttemptStatus, parseRetryAfter } from '../api/_lib/integrations/retry.js';

const KEY_ENV = { INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64') };

describe('credentials crypto (05.17)', () => {
  it('encrypts and decrypts round-trip; ciphertext carries no plaintext', () => {
    const blob = encryptSecret('super-secret-value', KEY_ENV);
    expect(blob.startsWith('v1:')).toBe(true);
    expect(blob).not.toContain('super-secret');
    expect(isEncryptedSecret(blob)).toBe(true);
    expect(decryptSecret(blob, KEY_ENV)).toBe('super-secret-value');
  });
  it('tampered ciphertext fails authentication', () => {
    const blob = encryptSecret('value', KEY_ENV);
    const parts = blob.split(':');
    parts[3] = Buffer.from('tampered-bytes').toString('base64');
    expect(() => decryptSecret(parts.join(':'), KEY_ENV)).toThrow();
  });
  it('wrong key cannot decrypt', () => {
    const blob = encryptSecret('value', KEY_ENV);
    const other = { INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64') };
    expect(() => decryptSecret(blob, other)).toThrow();
  });
  it('fails closed without a configured key', () => {
    expect(isEncryptionConfigured({})).toBe(false);
    expect(() => encryptSecret('x', {})).toThrow(/not configured/);
    expect(() => encryptSecret('x', { INTEGRATION_ENCRYPTION_KEY: 'too-short' })).toThrow(/not configured/);
  });
  it('legacy plaintext secrets remain readable for rotation migration', () => {
    expect(decryptSecretOrLegacy('legacy-plain-secret', KEY_ENV)).toBe('legacy-plain-secret');
    const blob = encryptSecret('new', KEY_ENV);
    expect(decryptSecretOrLegacy(blob, KEY_ENV)).toBe('new');
  });
  it('hashes API keys and compares safely', () => {
    const k = generateApiKey();
    expect(k.startsWith('rw_live_')).toBe(true);
    expect(hashCredential(k)).toBe(sha256Hex(k));
    expect(hashCredential(k)).not.toContain(k);
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('API scopes (05.3)', () => {
  it('catalog has no administrative scopes', () => {
    for (const s of API_SCOPES) expect(s).not.toMatch(/admin|billing|members|workspace|delete/);
    expect(API_SCOPES).toContain('conversations:read');
    expect(API_SCOPES).toContain('tickets:write');
  });
  it('normalizeScopes rejects unknowns and non-arrays', () => {
    expect(normalizeScopes(['tickets:read', 'tickets:read'])).toEqual(['tickets:read']);
    expect(normalizeScopes(['tickets:read', 'admin:all'])).toBeNull();
    expect(normalizeScopes('tickets:read')).toBeNull();
    expect(normalizeScopes(undefined)).toEqual([]);
  });
  it('hasScope checks membership', () => {
    expect(hasScope({ scopes: ['agents:read'] }, 'agents:read')).toBe(true);
    expect(hasScope({ scopes: [] }, 'agents:read')).toBe(false);
    expect(hasScope(null, 'agents:read')).toBe(false);
  });
});

describe('event outbox (05.4)', () => {
  const makeDb = ({ conflict = false } = {}) => {
    const inserted = [];
    return {
      inserted,
      from: () => ({
        insert: (row) => ({
          select: () => ({
            single: async () => (conflict
              ? { data: null, error: { code: '23505', message: 'duplicate key value' } }
              : (inserted.push(row), { data: { id: 'ev-1', ...row }, error: null })),
          }),
        }),
      }),
    };
  };
  it('sanitizes payloads: strips secrets, truncates strings, bounds size', () => {
    const clean = sanitizeEventPayload({
      api_key: 'rw_live_secret', nested: { signing_secret: 'x', keep: 'y'.repeat(500) }, title: 'Hello',
    });
    expect(clean.api_key).toBeUndefined();
    expect(clean.nested.signing_secret).toBeUndefined();
    expect(clean.nested.keep.length).toBeLessThanOrEqual(301);
    expect(clean.title).toBe('Hello');
  });
  it('emits a well-formed envelope row', async () => {
    const db = makeDb();
    const r = await emitEvent(db, {
      workspaceId: 'ws-1', type: 'ticket.created', resourceType: 'ticket', resourceId: 't-1',
      payload: { ticket_id: 't-1', status: 'open' }, idempotencyKey: 'ticket:t-1',
    });
    expect(r.ok).toBe(true);
    const row = db.inserted[0];
    expect(row.workspace_id).toBe('ws-1');
    expect(row.type).toBe('ticket.created');
    expect(row.schema_version).toBe(1);
    expect(row.idempotency_key).toBe('ticket:t-1');
  });
  it('unique conflict resolves as deduped, unknown types rejected', async () => {
    const db = makeDb({ conflict: true });
    const r = await emitEvent(db, { workspaceId: 'ws-1', type: 'ticket.created', idempotencyKey: 'k' });
    expect(r).toMatchObject({ ok: true, deduped: true });
    const bad = await emitEvent(makeDb(), { workspaceId: 'ws-1', type: 'nope.nope' });
    expect(bad.ok).toBe(false);
    expect(EVENT_TYPES).toContain('conversation.escalated');
    expect(EVENT_TYPES).toContain('integration.connected');
  });
});

describe('connector registry + status (05.2/05.18)', () => {
  it('computes honest statuses from connection records', () => {
    clearRegistryForTests();
    const c = defineConnector({ type: 'x-test', name: 'X', implemented: true });
    expect(computeStatus(c, null)).toBe('not_configured');
    expect(computeStatus(c, { status: 'configured' })).toBe('configured_unverified');
    expect(computeStatus(c, { status: 'active', last_test_ok: true })).toBe('connected_verified');
    expect(computeStatus(c, { status: 'active', last_test_ok: false })).toBe('degraded');
    expect(computeStatus(c, { status: 'failed' })).toBe('failed');
    expect(computeStatus(c, { status: 'disconnected', last_test_ok: true })).toBe('disconnected');
    expect(computeStatus(c, { status: 'active', last_test_ok: true }, { syncing: true })).toBe('synchronizing');
    const unimpl = defineConnector({ type: 'y-test', name: 'Y', implemented: false });
    expect(computeStatus(unimpl, { status: 'active', last_test_ok: true })).toBe('not_implemented');
    const entry = catalogEntry(c, { status: 'active', last_test_ok: true, credentials_encrypted: 'v1:secret' });
    expect(entry.status).toBe('connected_verified');
    expect(entry.credentials_encrypted).toBeUndefined();
    clearRegistryForTests();
    expect(listConnectors()).toEqual([]);
  });
});

describe('retry policy (05.5)', () => {
  it('backs off exponentially with caps and honours Retry-After', () => {
    expect(backoffMs(1)).toBe(1000);
    expect(backoffMs(2)).toBe(2000);
    expect(backoffMs(3)).toBe(4000);
    expect(backoffMs(99)).toBe(60000);
    expect(backoffMs(1, { retryAfterMs: 5000 })).toBe(5000);
    expect(backoffMs(1, { retryAfterMs: 999_000 })).toBe(60000);
    expect(nextAttemptStatus(4)).toBe('failed');
    expect(nextAttemptStatus(5)).toBe('dead');
    expect(parseRetryAfter('2')).toBe(2000);
    expect(parseRetryAfter(null)).toBeNull();
  });
});
