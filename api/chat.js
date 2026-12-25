import { handleCors, sendJson, sendError, readBody, notFound } from './_lib/http.js';
import { enforceRateLimit } from './_lib/ratelimit.js';
import { requireWorkspace } from './_lib/auth.js';
import { serviceDb } from './_lib/db.js';
import { reqString, optUuid } from './_lib/validate.js';
import { runChatTurn } from './_lib/ai/chat-service.js';

/**
 * Authenticated chat endpoint (dashboard playground / API clients).
 * Requires a valid session + workspace membership. Real provider inference
 * only: when no AI provider key is configured this returns 503 honestly
 * instead of inventing an answer.
 */
export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    if (req.method !== 'POST') return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'POST only' } });
    const body = await readBody(req);
    const question = reqString(body, 'question', { max: 4000 });
    const ctx = await requireWorkspace(req, { permission: 'conversations:reply' });
    await enforceRateLimit(req, res, `chat:${ctx.user.id}`, { limit: 60, windowMs: 60_000 });
    const db = serviceDb();

    let agentRow = null;
    const requestedAgentId = optUuid(body, 'agent_id');
    if (requestedAgentId) {
      const { data } = await db.from('agents').select('*')
        .eq('workspace_id', ctx.workspaceId).eq('id', requestedAgentId).maybeSingle();
      if (!data) throw notFound('Agent not found in this workspace');
      agentRow = data;
    } else {
      const { data } = await db.from('agents').select('*').eq('workspace_id', ctx.workspaceId).eq('status', 'online')
        .order('created_at', { ascending: true }).limit(1).maybeSingle();
      agentRow = data;
    }

    const { data: settings } = await db.from('bot_settings').select('*').eq('workspace_id', ctx.workspaceId).maybeSingle();
    const { data: workspace } = await db.from('workspaces').select('*').eq('id', ctx.workspaceId).single();

    let conversation = null; let history = [];
    const conversationId = optUuid(body, 'conversation_id');
    if (conversationId) {
      const { data } = await db.from('conversations').select('*')
        .eq('id', conversationId).eq('workspace_id', ctx.workspaceId).maybeSingle();
      if (!data) throw notFound('Conversation not found in this workspace');
      conversation = data;
      const { data: msgs } = await db.from('messages').select('sender, content')
        .eq('conversation_id', data.id).order('created_at', { ascending: false }).limit(100);
      history = [...(msgs || [])].reverse(); // chronological; runChatTurn summarizes older turns
    }

    const accept = String(req.headers.accept || '');
    const wantsStream = body.stream === true || req.query?.stream === '1' || accept.includes('text/event-stream');
    if (wantsStream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.flushHeaders?.();
      const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
      try {
        const result = await runChatTurn({
          db, workspace, agent: agentRow, settings, question, history, conversation,
          channel: 'Playground', customerName: 'Playground tester', stream: true,
          onDelta: (d) => send({ type: 'delta', text: d }),
        });
        send({ type: 'done', ...result });
      } catch (e) {
        send({ type: 'error', error: { code: e.code || 'chat_error', message: e instanceof Error ? e.message : 'Chat failed' } });
      }
      return res.end();
    }

    const result = await runChatTurn({
      db, workspace, agent: agentRow, settings, question, history, conversation, channel: 'Playground',
      customerName: 'Playground tester',
    });
    return sendJson(res, 200, {
      ...result,
      bot_name: settings?.bot_name || agentRow?.name || 'Resolve AI',
      matched: result.citations?.map((c) => ({ title: c.title, id: c.chunk_id })) || [],
      ip_debug: undefined,
    });
  } catch (e) { sendError(res, e); }
}
