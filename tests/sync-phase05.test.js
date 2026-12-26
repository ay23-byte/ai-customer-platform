import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { FakeDb } from './fake-db.js';
import { defineConnector, clearRegistryForTests } from '../api/_lib/integrations/registry.js';
import { runConnectorSync, listSyncRuns } from '../api/_lib/integrations/sync.js';
import { encryptSecret } from '../api/_lib/integrations/credentials.js';

process.env.INTEGRATION_ENCRYPTION_KEY = process.env.INTEGRATION_ENCRYPTION_KEY
  || Buffer.alloc(32, 13).toString('base64');

const WS = '11111111-1111-1111-1111-111111111111';

function makeConnector({ failOn = null, fatalOnPage = null } = {}) {
  return defineConnector({
    type: 'test-sync',
    name: 'Test Sync',
    implemented: true,
    async syncPage({ cursor }) {
      const page = cursor?.page || 1;
      if (page === fatalOnPage) throw new Error('provider exploded');
      if (page === 1) return { items: [{ id: 'a' }, { id: 'b' }], nextCursor: { page: 2 } };
      return { items: [{ id: 'c' }], nextCursor: null };
    },
    async applyItem({ db, workspaceId, item }) {
      if (item.id === failOn) throw new Error(`cannot apply ${item.id}`);
      const existing = db.rows('synced_records').find((r) => r.external_id === item.id && r.workspace_id === workspaceId);
      if (existing) { existing.title = `T-${item.id}-v2`; return 'updated'; }
      db.tables.synced_records = db.tables.synced_records || [];
      db.tables.synced_records.push({ id: `rec-${item.id}`, workspace_id: workspaceId, external_id: item.id, title: `T-${item.id}` });
      return 'created';
    },
  });
}

function seedConn(over = {}) {
  return {
    integration_connections: [{
      id: 'conn-1', workspace_id: WS, connector: 'test-sync', status: 'connected_verified',
      credentials_encrypted: encryptSecret(JSON.stringify({ token: 'x' })),
      sync_cursor: {}, last_test_ok: true, ...over,
    }],
    sync_runs: [], synced_records: [],
  };
}

beforeEach(() => { clearRegistryForTests(); });
afterAll(() => clearRegistryForTests());

describe('sync engine (05.16)', () => {
  it('applies pages, counts honestly, advances cursor and completes the run', async () => {
    makeConnector();
    const db = new FakeDb(seedConn());
    const result = await runConnectorSync(db, { workspaceId: WS, connectorType: 'test-sync' });
    expect(result.ok).toBe(true);
    expect(result.counts).toMatchObject({ seen: 3, created: 3, failed: 0 });
    expect(db.rows('synced_records')).toHaveLength(3);
    const runs = await listSyncRuns(db, WS);
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe('complete');
    expect(runs[0].records_created).toBe(3);
    const conn = db.rows('integration_connections')[0];
    expect(conn.status).toBe('connected_verified');
    expect(conn.sync_cursor).toEqual({});
  });

  it('per-item failure preserves applied records, degrades status, completes with error summary', async () => {
    makeConnector({ failOn: 'b' });
    const db = new FakeDb(seedConn());
    const result = await runConnectorSync(db, { workspaceId: WS, connectorType: 'test-sync' });
    expect(result.ok).toBe(true);
    expect(result.partial).toBe(true);
    expect(result.counts).toMatchObject({ created: 2, failed: 1 });
    expect(db.rows('synced_records').map((r) => r.external_id).sort()).toEqual(['a', 'c']);
    const conn = db.rows('integration_connections')[0];
    expect(conn.status).toBe('degraded');
    expect(conn.last_error).toMatch(/1 record\(s\) failed/);
    expect(db.rows('sync_runs')[0].status).toBe('complete');
  });

  it('fatal mid-sync failure preserves applied records and does not advance the cursor', async () => {
    makeConnector({ fatalOnPage: 2 });
    const db = new FakeDb(seedConn({ sync_cursor: { page: 1 } }));
    const result = await runConnectorSync(db, { workspaceId: WS, connectorType: 'test-sync' });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('failed');
    expect(db.rows('synced_records')).toHaveLength(2);
    const conn = db.rows('integration_connections')[0];
    expect(conn.status).toBe('degraded');
    expect(conn.sync_cursor).toEqual({ page: 1 });
    expect(db.rows('sync_runs')[0].status).toBe('failed');
  });

  it('refuses concurrent runs and disconnected connections without side effects', async () => {
    makeConnector();
    const seedData = seedConn();
    seedData.sync_runs = [{
      id: 'run-live', workspace_id: WS, connector: 'test-sync', status: 'running',
      started_at: new Date().toISOString(),
    }];
    const db = new FakeDb(seedData);
    const busy = await runConnectorSync(db, { workspaceId: WS, connectorType: 'test-sync' });
    expect(busy).toMatchObject({ ok: false, reason: 'already_running' });
    expect(db.rows('sync_runs')).toHaveLength(1);

    const db2 = new FakeDb(seedConn({ status: 'disconnected' }));
    const disc = await runConnectorSync(db2, { workspaceId: WS, connectorType: 'test-sync' });
    expect(disc).toMatchObject({ ok: false, reason: 'disconnected' });
    expect(db2.rows('sync_runs')).toHaveLength(0);
  });

  it('honest errors for unknown connectors and connectors without sync', async () => {
    await expect(runConnectorSync(new FakeDb(seedConn()), { workspaceId: WS, connectorType: 'nope' }))
      .rejects.toMatchObject({ code: 'unknown_connector' });
    defineConnector({ type: 'test-nosync', name: 'No Sync', implemented: true });
    const db = new FakeDb({
      integration_connections: [{ id: 'c2', workspace_id: WS, connector: 'test-nosync', status: 'configured_unverified', sync_cursor: {} }],
      sync_runs: [],
    });
    await expect(runConnectorSync(db, { workspaceId: WS, connectorType: 'test-nosync' }))
      .rejects.toMatchObject({ code: 'sync_not_implemented' });
  });
});
