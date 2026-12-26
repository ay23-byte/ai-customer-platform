import { handleCors, sendJson, sendError, readBody, clientIp, badRequest, notFound } from './_lib/http.js';
import { enforceRateLimit } from './_lib/ratelimit.js';
import { serviceDb } from './_lib/db.js';
import { reqString, optString, optUuid } from './_lib/validate.js';
import { runChatTurn } from './_lib/ai/chat-service.js';
import { loadWidgetByKey, originAllowedByWidget } from './widget.js';
import { safeProviderMessage } from './_lib/ai/providers.js';
import { logAiEvent } from './_lib/ai/observability.js';

/**
 * PUBLIC chat endpoint for the embeddable widget.
 * Security: scoped public key + Origin allowlist + per-IP & per-widget rate
 * limits + visitor_id continuity check (a stolen conversation_id alone is
 * not enough to hijack a conversation). No admin credentials are involved.
 * POST {public_key, question, visitor_id, conversation_id?, customer_name?, customer_email?, human_requested?}
 */
export default async function handler(req, res) {
  if (handleCors(req, res, { publicWidget: true, methods: 'POST, OPTIONS' })) return;
  try {
    if (req.method !== 'POST') return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'POST only' } });
    const body = await readBody(req, { limitBytes: 64_000 });
    const publicKey = reqString(body, 'public_key', { max: 200 });
    await enforceRateLimit(req, res, `widget-chat:${publicKey}:${clientIp(req)}`, { limit: 30, windowMs: 60_000 });

    const widget = await loadWidgetByKey(publicKey);
    if (!widget) throw notFound('Unknown widget key');
    if (!originAllowedByWidget(req.headers.origin, widget.allowed_domains)) {
      return sendJson(res, 403, { error: { code: 'domain_not_allowed', message: 'This widget is not enabled for this site' } });
    }
    const db = serviceDb();
    const { data: workspace } = await db.from('workspaces').select('*').eq('id', widget.workspace_id).single();
    if (!workspace) throw notFound('Widget workspace unavailable');

    let agent = null;
    if (widget.agent_id) {
      const { data } = await db.from('agents').select('*').eq('id', widget.agent_id).eq('workspace_id', widget.workspace_id).maybeSingle();
      agent = data;
    }
    agent ||= (await db.from('agents').select('*').eq('workspace_id', widget.workspace_id).eq('status', 'online')
      .order('created_at', { ascending: true }).limit(1).maybeSingle()).data;
    const { data: settings } = await db.from('bot_settings').select('*').eq('workspace_id', widget.workspace_id).maybeSingle();

    const visitorId = optString(body, 'visitor_id', { max: 128, fallback: null });
    let conversation = null; let history = [];
    const conversationId = optUuid(body, 'conversation_id');
    if (conversationId) {
      const { data } = await db.from('conversations').select('*')
        .eq('id', conversationId).eq('workspace_id', widget.workspace_id).eq('channel', 'Chat widget').maybeSingle();
      if (!data) throw notFound('Conversation not found');
      if (data.visitor_id && visitorId && data.visitor_id !== visitorId) throw badRequest('Conversation does not belong to this visitor');
      if (data.visitor_id && !visitorId) throw badRequest('visitor_id required to continue this conversation');
      conversation = data;
      const { data: msgs } = await db.from('messages').select('sender, content')
        .eq('conversation_id', data.id).order('created_at', { ascending: false }).limit(100);
      history = [...(msgs || [])].reverse(); // chronological; runChatTurn summarizes older turns
    }

    const correlationId = String(req.headers['x-correlation-id'] || '').slice(0, 64) || undefined;
    const question = body.human_requested ? 'I would like to talk to a human support agent' : reqString(body, 'question', { max: 4000 });
    const wantsStream = body.stream === true || req.query?.stream === '1' || String(req.headers.accept || '').includes('text/event-stream');
    const common = {
      db, workspace, agent, settings, question, history, conversation, correlationId,
      channel: 'Chat widget', visitorId,
      customerName: optString(body, 'customer_name', { max: 200, fallback: 'Website Visitor' }),
      customerEmail: optString(body, 'customer_email', { max: 254, fallback: null }),
    };
    if (wantsStream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.flushHeaders?.();
      const send = (o) => { if (res.writableEnded) return; try { res.write(`data: ${JSON.stringify(o)}\n\n`); } catch { /* client gone */ } };
      try {
        const result = await runChatTurn({ ...common, stream: true, onDelta: (d) => send({ type: 'delta', text: d }) });
        send({ type: 'done', ...result });
      } catch (e) {
        logAiEvent('widget_stream_error', { correlation_id: correlationId || null, workspace_id: widget.workspace_id, category: e?.category || null, detail: e?.detail || e?.message || 'chat failed' });
        // Never stream raw internal/provider error text to visitors.
        send({ type: 'error', correlation_id: correlationId || null, error: { code: e.code || 'chat_error', category: e?.category || null, message: e?.category ? safeProviderMessage(e) : 'Chat failed' } });
      }
      return res.end();
    }
    const result = await runChatTurn(common);
    return sendJson(res, 200, { ...result, bot_name: widget.bot_name || agent?.name || 'Support' });
  } catch (e) { sendError(res, e); }
}
