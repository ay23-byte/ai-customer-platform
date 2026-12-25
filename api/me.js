import { handleCors, sendJson, sendError, readBody, badRequest } from './_lib/http.js';
import { enforceRateLimit } from './_lib/ratelimit.js';
import { requireUser, requireWorkspace } from './_lib/auth.js';
import { serviceDb } from './_lib/db.js';
import { isServiceConfigured } from './_lib/env.js';
import { reqString } from './_lib/validate.js';
import { logAudit } from './_lib/audit.js';

const EXPORT_TABLES = ['workspaces', 'workspace_members', 'agents', 'bot_settings', 'knowledge_sources',
  'conversations', 'messages', 'tickets', 'subscriptions', 'invoices', 'usage_events',
  'widget_configurations', 'integrations', 'audit_logs'];

/** GET /api/me — profile + memberships. POST {action:'export'} — full
 * workspace data export (owner/admin). DELETE — delete own account data. */
export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    if (req.method === 'GET') {
      const { user, db } = await requireUser(req);
      const [{ data: profile }, { data: memberships }] = await Promise.all([
        db.from('profiles').select('*').eq('id', user.id).maybeSingle(),
        db.from('workspace_members').select('role, workspace:workspaces(id, name)').eq('user_id', user.id),
      ]);
      return sendJson(res, 200, { id: user.id, email: user.email, profile: profile || null, memberships: memberships || [] });
    }

    if (req.method === 'POST') {
      const body = await readBody(req);
      if (body.action === 'export') {
        const ctx = await requireWorkspace(req, { permission: 'export:data' });
        await enforceRateLimit(req, res, `export:${ctx.user.id}`, { limit: 5, windowMs: 3600_000 });
        const db = serviceDb();
        const out = { exported_at: new Date().toISOString(), workspace_id: ctx.workspaceId, tables: {} };
        for (const t of EXPORT_TABLES) {
          let q = db.from(t).select('*').eq(t === 'workspaces' ? 'id' : t === 'messages' || t === 'tickets' ? 'workspace_id' : 'workspace_id');
          const { data, error } = await q;
          out.tables[t] = error ? { error: error.message } : data;
        }
        // messages/tickets have workspace_id denormalised in the new schema.
        await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'data.exported' });
        res.setHeader('Content-Disposition', `attachment; filename="resolveai-export-${ctx.workspaceId}.json"`);
        return sendJson(res, 200, out);
      }
      return sendJson(res, 400, { error: { code: 'bad_request', message: 'Unknown action' } });
    }

    if (req.method === 'DELETE') {
      const { user } = await requireUser(req);
      const body = await readBody(req).catch(() => ({}));
      const confirm = reqString(body, 'confirm_email', { max: 254 });
      if (confirm.toLowerCase() !== String(user.email || '').toLowerCase()) {
        throw badRequest('confirm_email must match your account email to delete your account');
      }
      if (!isServiceConfigured()) {
        return sendJson(res, 503, { error: { code: 'service_not_configured', message: 'Account deletion requires SUPABASE_SERVICE_ROLE_KEY on the server' } });
      }
      const db = serviceDb();
      await logAudit(req, { actorId: user.id, action: 'account.deletion_requested' });
      // Remove memberships where the user is not the sole owner is handled by
      // FK cascade from auth.users deletion; delete profile explicitly too.
      await db.from('workspace_members').delete().eq('user_id', user.id);
      await db.from('profiles').delete().eq('id', user.id);
      const { error } = await db.auth.admin.deleteUser(user.id);
      if (error) throw new Error(error.message);
      return sendJson(res, 200, { deleted: true });
    }

    return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Method not allowed' } });
  } catch (e) { sendError(res, e); }
}
