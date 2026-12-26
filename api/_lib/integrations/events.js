import { logAiEvent } from '../ai/observability.js';

// Reliable internal event system (TASK 05.4): business mutations append a
// redacted, bounded snapshot to `event_outbox` in the same request flow.
// The webhook dispatcher (delivery.js) fans outbox rows to subscribed
// endpoints; the outbox row is the durable record, so a crash between the
// business write and delivery cannot lose the event once the row exists.
//
// Payload policy (privacy): ids, enums and bounded titles only. Message
// bodies, customer emails/names and secrets are NEVER put in payloads.
// Keys matching secret-ish patterns are stripped recursively regardless.

export const EVENT_TYPES = [
  'conversation.created', 'conversation.updated', 'conversation.resolved', 'conversation.escalated',
  'message.created',
  'ticket.created', 'ticket.updated', 'ticket.assigned', 'ticket.resolved',
  'knowledge.created', 'knowledge.indexed', 'knowledge.failed',
  'agent.created', 'agent.updated',
  'integration.connected', 'integration.disconnected',
];

const SECRET_KEY_RE = /secret|token|password|api[_-]?key|signing|authorization|credential/i;
const MAX_STRING = 300;
const MAX_PAYLOAD_CHARS = 8000;

export function sanitizeEventPayload(payload = {}) {
  const walk = (v, depth) => {
    if (depth > 4) return '[truncated]';
    if (typeof v === 'string') return v.length > MAX_STRING ? `${v.slice(0, MAX_STRING)}…` : v;
    if (typeof v === 'number' || typeof v === 'boolean' || v === null) return v;
    if (Array.isArray(v)) return v.slice(0, 20).map((x) => walk(x, depth + 1));
    if (typeof v === 'object') {
      const out = {};
      for (const [k, val] of Object.entries(v)) {
        if (SECRET_KEY_RE.test(k)) continue;
        out[k] = walk(val, depth + 1);
      }
      return out;
    }
    return undefined;
  };
  let clean = walk(payload, 0);
  if (JSON.stringify(clean).length > MAX_PAYLOAD_CHARS) {
    clean = { _truncated: true };
  }
  return clean;
}

/**
 * Append an event to the outbox. Never throws: returns
 * { ok:true, event } | { ok:true, deduped:true } | { ok:false, error }.
 * Callers that must not lose events check `ok` (handlers log loudly).
 */
export async function emitEvent(db, { workspaceId, type, resourceType = null, resourceId = null, payload = {}, idempotencyKey = null }) {
  if (!EVENT_TYPES.includes(type)) {
    logAiEvent('event_emit_rejected', { workspace_id: workspaceId, event_type: type, reason: 'unknown_type' });
    return { ok: false, error: new Error(`unknown event type: ${type}`) };
  }
  try {
    const { data, error } = await db.from('event_outbox').insert({
      workspace_id: workspaceId,
      type,
      schema_version: 1,
      resource_type: resourceType,
      resource_id: resourceId || null,
      payload: sanitizeEventPayload(payload),
      idempotency_key: idempotencyKey || null,
    }).select().single();
    if (error) {
      if (error.code === '23505' || /duplicate|unique/i.test(error.message || '')) return { ok: true, deduped: true };
      throw error;
    }
    return { ok: true, event: data };
  } catch (e) {
    // Loud structured signal; the business write already succeeded, so we
    // surface the loss in observability instead of failing the customer.
    logAiEvent('event_emit_failed', { workspace_id: workspaceId, event_type: type, resource_type: resourceType, detail: e?.message || 'emit failed' });
    return { ok: false, error: e };
  }
}

// Bounded snapshot builders (safe fields only).
export const conversationSnapshot = (c = {}) => ({
  conversation_id: c.id, status: c.status, priority: c.priority, channel: c.channel,
  agent_id: c.agent_id || null, assigned_to: c.assigned_to || null,
  subject: c.subject ? String(c.subject).slice(0, 200) : null,
  created_at: c.created_at || null, updated_at: c.updated_at || null,
});
export const ticketSnapshot = (t = {}) => ({
  ticket_id: t.id, title: t.title ? String(t.title).slice(0, 200) : null,
  status: t.status, priority: t.priority, conversation_id: t.conversation_id || null,
  assigned_to: t.assigned_to || null, created_at: t.created_at || null, updated_at: t.updated_at || null,
});
export const agentSnapshot = (a = {}) => ({
  agent_id: a.id, name: a.name, status: a.status, ai_provider: a.ai_provider || null,
  created_at: a.created_at || null, updated_at: a.updated_at || null,
});
export const knowledgeSnapshot = (s = {}) => ({
  knowledge_source_id: s.id, title: s.title ? String(s.title).slice(0, 200) : null,
  status: s.status, embedding_status: s.embedding_status || s.metadata?.embedding_status || null,
  chunk_count: typeof s.chunk_count === 'number' ? s.chunk_count : null,
});
export const messageSnapshot = (m = {}) => ({
  message_id: m.id, conversation_id: m.conversation_id, sender: m.sender,
  has_citations: Array.isArray(m.citations) && m.citations.length > 0,
});
