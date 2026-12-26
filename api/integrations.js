import { createHash, randomBytes, createHmac } from 'node:crypto';
import { handleCors, sendJson, sendError, readBody, badRequest, notFound } from './_lib/http.js';
import { requireWorkspace } from './_lib/auth.js';
import { serviceDb } from './_lib/db.js';
import { reqString, isUuid } from './_lib/validate.js';
import { validateUrl, assertHostResolvesPublicly } from './_lib/ingest.js';
import { logAudit } from './_lib/audit.js';

/**
 * Integrations registry + outbound webhooks + workspace API keys.
 * Third-party adapters (Shopify/WordPress/WooCommerce/Slack/WhatsApp) are
 * reported as `not_configured` until real credentials + verification exist
 * — the UI must never claim they are connected. The website widget, REST
 * API keys and signed outbound webhooks are functional.
 */
export const CATALOG = [
  { type: 'widget', name: 'Website widget', status: 'verified', note: 'Embeddable JS widget with scoped public key — implemented and exercised in tests' },
  { type: 'rest_api', name: 'REST API', status: 'verified', note: 'Workspace API keys (SHA-256 hashed at rest) — implemented and exercised in tests' },
  { type: 'webhooks', name: 'Outbound webhooks', status: 'verified', note: 'HMAC-SHA256 signed POST deliveries with test ping — implemented and exercised in tests' },
  { type: 'email', name: 'Email', status: 'not_configured', note: 'Requires SMTP/transactional provider credentials' },
  { type: 'shopify', name: 'Shopify', status: 'not_implemented', note: 'No Shopify adapter ships in this release (planned Phase 05). Requires a Shopify partner app.' },
  { type: 'wordpress', name: 'WordPress', status: 'not_implemented', note: 'No WordPress plugin ships in this release (planned Phase 05). The widget snippet works on any WordPress site today.' },
  { type: 'woocommerce', name: 'WooCommerce', status: 'not_implemented', note: 'No WooCommerce adapter ships in this release (planned Phase 05)' },
  { type: 'slack', name: 'Slack', status: 'not_implemented', note: 'No Slack app ships in this release (planned Phase 05). A Slack incoming-webhook URL can receive events via Outbound webhooks today.' },
  { type: 'whatsapp', name: 'WhatsApp Business', status: 'not_implemented', note: 'No WhatsApp adapter ships in this release (planned Phase 05). Requires Meta credentials + opt-in compliance' },
];

export async function deliverWebhook(endpoint, payload) {
  const url = validateUrl(endpoint.url);
  await assertHostResolvesPublicly(url.hostname);
  const body = JSON.stringify(payload);
  const sig = createHmac('sha256', endpoint.signing_secret).update(body).digest('hex');
  const res = await fetch(url.toString(), {
    method: 'POST', redirect: 'error',
    headers: { 'Content-Type': 'application/json', 'X-ResolveAI-Signature': `sha256=${sig}`, 'X-ResolveAI-Event': payload.type || 'event' },
    body, signal: AbortSignal.timeout(10000),
  });
  return { status: res.status, ok: res.ok };
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    if (req.method === 'GET') {
      const ctx = await requireWorkspace(req, { permission: 'integrations:manage' });
      const db = serviceDb();
      const [{ data: keys }, { data: hooks }] = await Promise.all([
        db.from('api_keys').select('id, name, prefix, last_used_at, expires_at, created_at, revoked_at').eq('workspace_id', ctx.workspaceId).order('created_at', { ascending: false }),
        db.from('webhook_endpoints').select('id, url, events, active, created_at').eq('workspace_id', ctx.workspaceId).order('created_at', { ascending: false }),
      ]);
      return sendJson(res, 200, { catalog: CATALOG, api_keys: keys || [], webhook_endpoints: hooks || [] });
    }
    if (req.method === 'POST') {
      const ctx = await requireWorkspace(req, { permission: 'integrations:manage' });
      const body = await readBody(req);
      const db = serviceDb();
      if (body.action === 'create_api_key') {
        const name = reqString(body, 'name', { max: 120 });
        const rawKey = `rw_live_${randomBytes(24).toString('hex')}`;
        const { data, error } = await db.from('api_keys').insert({
          workspace_id: ctx.workspaceId, name, key_hash: createHash('sha256').update(rawKey).digest('hex'),
          prefix: rawKey.slice(0, 12), created_by: ctx.user.id,
          expires_at: body.expires_at || null,
        }).select('id, name, prefix, created_at').single();
        if (error) throw error;
        await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'api_key.created', targetType: 'api_key', targetId: data.id });
        return sendJson(res, 201, { ...data, api_key: rawKey, note: 'Store this key now — only its hash is kept.' });
      }
      if (body.action === 'revoke_api_key') {
        if (!isUuid(body.id)) throw badRequest('id required');
        const { error } = await db.from('api_keys').update({ revoked_at: new Date().toISOString() })
          .eq('id', body.id).eq('workspace_id', ctx.workspaceId);
        if (error) throw error;
        return sendJson(res, 200, { revoked: true });
      }
      if (body.action === 'create_webhook') {
        const url = validateUrl(reqString(body, 'url', { max: 2000 }));
        await assertHostResolvesPublicly(url.hostname);
        const secret = randomBytes(24).toString('hex');
        const events = Array.isArray(body.events) && body.events.length ? body.events.map(String).slice(0, 20) : ['conversation.escalated', 'ticket.created'];
        const { data, error } = await db.from('webhook_endpoints').insert({
          workspace_id: ctx.workspaceId, url: url.toString(), signing_secret: secret, events, active: true,
        }).select('id, url, events, active, created_at').single();
        if (error) throw error;
        await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'webhook.created', targetType: 'webhook_endpoint', targetId: data.id });
        return sendJson(res, 201, { ...data, signing_secret: secret, note: 'Verify deliveries with HMAC-SHA256 over the raw body.' });
      }
      if (body.action === 'test_webhook') {
        if (!isUuid(body.id)) throw badRequest('id required');
        const { data: ep } = await db.from('webhook_endpoints').select('*').eq('id', body.id).eq('workspace_id', ctx.workspaceId).single();
        if (!ep) throw notFound('Webhook endpoint not found');
        const result = await deliverWebhook(ep, { type: 'ping', workspace_id: ctx.workspaceId, sent_at: new Date().toISOString() });
        return sendJson(res, 200, { delivered: result.ok, http_status: result.status });
      }
      if (body.action === 'delete_webhook') {
        if (!isUuid(body.id)) throw badRequest('id required');
        const { error } = await db.from('webhook_endpoints').delete().eq('id', body.id).eq('workspace_id', ctx.workspaceId);
        if (error) throw error;
        return sendJson(res, 200, { deleted: true });
      }
      throw badRequest('Unknown action');
    }
    return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Method not allowed' } });
  } catch (e) { sendError(res, e); }
}
