import { handleCors, sendJson, sendError, readBody, pagination, queryOf, notFound } from './_lib/http.js';
import { requireWorkspace } from './_lib/auth.js';
import { reqString, optEnum, optString, optUuid, reqUuid, sanitizeSearch } from './_lib/validate.js';
import { logAudit } from './_lib/audit.js';
import { serviceDb } from './_lib/db.js';
import { publishEvent } from './_lib/integrations/rest.js';
import { ticketSnapshot } from './_lib/integrations/events.js';

const STATUSES = ['open', 'pending', 'in_progress', 'resolved', 'closed'];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    const q = queryOf(req);
    if (req.method === 'GET') {
      const ctx = await requireWorkspace(req, { permission: 'tickets:read' });
      const { range } = pagination(q);
      let query = ctx.db.from('tickets').select('*', { count: 'exact' })
        .eq('workspace_id', ctx.workspaceId).order('created_at', { ascending: false }).range(range[0], range[1]);
      if (q.status) query = query.eq('status', q.status);
      if (q.priority) query = query.eq('priority', q.priority);
      if (q.assigned_to) query = query.eq('assigned_to', q.assigned_to);
      if (q.conversation_id) query = query.eq('conversation_id', q.conversation_id);
      const term = sanitizeSearch(q.q, 80);
      if (term) query = query.or(`title.ilike.%${term}%,description.ilike.%${term}%`);
      if (q.sort === 'oldest') query = query.order('created_at', { ascending: true });
      const { data, error, count } = await query;
      if (error) throw error;
      return sendJson(res, 200, { items: data || [], total: count || 0 });
    }
    if (req.method === 'POST') {
      const ctx = await requireWorkspace(req, { permission: 'tickets:manage' });
      const body = await readBody(req);
      const { data, error } = await ctx.db.from('tickets').insert({
        workspace_id: ctx.workspaceId,
        conversation_id: optUuid(body, 'conversation_id'),
        title: reqString(body, 'title', { max: 300 }),
        description: optString(body, 'description', { max: 5000, fallback: '' }),
        status: optEnum(body, 'status', STATUSES, { fallback: 'open' }),
        priority: optEnum(body, 'priority', PRIORITIES, { fallback: 'normal' }),
        assigned_to: optUuid(body, 'assigned_to'),
      }).select().single();
      if (error) throw error;
      await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'ticket.created', targetType: 'ticket', targetId: data.id });
      await publishEvent(serviceDb(), { workspaceId: ctx.workspaceId, type: 'ticket.created', resourceType: 'ticket', resourceId: data.id, payload: ticketSnapshot(data), idempotencyKey: `ticket.created:${data.id}` });
      return sendJson(res, 201, data);
    }
    if (req.method === 'PUT') {
      const ctx = await requireWorkspace(req, { permission: 'tickets:manage' });
      const body = await readBody(req);
      const id = reqUuid(body, 'id');
      const { data: ticket } = await ctx.db.from('tickets').select('*')
        .eq('id', id).eq('workspace_id', ctx.workspaceId).maybeSingle();
      if (!ticket) throw notFound('Ticket not found in this workspace');
      const payload = { updated_at: new Date().toISOString() };
      const status = optEnum(body, 'status', STATUSES); if (status !== undefined) payload.status = status;
      const priority = optEnum(body, 'priority', PRIORITIES); if (priority !== undefined) payload.priority = priority;
      const title = optString(body, 'title', { max: 300 }); if (title !== undefined) payload.title = title;
      if (body.assigned_to !== undefined) {
        const assignedTo = optUuid(body, 'assigned_to');
        if (assignedTo) {
          const { data: member } = await ctx.db.from('workspace_members').select('user_id')
            .eq('workspace_id', ctx.workspaceId).eq('user_id', assignedTo).maybeSingle();
          if (!member) return sendJson(res, 400, { error: { code: 'bad_request', message: 'assigned_to must be a workspace member' } });
        }
        payload.assigned_to = assignedTo;
      }
      if (body.internal_note !== undefined) {
        const note = reqString(body, 'internal_note', { max: 5000 });
        payload.internal_notes = [...(Array.isArray(ticket.internal_notes) ? ticket.internal_notes : []),
          { note, author_id: ctx.user.id, at: new Date().toISOString() }];
      }
      if (payload.status === 'resolved' || payload.status === 'closed') payload.resolved_at = new Date().toISOString();
      const { data, error } = await ctx.db.from('tickets').update(payload)
        .eq('id', id).eq('workspace_id', ctx.workspaceId).select().single();
      if (error) throw error;
      if (payload.conversation_id === undefined && ticket.conversation_id && (payload.status === 'resolved' || payload.status === 'closed')) {
        await ctx.db.from('conversations').update({ status: 'resolved', updated_at: new Date().toISOString() })
          .eq('id', ticket.conversation_id).eq('workspace_id', ctx.workspaceId);
      }
      await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'ticket.updated', targetType: 'ticket', targetId: id, metadata: { status: payload.status, note_added: body.internal_note !== undefined } });
      {
        const snap = ticketSnapshot(data);
        if (payload.assigned_to !== undefined && payload.assigned_to !== ticket.assigned_to) {
          await publishEvent(serviceDb(), { workspaceId: ctx.workspaceId, type: 'ticket.assigned', resourceType: 'ticket', resourceId: id, payload: snap, idempotencyKey: `ticket.assigned:${id}:${payload.updated_at}` });
        }
        const resolvedNow = (payload.status === 'resolved' || payload.status === 'closed') && ticket.status !== payload.status;
        await publishEvent(serviceDb(), { workspaceId: ctx.workspaceId, type: resolvedNow ? 'ticket.resolved' : 'ticket.updated', resourceType: 'ticket', resourceId: id, payload: snap, idempotencyKey: `${resolvedNow ? 'ticket.resolved' : 'ticket.updated'}:${id}:${payload.updated_at}` });
      }
      return sendJson(res, 200, data);
    }
    if (req.method === 'DELETE') {
      const ctx = await requireWorkspace(req, { permission: 'workspace:delete' });
      const body = await readBody(req);
      const id = reqUuid(body, 'id');
      const { error } = await ctx.db.from('tickets').delete().eq('id', id).eq('workspace_id', ctx.workspaceId);
      if (error) throw error;
      return sendJson(res, 200, { deleted: true });
    }
    return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Method not allowed' } });
  } catch (e) { sendError(res, e); }
}
