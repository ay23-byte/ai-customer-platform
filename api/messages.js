import { handleCors, sendJson, sendError, readBody, queryOf, notFound } from './_lib/http.js';
import { requireWorkspace } from './_lib/auth.js';
import { reqString, reqUuid } from './_lib/validate.js';
import { serviceDb } from './_lib/db.js';
import { logAudit } from './_lib/audit.js';
import { publishEvent } from './_lib/integrations/rest.js';
import { messageSnapshot } from './_lib/integrations/events.js';

/** Authenticated staff messaging. Staff may only post as `agent` — posting
 * as `ai`/`customer` via this endpoint is rejected (no transcript spoofing). */
export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    const q = queryOf(req);
    if (req.method === 'GET') {
      const ctx = await requireWorkspace(req, { permission: 'conversations:read' });
      if (!q.conversation_id) return sendJson(res, 400, { error: { code: 'bad_request', message: 'conversation_id required' } });
      const { data: conv } = await ctx.db.from('conversations').select('id')
        .eq('id', q.conversation_id).eq('workspace_id', ctx.workspaceId).maybeSingle();
      if (!conv) throw notFound('Conversation not found in this workspace');
      const { data, error } = await ctx.db.from('messages').select('*')
        .eq('conversation_id', conv.id).eq('workspace_id', ctx.workspaceId)
        .order('created_at', { ascending: true }).limit(500);
      if (error) throw error;
      return sendJson(res, 200, data || []);
    }
    if (req.method === 'POST') {
      const ctx = await requireWorkspace(req, { permission: 'conversations:reply' });
      const body = await readBody(req);
      const conversationId = reqUuid(body, 'conversation_id');
      const content = reqString(body, 'content', { max: 10000 });
      if (body.sender && body.sender !== 'agent') {
        return sendJson(res, 400, { error: { code: 'bad_request', message: 'Staff endpoint only accepts sender=agent' } });
      }
      const { data: conv } = await ctx.db.from('conversations').select('id, status')
        .eq('id', conversationId).eq('workspace_id', ctx.workspaceId).maybeSingle();
      if (!conv) throw notFound('Conversation not found in this workspace');
      // Insert via service client (message inserts are server-only under RLS)
      // after membership + conversation ownership checks above.
      const { data, error } = await serviceDb().from('messages').insert({
        workspace_id: ctx.workspaceId, conversation_id: conversationId, sender: 'agent', content,
      }).select().single();
      if (error) throw error;
      await serviceDb().from('conversations').update({ updated_at: new Date().toISOString(), status: conv.status === 'escalated' ? 'in_progress' : conv.status })
        .eq('id', conversationId).eq('workspace_id', ctx.workspaceId);
      await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'message.agent_sent', targetType: 'conversation', targetId: conversationId });
      await publishEvent(serviceDb(), { workspaceId: ctx.workspaceId, type: 'message.created', resourceType: 'message', resourceId: data.id, payload: messageSnapshot(data), idempotencyKey: `message.created:${data.id}` });
      return sendJson(res, 201, data);
    }
    return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Method not allowed' } });
  } catch (e) { sendError(res, e); }
}
