import { randomBytes } from 'node:crypto';
import { handleCors, sendJson, sendError, readBody } from './_lib/http.js';
import { requireWorkspace } from './_lib/auth.js';
import { appUrl } from './_lib/env.js';
import { optString, optBool, optEnum, optUuid, stringArray, httpsUrlOrEmpty } from './_lib/validate.js';
import { logAudit } from './_lib/audit.js';

const THEMES = ['auto', 'light', 'dark'];
export function installSnippet(publicKey, apiBase) {
  const base = (apiBase || '').replace(/\/$/, '');
  return `<script src="${base}/widget.js" data-resolveai-key="${publicKey}" async></script>`;
}

async function getOrCreate(ctx) {
  const { data } = await ctx.db.from('widget_configurations').select('*').eq('workspace_id', ctx.workspaceId).maybeSingle();
  if (data) return data;
  const publicKey = `rw_pub_${randomBytes(24).toString('hex')}`;
  const { data: created, error } = await ctx.db.from('widget_configurations').insert({
    workspace_id: ctx.workspaceId, public_key: publicKey, bot_name: 'Support',
    welcome_message: 'Hi! How can I help you today?', primary_color: '#7c3aed', theme: 'auto',
    suggested_questions: [], allowed_domains: [], show_sources: true,
  }).select().single();
  if (error) throw error;
  return created;
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    if (req.method === 'GET') {
      const ctx = await requireWorkspace(req, { permission: 'widget:manage' });
      const cfg = await getOrCreate(ctx);
      const base = appUrl();
      return sendJson(res, 200, { ...cfg, install_snippet: installSnippet(cfg.public_key, base) });
    }
    if (req.method === 'PUT') {
      const ctx = await requireWorkspace(req, { permission: 'widget:manage' });
      const cfg = await getOrCreate(ctx);
      const body = await readBody(req);
      const payload = { updated_at: new Date().toISOString() };
      const bn = optString(body, 'bot_name', { max: 120 }); if (bn !== undefined) payload.bot_name = bn;
      const wm = optString(body, 'welcome_message', { max: 2000 }); if (wm !== undefined) payload.welcome_message = wm;
      const pc = optString(body, 'primary_color', { max: 32 }); if (pc !== undefined) payload.primary_color = pc;
      const lu = httpsUrlOrEmpty(body, 'logo_url', { max: 2000 }); if (lu !== undefined) payload.logo_url = lu;
      const th = optEnum(body, 'theme', THEMES); if (th !== undefined) payload.theme = th;
      const sq = stringArray(body, 'suggested_questions', { maxItems: 6, fallback: undefined }); if (sq !== undefined) payload.suggested_questions = sq;
      const ad = stringArray(body, 'allowed_domains', { maxItems: 50, maxLen: 253, fallback: undefined });
      if (ad !== undefined) payload.allowed_domains = ad.map((d) => d.toLowerCase());
      const ss = optBool(body, 'show_sources'); if (ss !== undefined) payload.show_sources = ss;
      const lp = optEnum(body, 'launcher_position', ['bottom-right', 'bottom-left']); if (lp !== undefined) payload.launcher_position = lp;
      const en = optBool(body, 'enabled'); if (en !== undefined) payload.enabled = en;
      if (body.agent_id !== undefined) payload.agent_id = optUuid(body, 'agent_id');
      if (body.rotate_key === true) payload.public_key = `rw_pub_${randomBytes(24).toString('hex')}`;
      const { data, error } = await ctx.db.from('widget_configurations').update(payload)
        .eq('id', cfg.id).eq('workspace_id', ctx.workspaceId).select().single();
      if (error) throw error;
      await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: body.rotate_key ? 'widget.key_rotated' : 'widget.updated', targetType: 'widget_configuration', targetId: cfg.id });
      return sendJson(res, 200, { ...data, install_snippet: installSnippet(data.public_key, appUrl()) });
    }
    if (req.method === 'POST') {
      // rotate public key
      const ctx = await requireWorkspace(req, { permission: 'widget:manage' });
      const cfg = await getOrCreate(ctx);
      const publicKey = `rw_pub_${randomBytes(24).toString('hex')}`;
      const { data, error } = await ctx.db.from('widget_configurations').update({ public_key: publicKey, updated_at: new Date().toISOString() })
        .eq('id', cfg.id).select().single();
      if (error) throw error;
      await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'widget.key_rotated', targetType: 'widget_configuration', targetId: cfg.id });
      return sendJson(res, 200, { ...data, install_snippet: installSnippet(data.public_key, appUrl()) });
    }
    return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Method not allowed' } });
  } catch (e) { sendError(res, e); }
}
