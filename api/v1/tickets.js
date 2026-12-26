import { handleCors, sendJson, sendError, readBody, pagination, queryOf, notFound } from '../_lib/http.js';
import { serviceDb } from '../_lib/db.js';
import { optEnum, optString, optUuid, sanitizeSearch } from '../_lib/validate.js';
import { authenticateApiKey, requireScope, sendList, resourceIdFromPath, publishEvent, claimRestCreate, completeRestCreate, idempotencyKeyOf } from '../_lib/integrations/rest.js';
import { ticketSnapshot } from '../_lib/integrations/events.js';
import { logAudit } from '../_lib/audit.js';

// GET   /api/v1/tickets       (scope: tickets:read)
// GET   /api/v1/tickets/{id}  (scope: tickets:read)
// POST  /api/v1/tickets       (scope: tickets:write, Idempotency-Key optional)
// PATCH /api/v1/tickets/{id}  (scope: tickets:write)

const STATUSES = ['open', 'pending', 'in_progress', 'resolved', 'closed'];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    const auth = await authenticateApiKey(req, res);
    const db = serviceDb();
    const ws = auth.workspaceId;

    if (req.method === 'GET') {
      requireScope(auth, 'tickets:read');
      const id = resourceIdFromPath(req, 'tickets');
      if (id) {
        const { data, error } = await db.from('tickets').select('*')
          .eq('id', id).eq('workspace_id', ws).maybeSingle();
        if (error) throw error;
        if (!data) throw notFound('Ticket not found');
        return sendJson(res, 200, { data });
      }
      const q = queryOf(req);
      const { limit, offset, range } = pagination(q, { maxLimit: 200 });
      let query = db.from('tickets').select('*', { count: 'exact' })
        .eq('workspace_id', ws).order('created_at', { ascending: false }).range(range[0], range[1]);
      if (q.status) query = query.eq('status', q.status);
      if (q.priority) query = query.eq('priority', q.priority);
      if (q.assigned_to) query = query.eq('assigned_to', q.assigned_to);
      if (q.conversation_id) query = query.eq('conversation_id', q.conversation_id);
      const term = sanitizeSearch(q.q, 80);
      if (term) query = query.or(`title.ilike.%${term}%,description.ilike.%${term}%`);
      const { data, error, count } = await query;
      if (error) throw error;
      return sendList(res, data || [], count || 0, { limit, offset });
    }

    if (req.method === 'POST') {
      requireScope(auth, 'tickets:write');
      const body = await readBody(req);
      const claim = await claimRestCreate(db, ws, idempotencyKeyOf(req), 'ticket.created', 'ticket');
      if (claim.replayEvent?.resource_id) {
        const { data } = await db.from('tickets').select('*')
          .eq('id', claim.replayEvent.resource_id).eq('workspace_id', ws).maybeSingle();
        if (data) { res.setHeader('Idempotent-Replay', 'true'); return sendJson(res, 200, { data }); }
      }
      const { data, error } = await db.from('tickets').insert({
        workspace_id: ws,
        conversation_id: optUuid(body, 'conversation_id'),
        title: optString(body, 'title', { max: 300, fallback: 'Untitled ticket' }),
        description: optString(body, 'description', { max: 5000, fallback: '' }),
        status: optEnum(body, 'status', STATUSES, { fallback: 'open' }),
        priority: optEnum(body, 'priority', PRIORITIES, { fallback: 'normal' }),
        assigned_to: optUuid(body, 'assigned_to'),
      }).select().single();
      if (error) throw error;
      await completeRestCreate(db, claim, {
        workspaceId: ws, type: 'ticket.created', resourceType: 'ticket',
        resourceId: data.id, payload: ticketSnapshot(data),
      });
      await logAudit(req, { workspaceId: ws, actorId: null, action: 'ticket.created', targetType: 'ticket', targetId: data.id, metadata: { via: 'rest_api', api_key_id: auth.keyId } });
      return sendJson(res, 201, { data });
    }

    if (req.method === 'PATCH') {
      requireScope(auth, 'tickets:write');
      const id = resourceIdFromPath(req, 'tickets');
      if (!id) throw notFound('Ticket not found');
      const body = await readBody(req);
      const { data: before } = await db.from('tickets').select('id, status, assigned_to')
        .eq('id', id).eq('workspace_id', ws).maybeSingle();
      if (!before) throw notFound('Ticket not found');
      const payload = { updated_at: new Date().toISOString() };
      const status = optEnum(body, 'status', STATUSES); if (status !== undefined) payload.status = status;
      const priority = optEnum(body, 'priority', PRIORITIES); if (priority !== undefined) payload.priority = priority;
      const title = optString(body, 'title', { max: 300 }); if (title !== undefined) payload.title = title;
      if (body.assigned_to !== undefined) payload.assigned_to = optUuid(body, 'assigned_to');
      if (payload.status === 'resolved' || payload.status === 'closed') payload.resolved_at = new Date().toISOString();
      const { data, error } = await db.from('tickets').update(payload)
        .eq('id', id).eq('workspace_id', ws).select().single();
      if (error) throw error;
      const base = { workspaceId: ws, resourceType: 'ticket', resourceId: id, payload: ticketSnapshot(data) };
      if (payload.assigned_to !== undefined && payload.assigned_to !== before.assigned_to) {
        await publishEvent(db, { ...base, type: 'ticket.assigned', idempotencyKey: `ticket.assigned:${id}:${payload.updated_at}` });
      }
      const type = (payload.status === 'resolved' || payload.status === 'closed') && before.status !== payload.status ? 'ticket.resolved' : 'ticket.updated';
      await publishEvent(db, { ...base, type, idempotencyKey: `${type}:${id}:${payload.updated_at}` });
      return sendJson(res, 200, { data });
    }

    return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Method not allowed' } });
  } catch (e) { sendError(res, e); }
}
