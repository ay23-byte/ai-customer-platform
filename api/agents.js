import { handleCors, sendJson, sendError, readBody, pagination, queryOf } from './_lib/http.js';
import { requireWorkspace } from './_lib/auth.js';
import { AI_PROVIDERS } from './_lib/env.js';
import { reqString, optString, optEnum, optInt } from './_lib/validate.js';
import { entitlementViolations } from './_lib/billing.js';
import { logAudit } from './_lib/audit.js';
import { serviceDb } from './_lib/db.js';
import { publishEvent } from './_lib/integrations/rest.js';
import { agentSnapshot } from './_lib/integrations/events.js';

const STATUSES = ['online', 'away', 'offline'];

function fieldsFrom(body, { partial = false } = {}) {
  const out = {};
  const set = (k, v) => { if (v !== undefined) out[k] = v; };
  if (!partial) out.name = reqString(body, 'name', { max: 120 });
  else set('name', optString(body, 'name', { max: 120 }));
  set('status', optEnum(body, 'status', STATUSES, { fallback: partial ? undefined : 'online' }));
  // legacy column name for job title kept for compatibility
  set('role', optString(body, 'role', { max: 120 }));
  set('job_title', optString(body, 'job_title', { max: 120 }));
  set('tone', optString(body, 'tone', { max: 60 }));
  set('welcome_message', optString(body, 'welcome_message', { max: 2000 }));
  set('fallback_message', optString(body, 'fallback_message', { max: 2000 }));
  set('system_instructions', optString(body, 'system_instructions', { max: 8000 }));
  set('escalation_threshold', optInt(body, 'escalation_threshold', { min: 0, max: 100 }));
  set('ai_provider', optEnum(body, 'ai_provider', AI_PROVIDERS));
  set('ai_model', optString(body, 'ai_model', { max: 120 }));
  set('language', optString(body, 'language', { max: 40 }));
  return out;
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    const q = queryOf(req);
    if (req.method === 'GET') {
      const ctx = await requireWorkspace(req, { permission: 'agents:read' });
      const { range } = pagination(q);
      const { data, error, count } = await ctx.db.from('agents').select('*', { count: 'exact' })
        .eq('workspace_id', ctx.workspaceId).order('created_at', { ascending: true }).range(range[0], range[1]);
      if (error) throw error;
      return sendJson(res, 200, { items: data || [], total: count || 0 });
    }
    if (req.method === 'POST') {
      const ctx = await requireWorkspace(req, { permission: 'agents:manage' });
      const body = await readBody(req);
      const payload = { workspace_id: ctx.workspaceId, ...fieldsFrom(body) };
      const [{ count: agentCount }, { data: sub }] = await Promise.all([
        ctx.db.from('agents').select('id', { count: 'exact', head: true }).eq('workspace_id', ctx.workspaceId),
        ctx.db.from('subscriptions').select('*').eq('workspace_id', ctx.workspaceId).maybeSingle(),
      ]);
      const violations = entitlementViolations({ subscription: sub || undefined, agentCount: agentCount || 0 });
      const agentViolation = violations.find((v) => v.startsWith('Agent limit'));
      if (agentViolation) return sendJson(res, 402, { error: { code: 'plan_limit_exceeded', message: agentViolation } });
      const { data, error } = await ctx.db.from('agents').insert(payload).select().single();
      if (error) throw error;
      await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'agent.created', targetType: 'agent', targetId: data.id });
      await publishEvent(serviceDb(), { workspaceId: ctx.workspaceId, type: 'agent.created', resourceType: 'agent', resourceId: data.id, payload: agentSnapshot(data), idempotencyKey: `agent.created:${data.id}` });
      return sendJson(res, 201, data);
    }
    if (req.method === 'PUT') {
      const ctx = await requireWorkspace(req, { permission: 'agents:manage' });
      const body = await readBody(req);
      const id = body.id; if (!id) return sendJson(res, 400, { error: { code: 'bad_request', message: 'id required' } });
      const payload = fieldsFrom(body, { partial: true });
      if (!Object.keys(payload).length) return sendJson(res, 400, { error: { code: 'bad_request', message: 'Nothing to update' } });
      payload.updated_at = new Date().toISOString();
      const { data, error } = await ctx.db.from('agents').update(payload)
        .eq('id', id).eq('workspace_id', ctx.workspaceId).select().single();
      if (error) throw error;
      await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'agent.updated', targetType: 'agent', targetId: id });
      await publishEvent(serviceDb(), { workspaceId: ctx.workspaceId, type: 'agent.updated', resourceType: 'agent', resourceId: data.id, payload: agentSnapshot(data), idempotencyKey: `agent.updated:${data.id}:${payload.updated_at}` });
      return sendJson(res, 200, data);
    }
    if (req.method === 'DELETE') {
      const ctx = await requireWorkspace(req, { permission: 'agents:manage' });
      const body = await readBody(req);
      if (!body.id) return sendJson(res, 400, { error: { code: 'bad_request', message: 'id required' } });
      const { error } = await ctx.db.from('agents').delete().eq('id', body.id).eq('workspace_id', ctx.workspaceId);
      if (error) throw error;
      await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'agent.deleted', targetType: 'agent', targetId: body.id });
      return sendJson(res, 200, { deleted: true });
    }
    return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Method not allowed' } });
  } catch (e) { sendError(res, e); }
}
