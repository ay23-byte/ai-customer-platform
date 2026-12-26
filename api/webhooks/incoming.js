import { handleCors, sendJson, sendError, readBody, badRequest, notFound, unauthorized } from '../_lib/http.js';
import { serviceDb } from '../_lib/db.js';
import { enforceRateLimit } from '../_lib/ratelimit.js';
import { isUuid } from '../_lib/validate.js';
import { decryptSecret } from '../_lib/integrations/credentials.js';
import { getConnector } from '../_lib/integrations/registry.js';
import '../_lib/integrations/connectors/index.js';
import { recordIncomingEvent, unsupportedError } from '../_lib/integrations/inbound.js';
import { ingestOmnichannelMessage } from '../_lib/integrations/omnichannel.js';
import { logAudit } from '../_lib/audit.js';

// Unified secure incoming-webhook receiver (TASK 05.6).
// POST /api/webhooks/incoming?connector=slack&workspace_id=<uuid>
// (path form /api/webhooks/incoming/<connector>/<uuid> also accepted).
// Order of operations is security-critical: resolve connector + connection,
// decrypt credentials, VERIFY signature over the raw body, then parse and
// normalize. Every event is deduped in incoming_events before processing,
// so provider retries are safe. Valid signed requests always ack 200 with
// per-event outcomes; unsigned/malformed requests are rejected outright.

function routingOf(req) {
  const url = new URL(req.url || '/', 'http://internal');
  const parts = url.pathname.split('/').filter(Boolean); // api, webhooks, incoming, [connector, ws]
  const q = Object.fromEntries(url.searchParams.entries());
  return {
    connector: q.connector || parts[3] || null,
    workspaceId: q.workspace_id || q.workspaceId || parts[4] || null,
  };
}

export default async function handler(req, res) {
  if (handleCors(req, res, { methods: 'POST, OPTIONS' })) return;
  try {
    if (req.method !== 'POST' && req.method !== 'GET') return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'POST or GET only' } });
    const { connector: connectorType, workspaceId } = routingOf(req);
    if (!connectorType) throw badRequest('connector query parameter required');
    if (!isUuid(workspaceId)) throw badRequest('workspace_id (uuid) query parameter required');
    const connector = getConnector(connectorType);
    if (!connector || typeof connector.verifyIncoming !== 'function' || typeof connector.handleIncoming !== 'function') {
      throw notFound(`No incoming receiver for connector: ${connectorType}`);
    }
    const db = serviceDb();
    await enforceRateLimit(req, res, `inbound:${connectorType}:${workspaceId}`, { limit: 300, windowMs: 60_000 });

    const { data: connection } = await db.from('integration_connections').select('*')
      .eq('workspace_id', workspaceId).eq('connector', connectorType).maybeSingle();
    if (!connection) throw notFound('Connector is not configured for this workspace');
    if (connection.status === 'disconnected') throw unauthorized('Connector is disconnected');

    let credentials = null;
    if (connection.credentials_encrypted) {
      try { credentials = JSON.parse(decryptSecret(connection.credentials_encrypted)); }
      catch { credentials = null; }
    }

    // Provider setup handshake (e.g. WhatsApp hub.challenge over GET).
    if (req.method === 'GET') {
      const challenge = connector.verifySetup
        ? await connector.verifySetup({ query: new URL(req.url || '/', 'http://internal').searchParams, connection, credentials })
        : null;
      if (challenge === null || challenge === undefined) throw unauthorized('Webhook setup verification failed');
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.statusCode = 200;
      return res.end(String(challenge));
    }

    const raw = await readBody(req, { raw: true, limitBytes: 512_000 });
    const rawBody = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw ?? '');

    const verified = await connector.verifyIncoming({ req, rawBody, headers: req.headers || {}, connection, credentials });
    if (!verified) throw unauthorized('Webhook signature verification failed');

    let body;
    try { body = JSON.parse(rawBody || '{}'); }
    catch { throw badRequest('Request body must be valid JSON'); }

    let parsed;
    try {
      parsed = await connector.handleIncoming({ body, headers: req.headers || {}, connection, credentials });
    } catch (e) {
      if (e.code === 'unsupported' || e.code === 'invalid_message') throw badRequest(e.message);
      throw e;
    }
    // Provider challenge-response (e.g. Slack url_verification)
    if (parsed && typeof parsed === 'object' && 'challenge' in parsed) {
      return sendJson(res, 200, { challenge: parsed.challenge });
    }
    const events = Array.isArray(parsed?.events) ? parsed.events : [];
    const counts = { received: events.length, processed: 0, duplicates: 0, failed: 0, unsupported: 0 };

    for (const evt of events) {
      const outcome = await recordIncomingEvent(db, {
        connector: connectorType,
        workspaceId,
        externalEventId: evt.externalEventId,
        eventType: evt.eventType || null,
        rawBody,
        process: async () => {
          if (evt.unsupported) throw unsupportedError(`unsupported event type: ${evt.eventType || 'unknown'}`);
          if (evt.message) {
            return ingestOmnichannelMessage(db, { workspaceId, connector: connectorType, message: evt.message });
          }
          return null; // record-only event (e.g. provider heartbeat)
        },
      });
      if (outcome.duplicate) counts.duplicates++;
      else if (outcome.outcome === 'processed') counts.processed++;
      else if (outcome.outcome === 'unsupported') counts.unsupported++;
      else counts.failed++;
    }

    if (counts.received > 0) {
      try {
        await db.from('integration_connections').update({ last_event_at: new Date().toISOString() }).eq('id', connection.id);
      } catch { /* bookkeeping only */ }
      await logAudit(req, {
        workspaceId, actorId: null, action: 'incoming.processed',
        targetType: 'integration_connection', targetId: connection.id,
        metadata: { connector: connectorType, ...counts },
      });
    }
    return sendJson(res, 200, { ok: true, ...counts });
  } catch (e) { sendError(res, e); }
}
