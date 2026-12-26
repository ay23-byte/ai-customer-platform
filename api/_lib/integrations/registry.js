// Connector registry (TASK 05.2 / 05.18). A connector definition declares
// capabilities explicitly; a configuration UI alone never implies function.
// Status is computed per workspace from the stored connection record — the
// presence of credentials is never treated as proof of a working connection.

export const CONNECTION_STATUSES = [
  'not_implemented', 'not_configured', 'configured_unverified',
  'connected_verified', 'degraded', 'synchronizing', 'failed', 'disconnected',
];

const registry = new Map();

export function defineConnector(def) {
  if (!def?.type || typeof def.type !== 'string') throw new Error('connector requires a type');
  const connector = {
    type: def.type,
    name: def.name || def.type,
    category: def.category || 'communication',
    description: def.description || '',
    implemented: def.implemented !== false,
    capabilities: Array.isArray(def.capabilities) ? def.capabilities : [],
    credentialFields: Array.isArray(def.credentialFields) ? def.credentialFields : [],
    requiredScopes: Array.isArray(def.requiredScopes) ? def.requiredScopes : [],
    configFields: Array.isArray(def.configFields) ? def.configFields : [],
    docs: def.docs || null,
    // Optional behaviour (injected fetch / transport in tests):
    testConnection: def.testConnection || null,   // async ({ db, workspaceId, connection, credentials, fetchImpl }) -> { ok, detail? }
    syncPage: def.syncPage || null,                // async ({...cursor}) -> { items, nextCursor } (sync.js engine)
    applyItem: def.applyItem || null,              // async ({...item}) -> 'created'|'updated'|'deleted'|'skipped'
    handleIncoming: def.handleIncoming || null,    // async ({...}) -> normalized events[]
    verifyIncoming: def.verifyIncoming || null,    // ({ req, rawBody, connection, credentials }) -> bool
    verifySetup: def.verifySetup || null,          // ({ query, credentials }) -> challenge string | null (hub handshakes)
    notify: def.notify || null,                    // async ({...}) -> { ok, detail? }
  };
  registry.set(connector.type, connector);
  return connector;
}

export function registerConnector(def) { return defineConnector(def); }
export function getConnector(type) { return registry.get(type) || null; }
export function listConnectors() { return [...registry.values()]; }
export function clearRegistryForTests() { registry.clear(); }

/**
 * Compute the operational status shown in catalogs/dashboards.
 * conn: integration_connections row or null. opts.syncing: a sync run is
 * currently active for this connection.
 */
export function computeStatus(connector, conn, { syncing = false } = {}) {
  if (!connector?.implemented) return 'not_implemented';
  if (!conn) return 'not_configured';
  if (conn.status === 'disconnected') return 'disconnected';
  if (syncing) return 'synchronizing';
  if (conn.status === 'failed') return 'failed';
  if (conn.last_test_ok === true) return 'connected_verified';
  if (conn.last_test_ok === false) return 'degraded';
  return 'configured_unverified';
}

/** Public catalog entry: declared capabilities + computed status + sanitized
 * health facts (never credentials, never config secrets). */
export function catalogEntry(connector, conn, opts = {}) {
  return {
    type: connector.type,
    name: connector.name,
    category: connector.category,
    description: connector.description,
    status: computeStatus(connector, conn, opts),
    implemented: connector.implemented,
    capabilities: connector.capabilities,
    config_fields: connector.configFields,
    credential_fields: connector.credentialFields || [],
    required_scopes: connector.requiredScopes,
    docs: connector.docs,
    configured: Boolean(conn),
    last_test_at: conn?.last_test_at || null,
    last_test_ok: conn?.last_test_ok ?? null,
    last_error: conn?.last_error || null,
    last_event_at: conn?.last_event_at || null,
  };
}
