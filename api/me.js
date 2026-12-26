import { handleCors, sendJson, sendError, readBody, badRequest } from './_lib/http.js';
import { enforceRateLimit } from './_lib/ratelimit.js';
import { requireUser, requireWorkspace } from './_lib/auth.js';
import { serviceDb } from './_lib/db.js';
import { isServiceConfigured } from './_lib/env.js';
import { reqString, optString, optBool } from './_lib/validate.js';
import { logAudit } from './_lib/audit.js';

/** Workspace tables included in a full export. Deliberately excludes
 * secrets-bearing tables (api_keys key_hash, webhook signing secrets,
 * invite token hashes) and the global processed_webhook_events ledger.
 * knowledge_chunks are exported WITHOUT embedding vectors (content +
 * metadata + tsvector are not portable; re-embed after import). */
export const EXPORT_TABLES = ['workspaces', 'workspace_members', 'agents', 'bot_settings', 'knowledge_sources',
  'knowledge_chunks', 'conversations', 'messages', 'tickets', 'subscriptions', 'invoices', 'usage_events',
  'widget_configurations', 'integrations', 'audit_logs'];

/** Build the scoped query for one export table. Pure (unit-tested):
 * the workspace filter value is ALWAYS present — a missing value here
 * previously produced an unscoped/broken export query. */
export function exportTableQuery(db, table, workspaceId) {
  if (table === 'workspaces') return db.from('workspaces').select('*').eq('id', workspaceId);
  if (table === 'knowledge_chunks') {
    return db.from('knowledge_chunks')
      .select('id, workspace_id, knowledge_source_id, chunk_index, content, token_count, metadata, created_at')
      .eq('workspace_id', workspaceId);
  }
  return db.from(table).select('*').eq('workspace_id', workspaceId);
}

const EXPORT_BATCH = 1000;
const EXPORT_MAX_ROWS_PER_TABLE = 20000;

/** Fetch one export table in bounded batches. Returns {rows, truncated}. */
export async function fetchExportTable(db, table, workspaceId) {
  const rows = [];
  let truncated = false;
  for (let offset = 0; offset < EXPORT_MAX_ROWS_PER_TABLE; offset += EXPORT_BATCH) {
    const { data, error } = await exportTableQuery(db, table, workspaceId)
      .order('created_at', { ascending: true }).range(offset, offset + EXPORT_BATCH - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < EXPORT_BATCH) break;
    if (offset + EXPORT_BATCH >= EXPORT_MAX_ROWS_PER_TABLE) truncated = true;
  }
  return { rows, truncated };
}

/** Pure: from membership rows joined with owner counts, find workspaces
 * where this user is the SOLE owner (account deletion must be refused
 * until ownership is transferred or the workspace deleted). */
export function soleOwnedWorkspaces(rows) {
  return (rows || [])
    .filter((r) => r.role === 'owner' && Number(r.owner_count || 0) <= 1)
    .map((r) => ({ id: r.workspace_id, name: r.workspace_name || null }));
}

/** Pure validation for profile updates (unit-tested). */
export function validateProfileUpdate(body = {}) {
  const payload = {};
  const displayName = optString(body, 'display_name', { max: 120 });
  if (displayName !== undefined) {
    const trimmed = displayName.trim();
    if (!trimmed) throw badRequest('display_name must not be empty');
    payload.display_name = trimmed;
  }
  const avatarUrl = optString(body, 'avatar_url', { max: 2048 });
  if (avatarUrl !== undefined) {
    if (avatarUrl !== '' && !avatarUrl.startsWith('https://')) {
      throw badRequest('avatar_url must be an https URL (or empty to clear)');
    }
    payload.avatar_url = avatarUrl || null;
  }
  if (body.preferences !== undefined) {
    const prefs = body.preferences;
    if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) {
      throw badRequest('preferences must be an object');
    }
    const keys = Object.keys(prefs);
    if (keys.length > 20) throw badRequest('preferences has too many keys (max 20)');
    const clean = {};
    for (const k of keys) {
      if (!/^[a-z][a-z0-9_]{0,39}$/.test(k)) throw badRequest(`invalid preference key: ${k}`);
      const v = prefs[k];
      if (typeof v === 'boolean') clean[k] = v;
      else if (typeof v === 'string' && v.length <= 100) clean[k] = v;
      else throw badRequest(`preference ${k} must be a boolean or short string`);
    }
    payload.preferences = clean;
  }
  return payload;
}

/** GET /api/me — profile + memberships.
 * PUT {display_name?, avatar_url?, preferences?} — update own profile.
 * POST {action:'export'} — full workspace data export (owner/admin).
 * POST {action:'export-profile'} — own profile+memberships export.
 * DELETE {confirm_email} — delete own account (refused while sole owner). */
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

    if (req.method === 'PUT') {
      const { user, db } = await requireUser(req);
      const body = await readBody(req);
      const payload = validateProfileUpdate(body);
      if (!Object.keys(payload).length) throw badRequest('nothing to update: send display_name, avatar_url, or preferences');
      payload.updated_at = new Date().toISOString();
      const { data, error } = await db.from('profiles').update(payload).eq('id', user.id).select().single();
      if (error) throw error;
      await logAudit(req, { actorId: user.id, action: 'profile.updated', targetType: 'profile', targetId: user.id, metadata: { fields: Object.keys(payload).filter((k) => k !== 'updated_at') } });
      return sendJson(res, 200, data);
    }

    if (req.method === 'POST') {
      const body = await readBody(req);
      if (body.action === 'export-profile') {
        const { user, db } = await requireUser(req);
        await enforceRateLimit(req, res, `export-profile:${user.id}`, { limit: 5, windowMs: 3600_000 });
        const [{ data: profile }, { data: memberships }] = await Promise.all([
          db.from('profiles').select('*').eq('id', user.id).maybeSingle(),
          db.from('workspace_members').select('workspace_id, role, created_at, workspace:workspaces(id, name)').eq('user_id', user.id),
        ]);
        await logAudit(req, { actorId: user.id, action: 'profile.exported', targetType: 'profile', targetId: user.id });
        res.setHeader('Content-Disposition', `attachment; filename="resolveai-profile-export-${user.id}.json"`);
        return sendJson(res, 200, { exported_at: new Date().toISOString(), profile: profile || null, memberships: memberships || [] });
      }
      if (body.action === 'export') {
        const ctx = await requireWorkspace(req, { permission: 'export:data' });
        await enforceRateLimit(req, res, `export:${ctx.user.id}`, { limit: 5, windowMs: 3600_000 });
        const db = serviceDb();
        const out = { exported_at: new Date().toISOString(), workspace_id: ctx.workspaceId, tables: {}, truncated: [] };
        for (const t of EXPORT_TABLES) {
          try {
            const { rows, truncated } = await fetchExportTable(db, t, ctx.workspaceId);
            out.tables[t] = rows;
            if (truncated) out.truncated.push(t);
          } catch (e) {
            out.tables[t] = { error: e.message };
          }
        }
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
      // Refuse while the user is the sole owner of any workspace: deleting
      // would strand it ownerless (last-owner guard) or orphan its data.
      // Transfer ownership or delete those workspaces first.
      const { data: owned } = await db.from('workspace_members')
        .select('workspace_id, role, workspace:workspaces(name)').eq('user_id', user.id).eq('role', 'owner');
      const checks = [];
      for (const m of owned || []) {
        const { count } = await db.from('workspace_members').select('user_id', { count: 'exact', head: true })
          .eq('workspace_id', m.workspace_id).eq('role', 'owner');
        checks.push({ workspace_id: m.workspace_id, workspace_name: m.workspace?.name || null, role: 'owner', owner_count: count || 0 });
      }
      const sole = soleOwnedWorkspaces(checks);
      if (sole.length) {
        return sendJson(res, 409, {
          error: {
            code: 'sole_owner_blocked',
            message: 'You are the sole owner of these workspaces. Transfer ownership or delete each workspace before deleting your account.',
            workspaces: sole,
          },
        });
      }
      await logAudit(req, { actorId: user.id, action: 'account.deletion_requested' });
      // auth.admin.deleteUser cascades: profiles (FK CASCADE), then
      // workspace_members (FK CASCADE from profiles). The last-owner guard
      // trigger still protects any workspace we missed above.
      const { error } = await db.auth.admin.deleteUser(user.id);
      if (error) throw new Error(error.message);
      await logAudit(req, { actorId: user.id, action: 'account.deleted' });
      return sendJson(res, 200, { deleted: true });
    }

    return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Method not allowed' } });
  } catch (e) { sendError(res, e); }
}
