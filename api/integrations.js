import { handleCors, sendJson, sendError, readBody, badRequest, notFound } from './_lib/http.js';
import { requireWorkspace } from './_lib/auth.js';
import { serviceDb } from './_lib/db.js';
import { reqString, optString, isUuid } from './_lib/validate.js';
import { validateUrl, assertHostResolvesPublicly } from './_lib/ingest.js';
import { logAudit } from './_lib/audit.js';
import { encryptSecret, decryptSecret, isEncryptionConfigured, generateApiKey, generateWebhookSecret, hashCredential } from './_lib/integrations/credentials.js';
import { API_SCOPES, normalizeScopes } from './_lib/integrations/scopes.js';
import { EVENT_TYPES } from './_lib/integrations/events.js';
import { resolveEndpointSecret, buildSignatureHeader, attemptDelivery, manualRetryDelivery } from './_lib/integrations/delivery.js';
import { queueEmail, processEmailQueue, resolveTransport } from './_lib/integrations/email.js';
import { runConnectorSync } from './_lib/integrations/sync.js';
import { publishEvent } from './_lib/integrations/rest.js';
import { getConnector, catalogEntry, listConnectors } from './_lib/integrations/registry.js';
import './_lib/integrations/connectors/index.js';

/**
 * Integrations hub (Phase 05): computed connector catalog, scoped API keys,
 * encrypted-secret webhook subscriptions with delivery ledger + retries,
 * and connector connection management. Statuses are computed per workspace
 * from real records — a stored credential is never presented as a verified
 * connection, and `not_implemented` connectors say so plainly.
 */

const SECRET_KEY_RE = /secret|token|password|api[_-]?key|signing|authorization|credential/i;
const sanitizeError = (e) => String(e?.message || e || 'error').replace(/\s+/g, ' ').slice(0, 300);

function stripSecretConfig(config = {}) {
  const out = {};
  for (const [k, v] of Object.entries(config || {})) {
    if (!SECRET_KEY_RE.test(k)) out[k] = v;
  }
  return out;
}

/** Backward-compatible single-shot delivery (legacy helper): resolved-secret
 * signed POST with SSRF checks. New code uses the delivery engine in
 * delivery.js, which ledgers and retries. */
export async function deliverWebhook(endpoint, payload) {
  const url = validateUrl(endpoint.url);
  await assertHostResolvesPublicly(url.hostname);
  const body = JSON.stringify(payload);
  const secret = resolveEndpointSecret(endpoint);
  if (!secret) throw new Error('webhook signing secret unavailable');
  const res = await fetch(url.toString(), {
    method: 'POST', redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      'X-ResolveAI-Signature': buildSignatureHeader(secret, Math.floor(Date.now() / 1000), body),
      'X-ResolveAI-Event': payload.type || 'event',
    },
    body, signal: AbortSignal.timeout(10000),
  });
  return { status: res.status, ok: res.ok };
}

export const CATALOG = [
  { type: 'website', name: 'Website widget', note: 'Embeddable JS widget with scoped public key, domain allowlist, kill-switch and streaming responses.' },
  { type: 'rest_api', name: 'REST API', note: 'Scoped, expirable, revocable API keys (SHA-256 hashed) for /api/v1/* — see GET /api/openapi.' },
  { type: 'webhooks', name: 'Outbound webhooks', note: 'Automatic signed deliveries from the event outbox with delivery ledger, bounded retries and manual retry.' },
  { type: 'email', name: 'Email', note: 'Templated email with durable delivery queue. Mock transport until a live provider is verified by an operator.' },
];

const FUTURE_CONNECTORS = [
  { type: 'shopify', name: 'Shopify', note: 'Read/support connector with synthetic fixtures; live connection requires a Shopify partner app and store authorization.' },
  { type: 'wordpress', name: 'WordPress', note: 'Widget/content integration for WordPress sites; live verification requires a reachable test site.' },
  { type: 'woocommerce', name: 'WooCommerce', note: 'Read/support connector with synthetic fixtures; live connection requires store keys.' },
  { type: 'slack', name: 'Slack', note: 'Workspace notifications and incoming events with synthetic fixtures; live verification requires a Slack app.' },
  { type: 'whatsapp', name: 'WhatsApp Business', note: 'Opt-in-only messaging architecture with synthetic fixtures; live verification requires Meta approval. No unsolicited messaging.' },
];

async function buildCatalog(db, workspaceId) {
  const nowIso = new Date().toISOString();
  const [{ data: keys }, { data: hooks }, { data: conns }, { data: deliveries }, { data: runningSyncs }, { data: widget }] = await Promise.all([
    db.from('api_keys').select('id, expires_at, revoked_at').eq('workspace_id', workspaceId),
    db.from('webhook_endpoints').select('id, active').eq('workspace_id', workspaceId),
    db.from('integration_connections').select('*').eq('workspace_id', workspaceId),
    db.from('webhook_deliveries').select('id').eq('workspace_id', workspaceId).eq('status', 'delivered').limit(1),
    db.from('sync_runs').select('connector').eq('workspace_id', workspaceId).eq('status', 'running'),
    db.from('widget_configurations').select('id, enabled').eq('workspace_id', workspaceId).maybeSingle(),
  ]);
  const syncing = new Set((runningSyncs || []).map((r) => r.connector));
  const connByType = new Map((conns || []).map((c) => [c.connector, c]));
  const catalog = [];

  for (const base of CATALOG) {
    if (base.type === 'rest_api') {
      const active = (keys || []).filter((k) => !k.revoked_at && (!k.expires_at || k.expires_at > nowIso));
      catalog.push({ ...base, status: active.length ? 'connected_verified' : 'not_configured', capabilities: ['scoped-keys', 'openapi', 'idempotency'], required_scopes: API_SCOPES });
    } else if (base.type === 'webhooks') {
      const active = (hooks || []).filter((h) => h.active);
      const status = !active.length ? 'not_configured' : (deliveries || []).length ? 'connected_verified' : 'configured_unverified';
      catalog.push({ ...base, status, capabilities: ['signed-deliveries', 'retries', 'delivery-ledger'], required_scopes: [] });
    } else if (base.type === 'website') {
      const connector = getConnector('website');
      const conn = widget ? { status: 'active', last_test_ok: true, last_test_at: null, _note: widget.enabled === false ? 'Widget configured but disabled.' : 'Widget configuration resolves.' } : null;
      catalog.push({ ...catalogEntry(connector, conn), note: base.note });
    } else if (base.type === 'email') {
      const connector = getConnector('email');
      if (connector) catalog.push(catalogEntry(connector, connByType.get('email') || null, { syncing: syncing.has('email') }));
      else catalog.push({ ...base, status: 'configured_unverified', capabilities: ['templates', 'delivery-queue', 'mock-transport'], required_scopes: [] });
    }
  }

  // Registered connectors not in the static list (Phase 05 Batch D).
  for (const connector of listConnectors()) {
    if (CATALOG.some((b) => b.type === connector.type)) continue;
    catalog.push(catalogEntry(connector, connByType.get(connector.type) || null, { syncing: syncing.has(connector.type) }));
  }
  for (const future of FUTURE_CONNECTORS) {
    if (getConnector(future.type)) continue;
    catalog.push({ ...future, status: 'not_implemented', implemented: false, capabilities: [], required_scopes: [] });
  }
  return catalog;
}

function validateEventList(input, fallback) {
  if (input === undefined || input === null) return fallback;
  if (!Array.isArray(input)) throw badRequest('events must be an array');
  const events = [...new Set(input.map((e) => String(e).trim()).filter(Boolean))].slice(0, 20);
  const invalid = events.filter((e) => e !== '*' && !EVENT_TYPES.includes(e));
  if (invalid.length) throw badRequest(`Unknown event type(s): ${invalid.join(', ')}`);
  return events.length ? events : fallback;
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    const ctx = await requireWorkspace(req, { permission: 'integrations:manage' });
    const db = serviceDb();
    const ws = ctx.workspaceId;

    if (req.method === 'GET') {
      const [{ data: keys }, { data: hooks }, { data: conns }] = await Promise.all([
        db.from('api_keys').select('id, name, prefix, scopes, last_used_at, expires_at, created_at, revoked_at')
          .eq('workspace_id', ws).order('created_at', { ascending: false }),
        db.from('webhook_endpoints').select('id, url, description, events, active, signing_secret_encrypted, created_at, updated_at')
          .eq('workspace_id', ws).order('created_at', { ascending: false }),
        db.from('integration_connections')
          .select('id, connector, status, config, last_test_at, last_test_ok, last_error, last_event_at, sync_cursor, created_at, updated_at')
          .eq('workspace_id', ws),
      ]);
      const [{ data: syncRuns }, { data: emailDeliveries }] = await Promise.all([
        db.from('sync_runs').select('*').eq('workspace_id', ws).order('started_at', { ascending: false }).limit(10),
        db.from('email_deliveries').select('id, template, recipient, subject, status, attempts, error, transport, created_at, sent_at')
          .eq('workspace_id', ws).order('created_at', { ascending: false }).limit(10),
      ]);
      const catalog = await buildCatalog(db, ws);
      return sendJson(res, 200, {
        catalog,
        api_keys: keys || [],
        webhook_endpoints: (hooks || []).map((h) => ({
          ...h, signing_secret_encrypted: undefined,
          secret_encrypted: Boolean(h.signing_secret_encrypted),
          secret_legacy_plaintext: !h.signing_secret_encrypted,
        })),
        connections: conns || [],
        sync_runs: syncRuns || [],
        email_deliveries: emailDeliveries || [],
        encryption_configured: isEncryptionConfigured(),
        available_scopes: API_SCOPES,
        available_events: EVENT_TYPES,
      });
    }

    if (req.method === 'POST') {
      const body = await readBody(req);

      if (body.action === 'create_api_key') {
        const name = reqString(body, 'name', { max: 120 });
        const scopes = body.scopes === undefined
          ? [...API_SCOPES]
          : normalizeScopes(body.scopes);
        if (scopes === null) throw badRequest(`scopes must be a subset of: ${API_SCOPES.join(', ')}`);
        let expiresAt = null;
        if (body.expires_at) {
          const d = new Date(body.expires_at);
          if (Number.isNaN(d.getTime()) || d <= new Date()) throw badRequest('expires_at must be a future date');
          expiresAt = d.toISOString();
        }
        const rawKey = generateApiKey();
        const { data, error } = await db.from('api_keys').insert({
          workspace_id: ws, name, key_hash: hashCredential(rawKey), prefix: rawKey.slice(0, 12),
          scopes, created_by: ctx.user.id, expires_at: expiresAt,
        }).select('id, name, prefix, scopes, expires_at, created_at').single();
        if (error) throw error;
        await logAudit(req, { workspaceId: ws, actorId: ctx.user.id, action: 'api_key.created', targetType: 'api_key', targetId: data.id, metadata: { scopes } });
        return sendJson(res, 201, { ...data, api_key: rawKey, note: 'Store this key now — only its SHA-256 hash is kept. It stops working when revoked or expired.' });
      }

      if (body.action === 'revoke_api_key') {
        if (!isUuid(body.id)) throw badRequest('id required');
        const { error } = await db.from('api_keys').update({ revoked_at: new Date().toISOString() })
          .eq('id', body.id).eq('workspace_id', ws);
        if (error) throw error;
        await logAudit(req, { workspaceId: ws, actorId: ctx.user.id, action: 'api_key.revoked', targetType: 'api_key', targetId: body.id });
        return sendJson(res, 200, { revoked: true });
      }

      if (body.action === 'create_webhook') {
        const url = validateUrl(reqString(body, 'url', { max: 2000 }));
        await assertHostResolvesPublicly(url.hostname);
        const events = validateEventList(body.events, ['conversation.escalated', 'ticket.created']);
        const description = optString(body, 'description', { max: 300, fallback: '' });
        const secret = generateWebhookSecret();
        const encrypted = encryptSecret(secret); // fails closed (503) when INTEGRATION_ENCRYPTION_KEY unset
        const { data, error } = await db.from('webhook_endpoints').insert({
          workspace_id: ws, url: url.toString(), signing_secret: '', signing_secret_encrypted: encrypted,
          description, events, active: true,
        }).select('id, url, description, events, active, created_at').single();
        if (error) throw error;
        await logAudit(req, { workspaceId: ws, actorId: ctx.user.id, action: 'webhook.created', targetType: 'webhook_endpoint', targetId: data.id });
        return sendJson(res, 201, { ...data, signing_secret: secret, note: 'Verify deliveries with HMAC-SHA256 header X-ResolveAI-Signature: t=<unix>,v1=<hmac(t + "." + rawBody)>.' });
      }

      if (body.action === 'update_webhook') {
        if (!isUuid(body.id)) throw badRequest('id required');
        const { data: ep } = await db.from('webhook_endpoints').select('id').eq('id', body.id).eq('workspace_id', ws).maybeSingle();
        if (!ep) throw notFound('Webhook endpoint not found');
        const patch = { updated_at: new Date().toISOString() };
        if (body.url !== undefined) {
          const url = validateUrl(reqString(body, 'url', { max: 2000 }));
          await assertHostResolvesPublicly(url.hostname);
          patch.url = url.toString();
        }
        if (body.events !== undefined) patch.events = validateEventList(body.events, ep.events);
        if (body.description !== undefined) patch.description = optString(body, 'description', { max: 300, fallback: '' });
        if (body.active !== undefined) patch.active = body.active === true;
        const { data, error } = await db.from('webhook_endpoints').update(patch).eq('id', body.id).eq('workspace_id', ws)
          .select('id, url, description, events, active, created_at, updated_at').single();
        if (error) throw error;
        await logAudit(req, { workspaceId: ws, actorId: ctx.user.id, action: 'webhook.updated', targetType: 'webhook_endpoint', targetId: body.id, metadata: { active: patch.active } });
        return sendJson(res, 200, data);
      }

      if (body.action === 'rotate_webhook_secret') {
        if (!isUuid(body.id)) throw badRequest('id required');
        const { data: ep } = await db.from('webhook_endpoints').select('id').eq('id', body.id).eq('workspace_id', ws).maybeSingle();
        if (!ep) throw notFound('Webhook endpoint not found');
        const secret = generateWebhookSecret();
        const encrypted = encryptSecret(secret);
        const { error } = await db.from('webhook_endpoints')
          .update({ signing_secret: '', signing_secret_encrypted: encrypted, updated_at: new Date().toISOString() })
          .eq('id', body.id).eq('workspace_id', ws);
        if (error) throw error;
        await logAudit(req, { workspaceId: ws, actorId: ctx.user.id, action: 'webhook.secret_rotated', targetType: 'webhook_endpoint', targetId: body.id });
        return sendJson(res, 200, { id: body.id, signing_secret: secret, note: 'Store the new secret now; the previous secret stops verifying immediately.' });
      }

      if (body.action === 'test_webhook') {
        if (!isUuid(body.id)) throw badRequest('id required');
        const { data: ep } = await db.from('webhook_endpoints').select('*').eq('id', body.id).eq('workspace_id', ws).single();
        if (!ep) throw notFound('Webhook endpoint not found');
        const { data: delivery, error: derr } = await db.from('webhook_deliveries').insert({
          workspace_id: ws, endpoint_id: ep.id, event_id: null, event_type: 'ping', status: 'pending',
        }).select().maybeSingle();
        if (derr) throw derr;
        const status = await attemptDelivery({
          db,
          delivery: {
            ...delivery,
            _event: { id: delivery.id, type: 'ping', workspace_id: ws, payload: { test: true, sent_at: new Date().toISOString() } },
            _payload: { test: true },
          },
          endpoint: ep, secret: safeResolve(ep),
        });
        const { data: fresh } = await db.from('webhook_deliveries').select('*').eq('id', delivery.id).maybeSingle();
        return sendJson(res, 200, { delivered: status === 'delivered', http_status: fresh?.response_status || null, delivery_id: delivery.id, status: fresh?.status || status, error: fresh?.error || null });
      }

      if (body.action === 'list_deliveries') {
        let query = db.from('webhook_deliveries').select('*').eq('workspace_id', ws)
          .order('created_at', { ascending: false }).limit(Math.min(100, Math.max(1, parseInt(body.limit || '50', 10) || 50)));
        if (body.endpoint_id) query = query.eq('endpoint_id', body.endpoint_id);
        if (body.status) query = query.eq('status', body.status);
        const { data, error } = await query;
        if (error) throw error;
        return sendJson(res, 200, { deliveries: data || [] });
      }

      if (body.action === 'retry_delivery') {
        if (!isUuid(body.id)) throw badRequest('id required');
        const result = await manualRetryDelivery(db, ws, body.id);
        if (!result) throw notFound('Delivery not found');
        await logAudit(req, { workspaceId: ws, actorId: ctx.user.id, action: 'webhook.delivery_retried', targetType: 'webhook_delivery', targetId: body.id });
        return sendJson(res, 200, { delivery: result.delivery, status: result.status });
      }

      if (body.action === 'delete_webhook') {
        if (!isUuid(body.id)) throw badRequest('id required');
        const { error } = await db.from('webhook_endpoints').delete().eq('id', body.id).eq('workspace_id', ws);
        if (error) throw error;
        await logAudit(req, { workspaceId: ws, actorId: ctx.user.id, action: 'webhook.deleted', targetType: 'webhook_endpoint', targetId: body.id });
        return sendJson(res, 200, { deleted: true });
      }

      if (body.action === 'upsert_connection') {
        const connectorType = reqString(body, 'connector', { max: 60 });
        const connector = getConnector(connectorType);
        if (!connector) throw badRequest(`Unknown connector: ${connectorType}`);
        if (!connector.implemented) throw badRequest(`Connector ${connectorType} is not implemented`);
        const config = stripSecretConfig(body.config && typeof body.config === 'object' ? body.config : {});
        const hasCreds = body.credentials && typeof body.credentials === 'object' && Object.keys(body.credentials).length > 0;
        const credentialsEncrypted = hasCreds ? encryptSecret(JSON.stringify(body.credentials)) : null;
        const { data: existing } = await db.from('integration_connections').select('id, credentials_encrypted')
          .eq('workspace_id', ws).eq('connector', connectorType).maybeSingle();
        const row = {
          workspace_id: ws, connector: connectorType, config,
          status: 'configured_unverified', updated_at: new Date().toISOString(),
          ...(hasCreds ? { credentials_encrypted: credentialsEncrypted } : {}),
          ...(!existing ? {} : {}),
        };
        let data;
        if (existing) {
          const { data: updated, error } = await db.from('integration_connections').update(row).eq('id', existing.id).select().single();
          if (error) throw error;
          data = updated;
        } else {
          const { data: inserted, error } = await db.from('integration_connections').insert(row).select().single();
          if (error) throw error;
          data = inserted;
        }
        await logAudit(req, { workspaceId: ws, actorId: ctx.user.id, action: 'connection.configured', targetType: 'integration_connection', targetId: data.id, metadata: { connector: connectorType, credentials: hasCreds } });
        return sendJson(res, existing ? 200 : 201, sanitizeConnection(data));
      }

      if (body.action === 'test_connection') {
        const connectorType = reqString(body, 'connector', { max: 60 });
        const connector = getConnector(connectorType);
        if (!connector) throw badRequest(`Unknown connector: ${connectorType}`);
        const { data: conn } = await db.from('integration_connections').select('*')
          .eq('workspace_id', ws).eq('connector', connectorType).maybeSingle();
        if (!conn) throw notFound('Connection not configured');
        if (typeof connector.testConnection !== 'function') throw badRequest(`Connector ${connectorType} has no connection test`);
        let credentials = null;
        if (conn.credentials_encrypted) {
          try { credentials = JSON.parse(decryptSecret(conn.credentials_encrypted)); } catch { credentials = null; }
        }
        const result = await connector.testConnection({ db, workspaceId: ws, connection: conn, credentials, fetchImpl: fetch });
        const ok = result?.ok === true;
        const patch = {
          last_test_at: new Date().toISOString(), last_test_ok: ok,
          last_error: ok ? null : sanitizeError(result?.detail || 'connection test failed'),
          status: ok ? 'connected_verified' : 'degraded',
          updated_at: new Date().toISOString(),
        };
        const { data: updated } = await db.from('integration_connections').update(patch).eq('id', conn.id).select().maybeSingle();
        await logAudit(req, { workspaceId: ws, actorId: ctx.user.id, action: ok ? 'connection.test_ok' : 'connection.test_failed', targetType: 'integration_connection', targetId: conn.id, metadata: { connector: connectorType } });
        return sendJson(res, 200, { ok, detail: result?.detail || null, connection: sanitizeConnection(updated || { ...conn, ...patch }) });
      }

      if (body.action === 'disconnect_connection') {
        const connectorType = reqString(body, 'connector', { max: 60 });
        const { data: conn } = await db.from('integration_connections').select('id')
          .eq('workspace_id', ws).eq('connector', connectorType).maybeSingle();
        if (!conn) throw notFound('Connection not configured');
        const { error } = await db.from('integration_connections')
          .update({ status: 'disconnected', credentials_encrypted: null, last_test_ok: null, updated_at: new Date().toISOString() })
          .eq('id', conn.id);
        if (error) throw error;
        await logAudit(req, { workspaceId: ws, actorId: ctx.user.id, action: 'connection.disconnected', targetType: 'integration_connection', targetId: conn.id, metadata: { connector: connectorType } });
        await publishEvent(db, {
          workspaceId: ws, type: 'integration.disconnected', resourceType: 'integration_connection', resourceId: conn.id,
          payload: { connector: connectorType }, idempotencyKey: `integration.disconnected:${conn.id}:${Date.now()}`,
        });
        return sendJson(res, 200, { disconnected: true, connector: connectorType });
      }

      if (body.action === 'send_notification') {
        const connectorType = reqString(body, 'connector', { max: 60 });
        const connector = getConnector(connectorType);
        if (!connector || typeof connector.notify !== 'function') throw badRequest(`Connector ${connectorType} has no notification support`);
        const { data: conn } = await db.from('integration_connections').select('*')
          .eq('workspace_id', ws).eq('connector', connectorType).maybeSingle();
        if (!conn) throw notFound('Connection not configured');
        let credentials = null;
        if (conn.credentials_encrypted) {
          try { credentials = JSON.parse(decryptSecret(conn.credentials_encrypted)); } catch { credentials = null; }
        }
        const result = await connector.notify({
          db, workspaceId: ws, connection: conn, credentials, fetchImpl: fetch,
          text: body.text ? String(body.text) : undefined,
          channel: body.channel ? String(body.channel) : undefined,
          to: body.to ? String(body.to) : undefined,
          template: body.template ? String(body.template) : undefined,
          vars: body.vars && typeof body.vars === 'object' ? body.vars : {},
          dedupeKey: body.dedupe_key ? String(body.dedupe_key) : undefined,
          optedIn: body.opted_in === true,
        });
        await logAudit(req, { workspaceId: ws, actorId: ctx.user.id, action: result.ok ? 'connection.notified' : 'connection.notify_failed', targetType: 'integration_connection', targetId: conn.id, metadata: { connector: connectorType } });
        return sendJson(res, 200, { ok: result.ok === true, detail: result.detail || null, status: result.status || null, transport: result.transport || null });
      }

      if (body.action === 'sync_now') {
        const connectorType = reqString(body, 'connector', { max: 60 });
        const result = await runConnectorSync(db, { workspaceId: ws, connectorType });
        await logAudit(req, { workspaceId: ws, actorId: ctx.user.id, action: result.ok ? 'connection.synced' : 'connection.sync_failed', targetType: 'integration_connection', targetId: result.runId || null, metadata: { connector: connectorType, reason: result.reason || null, counts: result.counts || null } });
        return sendJson(res, 200, result);
      }

      if (body.action === 'list_email_deliveries') {
        let query = db.from('email_deliveries').select('*').eq('workspace_id', ws)
          .order('created_at', { ascending: false }).limit(Math.min(50, Math.max(1, parseInt(body.limit || '20', 10) || 20)));
        if (body.status) query = query.eq('status', body.status);
        const { data, error } = await query;
        if (error) throw error;
        return sendJson(res, 200, { deliveries: data || [] });
      }

      if (body.action === 'test_email') {
        const to = reqString(body, 'to', { max: 254 });
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw badRequest('to must be a valid email address');
        const { delivery, rendered } = await queueEmail(db, {
          workspaceId: ws, template: 'test_email', to, dedupeKey: `test:${to}:${Date.now()}`,
        });
        const transport = resolveTransport();
        await processEmailQueue(db, { transport, limit: 5 });
        const { data: fresh } = delivery?.id
          ? await db.from('email_deliveries').select('*').eq('id', delivery.id).maybeSingle()
          : { data: null };
        await logAudit(req, { workspaceId: ws, actorId: ctx.user.id, action: 'email.test_sent', targetType: 'email_delivery', targetId: delivery?.id || null, metadata: { transport: transport.name } });
        return sendJson(res, 200, { ok: fresh?.status === 'sent', status: fresh?.status || 'queued', delivery_id: delivery?.id || null, transport: transport.name, subject: rendered.subject });
      }

      throw badRequest('Unknown action');
    }
    return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Method not allowed' } });
  } catch (e) { sendError(res, e); }
}

function safeResolve(endpoint) {
  try { return resolveEndpointSecret(endpoint); } catch { return null; }
}

function sanitizeConnection(conn) {
  if (!conn) return conn;
  const { credentials_encrypted, ...rest } = conn;
  void credentials_encrypted;
  return { ...rest, credentials_configured: Boolean(credentials_encrypted) };
}
