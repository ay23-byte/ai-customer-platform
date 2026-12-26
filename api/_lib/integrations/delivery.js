import { createHmac } from 'node:crypto';
import { validateUrl, assertHostResolvesPublicly } from '../ingest.js';
import { decryptSecretOrLegacy, safeEqual } from './credentials.js';
import { nextAttemptAt, nextAttemptStatus, parseRetryAfter, RETRY_POLICY } from './retry.js';
import { logAiEvent } from '../ai/observability.js';

// Outbound webhook delivery engine (TASK 05.5).
// Flow: event_outbox row -> one webhook_deliveries row per subscribed active
// endpoint (unique on endpoint+event, so fan-out is idempotent) -> signed
// POST with bounded exponential retries -> delivery ledger retained for
// inspection and manual retry. Secrets: encrypted at rest (Phase 05);
// legacy plaintext rows still verify until rotated.

export function resolveEndpointSecret(endpoint, env = process.env) {
  if (!endpoint) return null;
  if (endpoint.signing_secret_encrypted) return decryptSecretOrLegacy(endpoint.signing_secret_encrypted, env);
  return endpoint.signing_secret || null;
}

export function endpointSecretIsEncrypted(endpoint) {
  return Boolean(endpoint?.signing_secret_encrypted);
}

export function signPayload(secret, timestampSec, body) {
  return createHmac('sha256', String(secret)).update(`${timestampSec}.${body}`).digest('hex');
}

export function buildSignatureHeader(secret, timestampSec, body) {
  return `t=${timestampSec},v1=${signPayload(secret, timestampSec, body)}`;
}

/** Verify `t=...,v1=...` (current) and legacy `sha256=<hmac(body)>` headers.
 * Returns false for stale timestamps outside tolerance. */
export function verifyWebhookSignature(secret, header, body, { toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000) } = {}) {
  if (!secret || !header) return false;
  const bodyStr = typeof body === 'string' ? body : JSON.stringify(body);
  const h = String(header);
  if (h.startsWith('sha256=')) {
    return safeEqual(h.slice('sha256='.length), createHmac('sha256', String(secret)).update(bodyStr).digest('hex'));
  }
  const tMatch = /(?:^|,)\s*t=(\d+)/.exec(h);
  const vMatch = /(?:^|,)\s*v1=([0-9a-f]+)/.exec(h);
  if (!tMatch || !vMatch) return false;
  const ts = Number(tMatch[1]);
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > toleranceSec) return false;
  return safeEqual(vMatch[1], signPayload(secret, ts, bodyStr));
}

export function buildEnvelope(event) {
  return {
    id: event.id,
    type: event.type,
    schema_version: event.schema_version || 1,
    workspace_id: event.workspace_id,
    resource_type: event.resource_type || null,
    resource_id: event.resource_id || null,
    created_at: event.created_at || new Date().toISOString(),
    data: event.payload || {},
  };
}

const sanitizeError = (e) => String(e?.message || e || 'delivery failed').replace(/\s+/g, ' ').slice(0, 300);

/** Fan an outbox event out to subscribed endpoints. Idempotent per
 * (endpoint,event). Returns the delivery rows newly created. */
export async function enqueueDeliveries(db, event) {
  if (!event?.workspace_id || !event?.type) return [];
  const { data: endpoints, error } = await db.from('webhook_endpoints')
    .select('id, url, events, active')
    .eq('workspace_id', event.workspace_id)
    .eq('active', true);
  if (error) throw error;
  const subscribed = (endpoints || []).filter((ep) => {
    const evs = Array.isArray(ep.events) ? ep.events : [];
    return evs.includes('*') || evs.includes(event.type);
  });
  const created = [];
  for (const ep of subscribed) {
    const { data, error: ierr } = await db.from('webhook_deliveries').insert({
      workspace_id: event.workspace_id,
      endpoint_id: ep.id,
      event_id: event.id || null,
      event_type: event.type,
      payload_hash: null,
    }).select().maybeSingle();
    if (ierr) {
      if (ierr.code === '23505' || /duplicate|unique/i.test(ierr.message || '')) continue; // already enqueued
      throw ierr;
    }
    if (data) created.push(data);
  }
  return created;
}

/** One delivery attempt: SSRF-guarded signed POST, ledger update, retry
 * scheduling with bounded exponential backoff. */
export async function attemptDelivery({ db, delivery, endpoint, secret, fetchImpl = fetch, lookup = undefined, now = Date.now() }) {
  const attempts = (delivery.attempts || 0) + 1;
  const finish = async (patch) => {
    const { error } = await db.from('webhook_deliveries').update({
      attempts, updated_at: new Date().toISOString(), ...patch,
    }).eq('id', delivery.id);
    if (error) logAiEvent('webhook_delivery_update_failed', { delivery_id: delivery.id, detail: error.message });
    return patch.status;
  };
  try {
    if (!endpoint) throw new Error('webhook endpoint not found');
    if (!secret) throw new Error('webhook signing secret unavailable (encrypted secret requires INTEGRATION_ENCRYPTION_KEY)');
    const url = validateUrl(endpoint.url);
    await assertHostResolvesPublicly(url.hostname, lookup);
    const envelope = buildEnvelope(delivery._event || { type: delivery.event_type, workspace_id: delivery.workspace_id, payload: delivery._payload || {} });
    const body = JSON.stringify(envelope);
    const ts = Math.floor(now / 1000);
    const res = await fetchImpl(url.toString(), {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        'X-ResolveAI-Signature': buildSignatureHeader(secret, ts, body),
        'X-ResolveAI-Event': delivery.event_type,
        'X-ResolveAI-Delivery': delivery.id,
      },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) {
      return finish({ status: 'delivered', response_status: res.status, error: null, delivered_at: new Date().toISOString() });
    }
    const retryAfterMs = parseRetryAfter(res.headers?.get?.('retry-after'), now);
    const status = nextAttemptStatus(attempts);
    return finish({
      status,
      response_status: res.status,
      error: `endpoint responded ${res.status}`,
      ...(status === 'failed' ? { next_attempt_at: nextAttemptAt(attempts, { now, retryAfterMs }) } : {}),
    });
  } catch (e) {
    const status = nextAttemptStatus(attempts);
    return finish({
      status,
      response_status: null,
      error: sanitizeError(e),
      ...(status === 'failed' ? { next_attempt_at: nextAttemptAt(attempts, { now }) } : {}),
    });
  }
}

async function loadEvent(db, eventId) {
  const { data } = await db.from('event_outbox').select('*').eq('id', eventId).maybeSingle();
  return data || null;
}

async function attemptRow(db, delivery, { fetchImpl, lookup = undefined, endpointCache = new Map(), env = process.env }) {
  let endpoint = endpointCache.get(delivery.endpoint_id);
  if (endpoint === undefined) {
    const { data } = await db.from('webhook_endpoints').select('*').eq('id', delivery.endpoint_id).maybeSingle();
    endpoint = data || null;
    endpointCache.set(delivery.endpoint_id, endpoint);
  }
  let event = delivery._event || null;
  if (!event && delivery.event_id) event = await loadEvent(db, delivery.event_id);
  const secret = endpoint ? resolveEndpointSecretSafe(endpoint, env) : null;
  return attemptDelivery({ db, delivery: { ...delivery, _event: event || undefined }, endpoint, secret, fetchImpl, lookup });
}

function resolveEndpointSecretSafe(endpoint, env) {
  try { return resolveEndpointSecret(endpoint, env); } catch { return null; }
}

/** Enqueue + immediately attempt all deliveries for one outbox event.
 * Called by business handlers right after emitEvent so webhooks are
 * automatic in the same request, and by the worker for queued events. */
export async function dispatchEvent(db, event, { fetchImpl = fetch, lookup = undefined } = {}) {
  if (!event?.id) return { enqueued: 0, delivered: 0, failed: 0, dead: 0 };
  const created = await enqueueDeliveries(db, event);
  const { data: rows } = await db.from('webhook_deliveries')
    .select('*').eq('event_id', event.id).in('status', ['pending', 'failed']);
  const endpointCache = new Map();
  let delivered = 0, failed = 0, dead = 0;
  for (const row of rows || []) {
    const status = await attemptRow(db, { ...row, _event: event }, { fetchImpl, lookup, endpointCache });
    if (status === 'delivered') delivered++;
    else if (status === 'dead') dead++;
    else failed++;
  }
  await db.from('event_outbox').update({ dispatched_at: new Date().toISOString() }).eq('id', event.id);
  return { enqueued: created.length, delivered, failed, dead };
}

/** Worker entry point: attempt deliveries whose retry time has arrived. */
export async function processDueDeliveries(db, { limit = 20, fetchImpl = fetch, lookup = undefined } = {}) {
  const { data: rows, error } = await db.from('webhook_deliveries')
    .select('*')
    .in('status', ['pending', 'failed'])
    .lte('next_attempt_at', new Date().toISOString())
    .order('next_attempt_at', { ascending: true })
    .limit(limit);
  if (error) throw error;
  const endpointCache = new Map();
  const counts = { attempted: 0, delivered: 0, failed: 0, dead: 0 };
  for (const row of rows || []) {
    const status = await attemptRow(db, row, { fetchImpl, lookup, endpointCache });
    counts.attempted++;
    if (status === 'delivered') counts.delivered++;
    else if (status === 'dead') counts.dead++;
    else counts.failed++;
  }
  return counts;
}

/** Manual retry from the dashboard: resets a failed/dead delivery to due-now
 * with a fresh attempt budget, then attempts it immediately. */
export async function manualRetryDelivery(db, workspaceId, deliveryId, { fetchImpl = fetch, lookup = undefined } = {}) {
  const { data: row } = await db.from('webhook_deliveries').select('*')
    .eq('id', deliveryId).eq('workspace_id', workspaceId).maybeSingle();
  if (!row) return null;
  if (row.status === 'delivered') return { delivery: row, status: 'delivered' };
  const { data: reset, error } = await db.from('webhook_deliveries').update({
    status: 'pending', attempts: 0, next_attempt_at: new Date().toISOString(), error: null, updated_at: new Date().toISOString(),
  }).eq('id', row.id).select().maybeSingle();
  if (error) throw error;
  const status = await attemptRow(db, reset || row, { fetchImpl, lookup });
  const { data: fresh } = await db.from('webhook_deliveries').select('*').eq('id', row.id).maybeSingle();
  return { delivery: fresh || row, status };
}

export { RETRY_POLICY };
