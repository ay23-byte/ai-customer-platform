import { handleCors, sendJson, sendError, queryOf } from './_lib/http.js';
import { requireWorkspace } from './_lib/auth.js';
import { serviceDb } from './_lib/db.js';
import { periodStartFor } from './_lib/usage.js';

/**
 * Real analytics computed from workspace events (see docs/API_REFERENCE.md
 * for metric definitions). No seeding, no fabricated confidence: groundedness
 * is averaged only over AI messages that recorded a score, null otherwise.
 */
export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    const q = queryOf(req);
    const ctx = await requireWorkspace(req, { permission: 'analytics:read' });
    const db = serviceDb(); // aggregate reads across tables; scoped by workspace_id everywhere below
    const ws = ctx.workspaceId;
    const days = Math.min(90, Math.max(1, parseInt(q.days || '14', 10) || 14));
    const since = new Date(Date.now() - (days - 1) * 86400_000).toISOString().slice(0, 10);

    // Bounded, windowed reads (TASK 02.9): status totals come from exact
    // COUNT queries (no 5000-row truncation distortion), series/channel/
    // satisfaction rows are limited to the requested window, and the
    // recent/escalated lists are small dedicated queries.
    const sinceIso = new Date(`${since}T00:00:00.000Z`).toISOString();
    const STATUSES = ['open', 'ai_resolved', 'escalated', 'in_progress', 'resolved', 'closed'];
    const statusCount = (s) => db.from('conversations').select('id', { count: 'exact', head: true }).eq('workspace_id', ws).eq('status', s);
    const ticketCount = (s) => db.from('tickets').select('id', { count: 'exact', head: true }).eq('workspace_id', ws).eq('status', s);
    const [conv, msgs, usage, sub, kb, recentRes, escRes, openT, inProgT, ...statusCounts] = await Promise.all([
      db.from('conversations').select('id, status, satisfaction, channel, created_at, updated_at').eq('workspace_id', ws).gte('created_at', sinceIso).limit(5000),
      db.from('messages').select('sender, groundedness, created_at, conversation_id').eq('workspace_id', ws).gte('created_at', sinceIso).order('created_at', { ascending: true }).limit(10000),
      db.from('usage_events').select('type, quantity, prompt_tokens, completion_tokens, estimated_cost_usd, created_at').eq('workspace_id', ws).gte('created_at', await periodStartFor((await db.from('subscriptions').select('current_period_start, created_at').eq('workspace_id', ws).maybeSingle()).data || undefined)).limit(10000),
      db.from('subscriptions').select('*').eq('workspace_id', ws).maybeSingle(),
      db.from('knowledge_sources').select('id, title, views, is_active, chunks_count').eq('workspace_id', ws),
      db.from('conversations').select('id, status, subject, customer_name, channel, created_at, updated_at').eq('workspace_id', ws).order('updated_at', { ascending: false }).limit(6),
      db.from('conversations').select('id, status, subject, customer_name, channel, created_at, updated_at').eq('workspace_id', ws).eq('status', 'escalated').order('updated_at', { ascending: false }).limit(5),
      ticketCount('open'),
      ticketCount('in_progress'),
      ...STATUSES.map(statusCount),
    ]);

    const conversations = conv.data || [];
    const byStatus = {};
    STATUSES.forEach((s, i) => { byStatus[s] = statusCounts[i]?.count || 0; });
    const totalConversations = STATUSES.reduce((a, s) => a + byStatus[s], 0);
    const resolved = (byStatus.ai_resolved || 0) + (byStatus.resolved || 0);
    const sats = conversations.filter((c) => c.satisfaction).map((c) => Number(c.satisfaction));

    const aiMsgs = (msgs.data || []).filter((m) => m.sender === 'ai');
    const grounded = aiMsgs.filter((m) => m.groundedness !== null && m.groundedness !== undefined).map((m) => Number(m.groundedness));
    const avgGroundedness = grounded.length ? Math.round((grounded.reduce((a, b) => a + b, 0) / grounded.length) * 1000) / 1000 : null;

    // first-response: first agent message after first customer message per conversation
    const firstResp = [];
    const byConv = new Map();
    for (const m of msgs.data || []) {
      if (!byConv.has(m.conversation_id)) byConv.set(m.conversation_id, []);
      byConv.get(m.conversation_id).push(m);
    }
    for (const list of byConv.values()) {
      const cust = list.find((m) => m.sender === 'customer');
      const agent = list.find((m) => m.sender === 'agent' && cust && new Date(m.created_at) >= new Date(cust.created_at));
      const ai = list.find((m) => m.sender === 'ai' && cust && new Date(m.created_at) >= new Date(cust.created_at));
      const first = agent || ai;
      if (cust && first) firstResp.push((new Date(first.created_at) - new Date(cust.created_at)) / 1000);
    }
    const avgFirstResponseSeconds = firstResp.length ? Math.round(firstResp.reduce((a, b) => a + b, 0) / firstResp.length) : null;

    const channels = {};
    for (const c of conversations) channels[c.channel || 'unknown'] = (channels[c.channel || 'unknown'] || 0) + 1;

    const series = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      series.push({
        date: key, label: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
        conversations: conversations.filter((c) => String(c.created_at).slice(0, 10) === key).length,
        escalated: conversations.filter((c) => String(c.created_at).slice(0, 10) === key && c.status === 'escalated').length,
      });
    }

    const usageEvents = usage.data || [];
    const aiUsage = usageEvents.filter((u) => u.type === 'ai_message');
    const totals = {
      ai_messages_period: aiUsage.reduce((s, u) => s + Number(u.quantity || 1), 0),
      prompt_tokens: aiUsage.reduce((s, u) => s + Number(u.prompt_tokens || 0), 0),
      completion_tokens: aiUsage.reduce((s, u) => s + Number(u.completion_tokens || 0), 0),
      estimated_cost_usd: Math.round(aiUsage.reduce((s, u) => s + Number(u.estimated_cost_usd || 0), 0) * 1e6) / 1e6,
      escalations_period: usageEvents.filter((u) => u.type === 'escalation').length,
    };

    const openTickets = (openT.count || 0) + (inProgT.count || 0);

    if (q.format === 'csv') {
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = ['date,conversations,escalated', ...series.map((d) => [d.date, d.conversations, d.escalated].map(esc).join(','))];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="resolveai-analytics.csv"');
      res.statusCode = 200;
      return res.end(lines.join('\n'));
    }

    return sendJson(res, 200, {
      workspace_id: ws,
      total_conversations: totalConversations,
      by_status: byStatus,
      ai_resolved: byStatus.ai_resolved || 0,
      escalated: byStatus.escalated || 0,
      in_progress: byStatus.in_progress || 0,
      open_tickets: openTickets,
      resolution_rate: totalConversations ? Math.round((resolved / totalConversations) * 1000) / 10 : 0,
      avg_groundedness: avgGroundedness,
      avg_groundedness_n: grounded.length,
      avg_first_response_seconds: avgFirstResponseSeconds,
      csat: sats.length ? Math.round((sats.reduce((a, b) => a + b, 0) / sats.length) * 10) / 10 : null,
      csat_n: sats.length,
      knowledge_count: (kb.data || []).length,
      active_knowledge: (kb.data || []).filter((k) => k.is_active).length,
      total_chunks: (kb.data || []).reduce((s, k) => s + Number(k.chunks_count || 0), 0),
      top_knowledge: [...(kb.data || [])].sort((a, b) => (b.views || 0) - (a.views || 0)).slice(0, 5),
      channels, days: series,
      usage: totals,
      subscription: sub.data || null,
      recent: recentRes.data || [],
      escalations: escRes.data || [],
      unanswered_hint: 'Conversations with status escalated and no agent reply — see Inbox',
      since,
    });
  } catch (e) { sendError(res, e); }
}
