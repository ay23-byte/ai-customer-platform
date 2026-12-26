import { handleCors, sendJson, sendError, readBody, pagination, queryOf } from './_lib/http.js';
import { requireWorkspace } from './_lib/auth.js';
import { optEnum, optInt, optString, optUuid, reqUuid, sanitizeSearch } from './_lib/validate.js';
import { logAudit } from './_lib/audit.js';
import { serviceDb } from './_lib/db.js';
import { publishEvent } from './_lib/integrations/rest.js';
import { conversationSnapshot } from './_lib/integrations/events.js';

const STATUSES = ['open', 'ai_resolved', 'escalated', 'in_progress', 'resolved', 'closed'];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    const q = queryOf(req);
    if (req.method === 'GET') {
      const ctx = await requireWorkspace(req, { permission: 'conversations:read' });
      const { range } = pagination(q);
      const SORTS = { recent: ['updated_at', false], newest: ['created_at', false], oldest: ['created_at', true] };
      const [sortCol, sortAsc] = SORTS[q.sort] || SORTS.recent;
      let query = ctx.db.from('conversations').select('*, assignee:profiles!conversations_assigned_to_fkey(display_name, email)', { count: 'exact' })
        .eq('workspace_id', ctx.workspaceId).order(sortCol, { ascending: sortAsc }).order('id', { ascending: sortAsc }).range(range[0], range[1]);
      if (q.status) query = query.eq('status', q.status);
      if (q.priority) query = query.eq('priority', q.priority);
      if (q.channel) query = query.eq('channel', q.channel);
      if (q.assigned_to) query = query.eq('assigned_to', q.assigned_to);
      const searchTerm = sanitizeSearch(q.q, 80);
      if (searchTerm) query = query.or(`subject.ilike.%${searchTerm}%,customer_name.ilike.%${searchTerm}%`);
      const { data, error, count } = await query;
      if (error) throw error;
      return sendJson(res, 200, { items: data || [], total: count || 0 });
    }

    if (req.method === 'POST') {
      const ctx = await requireWorkspace(req, { permission: 'conversations:reply' });
      const body = await readBody(req);
      const { data, error } = await ctx.db.from('conversations').insert({
        workspace_id: ctx.workspaceId,
        customer_name: optString(body, 'customer_name', { max: 200, fallback: 'Website Visitor' }),
        customer_email: optString(body, 'customer_email', { max: 254, fallback: null }),
        channel: optString(body, 'channel', { max: 80, fallback: 'Manual' }),
        subject: optString(body, 'subject', { max: 300, fallback: 'New enquiry' }),
        status: optEnum(body, 'status', STATUSES, { fallback: 'open' }),
        priority: optEnum(body, 'priority', PRIORITIES, { fallback: 'normal' }),
        assigned_to: optUuid(body, 'assigned_to'),
      }).select().single();
      if (error) throw error;
      await publishEvent(serviceDb(), { workspaceId: ctx.workspaceId, type: 'conversation.created', resourceType: 'conversation', resourceId: data.id, payload: conversationSnapshot(data), idempotencyKey: `conversation.created:${data.id}` });
      return sendJson(res, 201, data);
    }

    if (req.method === 'PUT') {
      // Permission depends on what is being changed.
      const probe = await readBody(req).catch(() => ({}));
      const perm = probe.assigned_to !== undefined ? 'conversations:assign' : 'conversations:reply';
      const ctx = await requireWorkspace(req, { permission: perm });
      const id = reqUuid(probe, 'id');
      const payload = { updated_at: new Date().toISOString() };
      const status = optEnum(probe, 'status', STATUSES); if (status !== undefined) payload.status = status;
      const priority = optEnum(probe, 'priority', PRIORITIES); if (priority !== undefined) payload.priority = priority;
      const subject = optString(probe, 'subject', { max: 300 }); if (subject !== undefined) payload.subject = subject;
      const satisfaction = optInt(probe, 'satisfaction', { min: 1, max: 5 }); if (satisfaction !== undefined) payload.satisfaction = satisfaction;
      if (probe.assigned_to !== undefined) {
        const assignedTo = optUuid(probe, 'assigned_to');
        if (assignedTo) {
          const { data: member } = await ctx.db.from('workspace_members').select('user_id')
            .eq('workspace_id', ctx.workspaceId).eq('user_id', assignedTo).maybeSingle();
          if (!member) return sendJson(res, 400, { error: { code: 'bad_request', message: 'assigned_to must be a workspace member' } });
        }
        payload.assigned_to = assignedTo;
      }
      if (Object.keys(payload).length <= 1) return sendJson(res, 400, { error: { code: 'bad_request', message: 'Nothing to update' } });
      const { data: beforeRow } = await ctx.db.from('conversations').select('status').eq('id', id).eq('workspace_id', ctx.workspaceId).maybeSingle();
      const { data, error } = await ctx.db.from('conversations').update(payload)
        .eq('id', id).eq('workspace_id', ctx.workspaceId).select().single();
      if (error) throw error;
      await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'conversation.updated', targetType: 'conversation', targetId: id, metadata: { status: payload.status, priority: payload.priority } });
      {
        const beforeStatus = beforeRow?.status;
        const type = payload.status === 'resolved' && beforeStatus !== 'resolved' ? 'conversation.resolved'
          : payload.status === 'escalated' && beforeStatus !== 'escalated' ? 'conversation.escalated' : 'conversation.updated';
        await publishEvent(serviceDb(), { workspaceId: ctx.workspaceId, type, resourceType: 'conversation', resourceId: id, payload: conversationSnapshot(data), idempotencyKey: `${type}:${id}:${payload.updated_at}` });
      }
      return sendJson(res, 200, data);
    }

    if (req.method === 'DELETE') {
      const ctx = await requireWorkspace(req, { permission: 'conversations:delete' });
      const body = await readBody(req);
      const id = reqUuid(body, 'id');
      const { error } = await ctx.db.from('conversations').delete().eq('id', id).eq('workspace_id', ctx.workspaceId);
      if (error) throw error;
      await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'conversation.deleted', targetType: 'conversation', targetId: id });
      return sendJson(res, 200, { deleted: true });
    }

    return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Method not allowed' } });
  } catch (e) { sendError(res, e); }
}
