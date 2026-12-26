import { decryptSecret } from './credentials.js';
import { getConnector } from './registry.js';

// Reusable synchronization engine (TASK 05.16).
// Connector contract: syncPage({db, workspaceId, connection, credentials,
// cursor, fetchImpl}) -> { items, nextCursor } and
// applyItem({db, workspaceId, connection, credentials, item}) ->
// 'created' | 'updated' | 'deleted' | 'skipped'.
// Engine guarantees: one run ledger row per attempt; resume cursor only
// advances on a completed run; a per-item failure never rolls back items
// already applied (valid knowledge is preserved — adapters write
// versioned/reversible records); a second concurrent run is refused;
// statuses stay honest (partial progress = degraded, not verified).

const sanitizeError = (e) => String(e?.message || e || 'sync failed').replace(/\s+/g, ' ').slice(0, 300);
const RUNNING_STALE_MS = 15 * 60 * 1000;

export async function listSyncRuns(db, workspaceId, { connector = null, limit = 20 } = {}) {
  let q = db.from('sync_runs').select('*').eq('workspace_id', workspaceId)
    .order('started_at', { ascending: false }).limit(limit);
  if (connector) q = q.eq('connector', connector);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

export async function runConnectorSync(db, { workspaceId, connectorType, fetchImpl = fetch, maxPages = 100, maxRecords = 5000 } = {}) {
  const connector = getConnector(connectorType);
  if (!connector) { const e = new Error(`unknown connector: ${connectorType}`); e.code = 'unknown_connector'; throw e; }
  if (!connector.implemented || typeof connector.syncPage !== 'function' || typeof connector.applyItem !== 'function') {
    const e = new Error(`connector ${connectorType} has no sync implementation`);
    e.code = 'sync_not_implemented';
    throw e;
  }
  const { data: connection, error: cerr } = await db.from('integration_connections').select('*')
    .eq('workspace_id', workspaceId).eq('connector', connectorType).maybeSingle();
  if (cerr) throw cerr;
  if (!connection) { const e = new Error('connection not configured'); e.code = 'not_configured'; throw e; }
  if (connection.status === 'disconnected') return { ok: false, reason: 'disconnected' };

  const staleAfter = new Date(Date.now() - RUNNING_STALE_MS).toISOString();
  const { data: active } = await db.from('sync_runs').select('id, started_at')
    .eq('workspace_id', workspaceId).eq('connector', connectorType).eq('status', 'running')
    .gte('started_at', staleAfter).limit(1);
  if ((active || []).length) return { ok: false, reason: 'already_running', runId: active[0].id };

  let credentials = null;
  if (connection.credentials_encrypted) {
    try { credentials = JSON.parse(decryptSecret(connection.credentials_encrypted)); } catch { credentials = null; }
  }

  const { data: run, error: rerr } = await db.from('sync_runs').insert({
    workspace_id: workspaceId, connector: connectorType, connection_id: connection.id, status: 'running',
  }).select().maybeSingle();
  if (rerr) throw rerr;

  await db.from('integration_connections').update({ status: 'synchronizing', updated_at: new Date().toISOString() }).eq('id', connection.id);

  const counts = { seen: 0, created: 0, updated: 0, deleted: 0, skipped: 0, failed: 0 };
  let firstError = null;
  let cursor = connection.sync_cursor && typeof connection.sync_cursor === 'object' ? connection.sync_cursor : {};
  let fatal = null;
  try {
    for (let page = 0; page < maxPages; page++) {
      const { items = [], nextCursor = null } = await connector.syncPage({
        db, workspaceId, connection, credentials, cursor, fetchImpl,
      });
      for (const item of items) {
        if (counts.seen >= maxRecords) break;
        counts.seen++;
        try {
          const action = await connector.applyItem({ db, workspaceId, connection, credentials, item });
          if (action === 'created') counts.created++;
          else if (action === 'updated') counts.updated++;
          else if (action === 'deleted') counts.deleted++;
          else counts.skipped++;
        } catch (e) {
          counts.failed++;
          if (!firstError) firstError = sanitizeError(e);
        }
      }
      cursor = nextCursor && typeof nextCursor === 'object' ? nextCursor : {};
      if (!nextCursor || counts.seen >= maxRecords) break;
    }
  } catch (e) {
    fatal = e;
  }

  const applied = counts.created + counts.updated + counts.deleted;
  const finishedAt = new Date().toISOString();
  if (fatal) {
    await db.from('sync_runs').update({
      status: 'failed', records_seen: counts.seen, records_created: counts.created,
      records_updated: counts.updated, records_deleted: counts.deleted,
      error: sanitizeError(fatal), finished_at: finishedAt,
    }).eq('id', run.id);
    await db.from('integration_connections').update({
      status: applied > 0 ? 'degraded' : 'failed',
      last_error: sanitizeError(fatal), updated_at: finishedAt,
    }).eq('id', connection.id);
    return { ok: false, reason: 'failed', runId: run.id, counts, error: sanitizeError(fatal) };
  }

  const partialError = counts.failed ? `${counts.failed} record(s) failed during sync${firstError ? `: ${firstError}` : ''}` : null;
  await db.from('sync_runs').update({
    status: 'complete', records_seen: counts.seen, records_created: counts.created,
    records_updated: counts.updated, records_deleted: counts.deleted,
    error: partialError, finished_at: finishedAt,
  }).eq('id', run.id);
  await db.from('integration_connections').update({
    sync_cursor: cursor,
    last_error: partialError,
    status: counts.failed ? 'degraded' : (connection.last_test_ok === true ? 'connected_verified' : 'configured_unverified'),
    updated_at: finishedAt,
  }).eq('id', connection.id);
  return { ok: true, runId: run.id, counts, partial: counts.failed > 0, ...(partialError ? { error: partialError } : {}) };
}
