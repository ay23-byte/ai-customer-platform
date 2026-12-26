import { handleCors, sendJson, sendError, readBody, queryOf, notFound, badRequest } from '../_lib/http.js';
import { serviceDb } from '../_lib/db.js';
import { reqString, reqUuid } from '../_lib/validate.js';
import { authenticateApiKey, requireScope, claimRestCreate, completeRestCreate, idempotencyKeyOf } from '../_lib/integrations/rest.js';
import { messageSnapshot } from '../_lib/integrations/events.js';

// GET  /api/v1/messages?conversation_id=... (scope: conversations:read)
// POST /api/v1/messages { conversation_id, content } (scope: messages:write)
// API keys can only append AGENT messages — customer/ai spoofing is rejected.

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    const auth = await authenticateApiKey(req, res);
    const db = serviceDb();
    const ws = auth.workspaceId;

    if (req.method === 'GET') {
      requireScope(auth, 'conversations:read');
      const q = queryOf(req);
      if (!q.conversation_id) throw badRequest('conversation_id query parameter required');
      const { data: conv } = await db.from('conversations').select('id')
        .eq('id', q.conversation_id).eq('workspace_id', ws).maybeSingle();
      if (!conv) throw notFound('Conversation not found');
      const { data, error } = await db.from('messages').select('*')
        .eq('conversation_id', conv.id).eq('workspace_id', ws)
        .order('created_at', { ascending: true }).limit(500);
      if (error) throw error;
      return sendJson(res, 200, { data: data || [] });
    }

    if (req.method === 'POST') {
      requireScope(auth, 'messages:write');
      const body = await readBody(req);
      if (body.sender && body.sender !== 'agent') {
        throw badRequest('REST API only accepts sender=agent (no transcript spoofing)');
      }
      const conversationId = reqUuid(body, 'conversation_id');
      const content = reqString(body, 'content', { max: 10000 });
      const { data: conv } = await db.from('conversations').select('id, status')
        .eq('id', conversationId).eq('workspace_id', ws).maybeSingle();
      if (!conv) throw notFound('Conversation not found');

      const claim = await claimRestCreate(db, ws, idempotencyKeyOf(req), 'message.created', 'message');
      if (claim.replayEvent?.resource_id) {
        const { data } = await db.from('messages').select('*')
          .eq('id', claim.replayEvent.resource_id).eq('workspace_id', ws).maybeSingle();
        if (data) { res.setHeader('Idempotent-Replay', 'true'); return sendJson(res, 200, { data }); }
      }
      const metadata = body.external_message_id ? { external_message_id: String(body.external_message_id).slice(0, 200), channel: 'api' } : { channel: 'api' };
      const { data, error } = await db.from('messages').insert({
        workspace_id: ws, conversation_id: conversationId, sender: 'agent', content, metadata,
      }).select().single();
      if (error) throw error;
      await db.from('conversations').update({
        updated_at: new Date().toISOString(),
        status: conv.status === 'escalated' ? 'in_progress' : conv.status,
      }).eq('id', conversationId).eq('workspace_id', ws);
      await completeRestCreate(db, claim, {
        workspaceId: ws, type: 'message.created', resourceType: 'message',
        resourceId: data.id, payload: messageSnapshot(data),
      });
      return sendJson(res, 201, { data });
    }

    return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Method not allowed' } });
  } catch (e) { sendError(res, e); }
}
