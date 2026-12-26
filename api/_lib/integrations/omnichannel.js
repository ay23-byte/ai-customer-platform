import { publishEvent } from './rest.js';
import { conversationSnapshot, messageSnapshot } from './events.js';

// Unified omnichannel model (TASK 05.14/05.15). Every channel connector
// normalizes provider payloads into the shape below; ingestion is shared:
// - conversations are found-or-created per (workspace, channel,
//   external_conversation_id) — the migration 0010 partial unique index is
//   the race-safe arbiter;
// - messages dedupe on (workspace, external_message_id);
// - customer activity on a resolved/closed conversation safely reopens it;
// - the dashboard inbox reads these rows with no channel-specific code.

const SENDER_MAP = { customer: 'customer', agent: 'agent', system: 'assistant' };

export function invalidMessageError(message) {
  const e = new Error(message);
  e.code = 'invalid_message';
  return e;
}

function boundedString(value, field, { required = false, max = 200 } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw invalidMessageError(`${field} is required`);
    return null;
  }
  const s = String(value).trim();
  if (!s) {
    if (required) throw invalidMessageError(`${field} is required`);
    return null;
  }
  if (s.length > max) throw invalidMessageError(`${field} exceeds ${max} characters`);
  return s;
}

/** Validate + normalize a channel message into the unified shape. */
export function normalizeExternalMessage(input = {}) {
  const channel = boundedString(input.channel, 'channel', { required: true, max: 40 }).toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(channel)) throw invalidMessageError('channel must be lowercase alphanumeric, "-" or "_"');
  const senderType = boundedString(input.senderType || input.sender_type, 'senderType', { required: true, max: 20 }).toLowerCase();
  if (!SENDER_MAP[senderType]) throw invalidMessageError('senderType must be customer, agent or system');
  const text = boundedString(input.text, 'text', { required: true, max: 10000 });
  return Object.freeze({
    channel,
    externalConversationId: boundedString(input.externalConversationId || input.external_conversation_id, 'externalConversationId', { required: true, max: 200 }),
    externalMessageId: boundedString(input.externalMessageId || input.external_message_id, 'externalMessageId', { required: true, max: 200 }),
    senderType,
    senderExternalId: boundedString(input.senderExternalId || input.sender_external_id, 'senderExternalId', { max: 200 }),
    senderName: boundedString(input.senderName || input.sender_name, 'senderName', { max: 200 }),
    senderEmail: boundedString(input.senderEmail || input.sender_email, 'senderEmail', { max: 254 }),
    subject: boundedString(input.subject, 'subject', { max: 300 }),
    text,
    occurredAt: input.occurredAt || input.occurred_at || null,
  });
}

async function findConversation(db, workspaceId, channel, externalConversationId) {
  const { data } = await db.from('conversations').select('*')
    .eq('workspace_id', workspaceId)
    .eq('channel', channel)
    .eq('metadata->>external_conversation_id', externalConversationId)
    .maybeSingle();
  return data || null;
}

async function findMessageByExternalId(db, workspaceId, externalMessageId) {
  const { data } = await db.from('messages').select('*')
    .eq('workspace_id', workspaceId)
    .eq('metadata->>external_message_id', externalMessageId)
    .maybeSingle();
  return data || null;
}

const isUniqueConflict = (e) => e?.code === '23505' || /duplicate|unique/i.test(e?.message || '');

/**
 * Ingest one normalized message. Idempotent: re-delivery of the same
 * external message returns the existing rows with deduped:true and writes
 * nothing new.
 */
export async function ingestOmnichannelMessage(db, { workspaceId, connector = 'generic', message }) {
  const m = normalizeExternalMessage(message);
  let conversation = await findConversation(db, workspaceId, m.channel, m.externalConversationId);
  let conversationCreated = false;
  if (!conversation) {
    const { data, error } = await db.from('conversations').insert({
      workspace_id: workspaceId,
      customer_name: m.senderName || 'External user',
      customer_email: m.senderEmail || null,
      channel: m.channel,
      subject: m.subject || `New ${m.channel} conversation`,
      status: 'open',
      priority: 'normal',
      metadata: { external_conversation_id: m.externalConversationId, connector },
    }).select().maybeSingle();
    if (error) {
      if (!isUniqueConflict(error)) throw error;
      conversation = await findConversation(db, workspaceId, m.channel, m.externalConversationId);
      if (!conversation) throw error;
    } else {
      conversation = data;
      conversationCreated = true;
    }
  }

  const existing = await findMessageByExternalId(db, workspaceId, m.externalMessageId);
  if (existing) {
    return { conversation, message: existing, conversationCreated, deduped: true, normalized: m };
  }

  const { data: inserted, error: merr } = await db.from('messages').insert({
    workspace_id: workspaceId,
    conversation_id: conversation.id,
    sender: SENDER_MAP[m.senderType],
    content: m.text,
    metadata: {
      external_message_id: m.externalMessageId,
      external_conversation_id: m.externalConversationId,
      channel: m.channel,
      connector,
      sender_external_id: m.senderExternalId,
      ...(m.occurredAt ? { occurred_at: m.occurredAt } : {}),
    },
  }).select().maybeSingle();
  if (merr) {
    if (isUniqueConflict(merr)) {
      const raced = await findMessageByExternalId(db, workspaceId, m.externalMessageId);
      if (raced) return { conversation, message: raced, conversationCreated, deduped: true, normalized: m };
    }
    throw merr;
  }

  const patch = { updated_at: new Date().toISOString() };
  if (m.senderType === 'customer' && (conversation.status === 'resolved' || conversation.status === 'closed')) patch.status = 'open';
  if (m.senderType === 'agent' && conversation.status === 'escalated') patch.status = 'in_progress';
  if (Object.keys(patch).length > 1 || patch.updated_at) {
    await db.from('conversations').update(patch).eq('id', conversation.id).eq('workspace_id', workspaceId);
    conversation = { ...conversation, ...patch };
  }

  if (conversationCreated) {
    await publishEvent(db, {
      workspaceId, type: 'conversation.created', resourceType: 'conversation', resourceId: conversation.id,
      payload: conversationSnapshot(conversation),
      idempotencyKey: `omni:conversation:${m.channel}:${m.externalConversationId}`,
    });
  }
  await publishEvent(db, {
    workspaceId, type: 'message.created', resourceType: 'message', resourceId: inserted.id,
    payload: messageSnapshot(inserted),
    idempotencyKey: `omni:message:${m.externalMessageId}`,
  });
  return { conversation, message: inserted, conversationCreated, deduped: false, normalized: m };
}

export { SENDER_MAP };
