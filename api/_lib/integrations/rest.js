import { badRequest, sendJson } from '../http.js';
import { authenticateApiKey, requireScope } from './auth-api-key.js';
import { emitEvent, sanitizeEventPayload } from './events.js';
import { dispatchEvent } from './delivery.js';
import { isUuid } from '../validate.js';

export { authenticateApiKey, requireScope };

/** Extract `<base>/<id>` resource id from the request path (Vercel + local
 * dev both pass the full path through). Returns null when absent. */
export function resourceIdFromPath(req, base) {
  const url = new URL(req.url || '/', 'http://internal');
  const parts = url.pathname.split('/').filter(Boolean); // ['api','v1','tickets','<id>']
  const idx = parts.indexOf(base);
  if (idx === -1) return null;
  const id = parts[idx + 1];
  return id && isUuid(id) ? id : null;
}

export function pathIdOrBadRequest(req, base) {
  const id = resourceIdFromPath(req, base);
  if (!id) throw badRequest(`A valid ${base} id is required in the path`);
  return id;
}

export function sendList(res, items, total, { limit = 50, offset = 0 }) {
  return sendJson(res, 200, {
    data: items,
    pagination: { limit, offset, total: typeof total === 'number' ? total : items.length },
  });
}

/** Emit an event and immediately fan it out to webhook subscribers.
 * Business handlers call this after their primary write succeeds. */
export async function publishEvent(db, params, { fetchImpl } = {}) {
  const r = await emitEvent(db, params);
  if (r.ok && r.event) {
    try { await dispatchEvent(db, r.event, { fetchImpl }); }
    catch (e) { /* delivery failures are ledgered per-endpoint; never fail the business write */ void e; }
  }
  return r;
}

/**
 * Idempotency for REST creates, backed by the outbox unique index on
 * (workspace_id, idempotency_key). Pattern:
 *   const claim = await claimRestCreate(db, ws, headerKey, 'ticket.created', 'ticket');
 *   if (claim.replay) return 200 with the existing resource;
 *   ... create resource ...
 *   await completeRestCreate(db, claim, resourceId, payload); // also dispatches webhooks
 * When no Idempotency-Key header is supplied, claim returns { claimed:false,
 * passthrough:true } and complete() degrades to a plain publishEvent.
 */
export async function claimRestCreate(db, workspaceId, clientKey, type, resourceType) {
  const key = clientKey ? `rest:${type}:${String(clientKey).slice(0, 128)}` : null;
  if (!key) return { claimed: false, passthrough: true, key: null };
  const { data, error } = await db.from('event_outbox').insert({
    workspace_id: workspaceId, type, schema_version: 1, resource_type: resourceType,
    resource_id: null, payload: { _claim: true }, idempotency_key: key,
  }).select().maybeSingle();
  if (!error && data) return { claimed: true, passthrough: false, key, eventId: data.id };
  if (error && (error.code === '23505' || /duplicate|unique/i.test(error.message || ''))) {
    const { data: existing } = await db.from('event_outbox').select('*')
      .eq('workspace_id', workspaceId).eq('idempotency_key', key).maybeSingle();
    return { claimed: false, passthrough: false, key, replayEvent: existing || null };
  }
  if (error) throw error;
  return { claimed: false, passthrough: true, key: null };
}

export async function completeRestCreate(db, claim, { workspaceId, type, resourceType, resourceId, payload = {}, fetchImpl } = {}) {
  if (claim?.passthrough || !claim?.key) {
    return publishEvent(db, { workspaceId, type, resourceType, resourceId, payload }, { fetchImpl });
  }
  if (!claim.claimed) return { ok: false, skipped: true };
  const { data: updated } = await db.from('event_outbox').update({
    resource_id: resourceId || null,
    payload: sanitizeEventPayload(payload),
  }).eq('id', claim.eventId).select().maybeSingle();
  const event = updated || { id: claim.eventId, workspace_id: workspaceId, type, resource_type: resourceType, resource_id: resourceId, payload };
  try { await dispatchEvent(db, event, { fetchImpl }); } catch { /* ledgered per endpoint */ }
  return { ok: true, event };
}

export function idempotencyKeyOf(req) {
  const h = req.headers?.['idempotency-key'] || req.headers?.['Idempotency-Key'];
  return h ? String(h) : null;
}
