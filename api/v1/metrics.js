import { handleCors, sendJson, sendError } from '../_lib/http.js';
import { serviceDb } from '../_lib/db.js';
import { authenticateApiKey, requireScope } from '../_lib/integrations/rest.js';

// GET /api/v1/metrics (scope: metrics:read) — workspace counters snapshot.

async function countRows(db, table, ws, build) {
  let q = db.from(table).select('id', { count: 'exact', head: true }).eq('workspace_id', ws);
  if (build) q = build(q);
  const { count, error } = await q;
  if (error) throw error;
  return count || 0;
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    const auth = await authenticateApiKey(req, res);
    requireScope(auth, 'metrics:read');
    const db = serviceDb();
    const ws = auth.workspaceId;
    const since24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const [conversationsTotal, conversationsOpen, conversationsEscalated, conversationsResolved,
      ticketsTotal, ticketsOpen, messages24h, knowledgeSources, agents] = await Promise.all([
      countRows(db, 'conversations', ws),
      countRows(db, 'conversations', ws, (q) => q.in('status', ['open', 'in_progress', 'escalated'])),
      countRows(db, 'conversations', ws, (q) => q.eq('status', 'escalated')),
      countRows(db, 'conversations', ws, (q) => q.eq('status', 'resolved')),
      countRows(db, 'tickets', ws),
      countRows(db, 'tickets', ws, (q) => q.in('status', ['open', 'pending', 'in_progress'])),
      countRows(db, 'messages', ws, (q) => q.gte('created_at', since24h)),
      countRows(db, 'knowledge_sources', ws),
      countRows(db, 'agents', ws),
    ]);
    return sendJson(res, 200, {
      data: {
        conversations: { total: conversationsTotal, open: conversationsOpen, escalated: conversationsEscalated, resolved: conversationsResolved },
        tickets: { total: ticketsTotal, open: ticketsOpen },
        messages_last_24h: messages24h,
        knowledge_sources: knowledgeSources,
        agents,
      },
    });
  } catch (e) { sendError(res, e); }
}
