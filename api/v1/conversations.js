import { handleCors, sendJson, sendError, readBody, pagination, queryOf, notFound } from '../_lib/http.js';
import { serviceDb } from '../_lib/db.js';
import { optEnum, optString, optUuid, sanitizeSearch } from '../_lib/validate.js';
import { authenticateApiKey, requireScope, sendList, resourceIdFromPath, publishEvent, claimRestCreate, completeRestCreate, idempotencyKeyOf } from '../_lib/integrations/rest.js';
import { conversationSnapshot } from '../_lib/integrations/events.js';

// GET  /api/v1/conversations       (scope: conversations:read)
// GET  /api/v1/conversations/{id}  (scope: conversations:read)
// POST /api/v1/conversations       (scope: conversations:write, Idempotency-Key optional)
// PATCH /api/v1/conversations/{id} (scope: conversations:write)

const STATUSES = ['open', 'ai_resolved', 'escalated', 'in_progress', 'resolved', 'closed'];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    const auth = await authenticateApiKey(req, res);
    const db = serviceDb();
    const ws = auth.workspaceId;

    if (req.method === 'GET') {
      requireScope(auth, 'conversations:read');
      const id = resourceIdFromPath(req, 'conversations');
      if (id) {
        const { data, error } = await db.from('conversations').select('*')
          .eq('id', id).eq('workspace_id', ws).maybeSingle();
        if (error) throw error;
        if (!data) throw notFound('Conversation not found');
        return sendJson(res, 200, { data });
      }
      const q = queryOf(req);
      const { limit, offset, range } = pagination(q, { maxLimit: 200 });
      let query = db.from('conversations').select('*', { count: 'exact' })
        .eq('workspace_id', ws).order('updated_at', { ascending: false }).range(range[0], range[1]);
      if (q.status) query = query.eq('status', q.status);
      if (q.priority) query = query.eq('priority', q.priority);
      if (q.channel) query = query.eq('channel', q.channel);
      if (q.assigned_to) query = query.eq('assigned_to', q.assigned_to);
      const term = sanitizeSearch(q.q, 80);
      if (term) query = query.or(`subject.ilike.%${term}%,customer_name.ilike.%${term}%`);
      const { data, error, count } = await query;
      if (error) throw error;
      return sendList(res, data || [], count || 0, { limit, offset });
    }

    if (req.method === 'POST') {
      requireScope(auth, 'conversations:write');
      const body = await readBody(req);
      const claim = await claimRestCreate(db, ws, idempotencyKeyOf(req), 'conversation.created', 'conversation');
      if (claim.replayEvent?.resource_id) {
        const { data } = await db.from('conversations').select('*')
          .eq('id', claim.replayEvent.resource_id).eq('workspace_id', ws).maybeSingle();
        if (data) { res.setHeader('Idempotent-Replay', 'true'); return sendJson(res, 200, { data }); }
      }
      const { data, error } = await db.from('conversations').insert({
        workspace_id: ws,
        customer_name: optString(body, 'customer_name', { max: 200, fallback: 'API client' }),
        customer_email: optString(body, 'customer_email', { max: 254, fallback: null }),
        channel: optString(body, 'channel', { max: 80, fallback: 'api' }),
        subject: optString(body, 'subject', { max: 300, fallback: 'New enquiry' }),
        status: optEnum(body, 'status', STATUSES, { fallback: 'open' }),
        priority: optEnum(body, 'priority', PRIORITIES, { fallback: 'normal' }),
        assigned_to: optUuid(body, 'assigned_to'),
      }).select().single();
      if (error) throw error;
      await completeRestCreate(db, claim, {
        workspaceId: ws, type: 'conversation.created', resourceType: 'conversation',
        resourceId: data.id, payload: conversationSnapshot(data),
      });
      return sendJson(res, 201, { data });
    }

    if (req.method === 'PATCH') {
      requireScope(auth, 'conversations:write');
      const id = resourceIdFromPath(req, 'conversations');
      if (!id) throw notFound('Conversation not found');
      const body = await readBody(req);
      const { data: before } = await db.from('conversations').select('id, status')
        .eq('id', id).eq('workspace_id', ws).maybeSingle();
      if (!before) throw notFound('Conversation not found');
      const payload = { updated_at: new Date().toISOString() };
      const status = optEnum(body, 'status', STATUSES); if (status !== undefined) payload.status = status;
      const priority = optEnum(body, 'priority', PRIORITIES); if (priority !== undefined) payload.priority = priority;
      const subject = optString(body, 'subject', { max: 300 }); if (subject !== undefined) payload.subject = subject;
      if (body.assigned_to !== undefined) payload.assigned_to = optUuid(body, 'assigned_to');
      const { data, error } = await db.from('conversations').update(payload)
        .eq('id', id).eq('workspace_id', ws).select().single();
      if (error) throw error;
      const type = payload.status === 'resolved' && before.status !== 'resolved' ? 'conversation.resolved'
        : payload.status === 'escalated' && before.status !== 'escalated' ? 'conversation.escalated'
        : 'conversation.updated';
      await publishEvent(db, {
        workspaceId: ws, type, resourceType: 'conversation', resourceId: id,
        payload: conversationSnapshot(data), idempotencyKey: `${type}:${id}:${payload.updated_at}`,
      });
      return sendJson(res, 200, { data });
    }

    return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Method not allowed' } });
  } catch (e) { sendError(res, e); }
}
