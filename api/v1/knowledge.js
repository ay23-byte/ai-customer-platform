import { handleCors, sendJson, sendError, pagination, queryOf, notFound } from '../_lib/http.js';
import { serviceDb } from '../_lib/db.js';
import { authenticateApiKey, requireScope, sendList, resourceIdFromPath } from '../_lib/integrations/rest.js';

// GET /api/v1/knowledge              (scope: knowledge:read) — sources (no bodies)
// GET /api/v1/knowledge/{id}         — one source + chunk count
// GET /api/v1/knowledge?source_id=.. — chunks for a source (bounded, truncated)

const SOURCE_COLS = 'id, title, type, category, status, is_active, version, created_at, updated_at';

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    const auth = await authenticateApiKey(req, res);
    requireScope(auth, 'knowledge:read');
    const db = serviceDb();
    const ws = auth.workspaceId;
    const q = queryOf(req);

    if (q.source_id) {
      const { data: src } = await db.from('knowledge_sources').select('id')
        .eq('id', q.source_id).eq('workspace_id', ws).maybeSingle();
      if (!src) throw notFound('Knowledge source not found');
      const { limit, offset, range } = pagination(q, { maxLimit: 200 });
      const { data, error, count } = await db.from('knowledge_chunks')
        .select('id, chunk_index, content, created_at', { count: 'exact' })
        .eq('workspace_id', ws).eq('knowledge_source_id', src.id)
        .order('chunk_index', { ascending: true }).range(range[0], range[1]);
      if (error) throw error;
      const items = (data || []).map((c) => ({ ...c, content: String(c.content || '').slice(0, 2000) }));
      return sendList(res, items, count || 0, { limit, offset });
    }

    const id = resourceIdFromPath(req, 'knowledge');
    if (id) {
      const { data, error } = await db.from('knowledge_sources').select(SOURCE_COLS)
        .eq('id', id).eq('workspace_id', ws).maybeSingle();
      if (error) throw error;
      if (!data) throw notFound('Knowledge source not found');
      const { count } = await db.from('knowledge_chunks').select('id', { count: 'exact', head: true })
        .eq('workspace_id', ws).eq('knowledge_source_id', id);
      return sendJson(res, 200, { data: { ...data, chunk_count: count || 0 } });
    }

    const { limit, offset, range } = pagination(q, { maxLimit: 200 });
    let query = db.from('knowledge_sources').select(SOURCE_COLS, { count: 'exact' })
      .eq('workspace_id', ws).order('created_at', { ascending: false }).range(range[0], range[1]);
    if (q.status) query = query.eq('status', q.status);
    if (q.is_active !== undefined) query = query.eq('is_active', q.is_active === 'true');
    const { data, error, count } = await query;
    if (error) throw error;
    return sendList(res, data || [], count || 0, { limit, offset });
  } catch (e) { sendError(res, e); }
}
