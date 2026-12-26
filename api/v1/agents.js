import { handleCors, sendJson, sendError, pagination, queryOf, notFound } from '../_lib/http.js';
import { serviceDb } from '../_lib/db.js';
import { authenticateApiKey, requireScope, sendList, resourceIdFromPath } from '../_lib/integrations/rest.js';

// GET /api/v1/agents — list AI agents (scope: agents:read)

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    const auth = await authenticateApiKey(req, res);
    requireScope(auth, 'agents:read');
    const db = serviceDb();
    const id = resourceIdFromPath(req, 'agents');
    if (id) {
      const { data, error } = await db.from('agents').select('*')
        .eq('id', id).eq('workspace_id', auth.workspaceId).maybeSingle();
      if (error) throw error;
      if (!data) throw notFound('Agent not found');
      return sendJson(res, 200, { data });
    }
    const q = queryOf(req);
    const { limit, offset, range } = pagination(q, { maxLimit: 200 });
    const { data, error, count } = await db.from('agents').select('*', { count: 'exact' })
      .eq('workspace_id', auth.workspaceId)
      .order('created_at', { ascending: true })
      .range(range[0], range[1]);
    if (error) throw error;
    return sendList(res, data || [], count || 0, { limit, offset });
  } catch (e) { sendError(res, e); }
}
