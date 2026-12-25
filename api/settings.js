import { handleCors, sendJson, sendError, readBody } from './_lib/http.js';
import { requireWorkspace } from './_lib/auth.js';
import { optString, optInt } from './_lib/validate.js';
import { logAudit } from './_lib/audit.js';

/** Bot settings for the workspace (single default settings row).
 * escalation_threshold: minimum groundedness score (0-100) the AI answer
 * must reach before it may be shown as authoritative; below it the
 * conversation escalates to a human. (Legacy name kept for compatibility;
 * it is no longer a fabricated "confidence %". See docs/AI_EVALUATION_REPORT.md.) */
export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    if (req.method === 'GET') {
      const ctx = await requireWorkspace(req, { permission: 'agents:read' });
      const { data } = await ctx.db.from('bot_settings').select('*').eq('workspace_id', ctx.workspaceId).maybeSingle();
      return sendJson(res, 200, data || {
        workspace_id: ctx.workspaceId, bot_name: 'Resolve AI',
        welcome_message: 'Hi! How can I help you today?', fallback_message: 'I don\'t have that information, so I\'m connecting you with a specialist.',
        tone: 'Friendly', escalation_threshold: 35, working_hours: '',
      });
    }
    if (req.method === 'PUT') {
      const ctx = await requireWorkspace(req, { permission: 'settings:manage' });
      const body = await readBody(req);
      const payload = { workspace_id: ctx.workspaceId, updated_at: new Date().toISOString() };
      const bn = optString(body, 'bot_name', { max: 120 }); if (bn !== undefined) payload.bot_name = bn;
      const wm = optString(body, 'welcome_message', { max: 2000 }); if (wm !== undefined) payload.welcome_message = wm;
      const fm = optString(body, 'fallback_message', { max: 2000 }); if (fm !== undefined) payload.fallback_message = fm;
      const tone = optString(body, 'tone', { max: 60 }); if (tone !== undefined) payload.tone = tone;
      const thr = optInt(body, 'escalation_threshold', { min: 0, max: 100 }); if (thr !== undefined) payload.escalation_threshold = thr;
      const wh = optString(body, 'working_hours', { max: 200 }); if (wh !== undefined) payload.working_hours = wh;
      const { data, error } = await ctx.db.from('bot_settings').upsert(payload, { onConflict: 'workspace_id' }).select().single();
      if (error) throw error;
      await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'settings.updated', targetType: 'bot_settings', targetId: ctx.workspaceId });
      return sendJson(res, 200, data);
    }
    return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Method not allowed' } });
  } catch (e) { sendError(res, e); }
}
