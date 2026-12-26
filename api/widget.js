import { handleCors, sendJson, sendError, clientIp } from './_lib/http.js';
import { enforceRateLimit } from './_lib/ratelimit.js';
import { serviceDb } from './_lib/db.js';
import { notFound } from './_lib/http.js';

/**
 * PUBLIC widget configuration lookup by scoped public key.
 * The public key is a per-widget identifier (safe to embed); it grants no
 * admin access — the server resolves it to one workspace/agent and checks
 * the request Origin against the widget's allowed_domains before chat.
 * GET /api/widget?key=rw_pub_...
 */
export function originAllowedByWidget(origin, allowedDomains) {
  if (!allowedDomains?.length) return true; // unrestricted widget (documented risk, rate-limited)
  if (!origin) return false;
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return allowedDomains.some((d) => {
      const dom = String(d).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      return dom && (host === dom || host.endsWith(`.${dom}`));
    });
  } catch { return false; }
}

export async function loadWidgetByKey(publicKey) {
  if (!publicKey || typeof publicKey !== 'string' || publicKey.length > 200) return null;
  const { data } = await serviceDb().from('widget_configurations').select('*').eq('public_key', publicKey).maybeSingle();
  return data || null;
}

export default async function handler(req, res) {
  if (handleCors(req, res, { publicWidget: true, methods: 'GET, OPTIONS' })) return;
  try {
    if (req.method !== 'GET') return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'GET only' } });
    await enforceRateLimit(req, res, `widget-config:${clientIp(req)}`, { limit: 120, windowMs: 60_000 });
    const key = req.query?.key || new URL(req.url || '/', 'http://internal').searchParams.get('key');
    const widget = await loadWidgetByKey(key);
    if (!widget) throw notFound('Unknown widget key');
    if (!originAllowedByWidget(req.headers.origin, widget.allowed_domains)) {
      return sendJson(res, 403, { error: { code: 'domain_not_allowed', message: 'This widget is not enabled for this site' } });
    }
    const { data: agent } = await serviceDb().from('agents').select('welcome_message')
      .eq('workspace_id', widget.workspace_id).eq('id', widget.agent_id || '00000000-0000-0000-0000-000000000000')
      .maybeSingle().then((r) => ({ data: r.data }), () => ({ data: null }));
    sendJson(res, 200, {
      public_key: widget.public_key,
      bot_name: widget.bot_name || 'Support',
      welcome_message: widget.welcome_message || agent?.welcome_message || 'Hi! How can I help you today?',
      primary_color: widget.primary_color || '#7c3aed',
      logo_url: widget.logo_url || null,
      theme: widget.theme || 'auto',
      suggested_questions: widget.suggested_questions || [],
      show_sources: widget.show_sources !== false,
      // Phase 05 (WG-01): the embed honors these; omitting them made the
      // dashboard kill-switch and launcher position dead settings.
      enabled: widget.enabled !== false,
      launcher_position: widget.launcher_position === 'left' ? 'left' : 'right',
    });
  } catch (e) { sendError(res, e); }
}
