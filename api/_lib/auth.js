import { anonDb, userDb } from './db.js';
import { unauthorized, forbidden, badRequest } from './http.js';
import { can, isWorkspaceRole } from './rbac.js';
import { isUuid } from './validate.js';

/**
 * Pure workspace-selection logic (unit-tested).
 * Rule: a client-supplied workspace id is NEVER trusted — it must match a
 * membership row. If omitted, a single-membership user defaults to it;
 * multi-workspace users must say which workspace they mean.
 * Returns { workspaceId } or throws HttpError.
 */
export function pickWorkspaceId({ headerId, queryId, bodyId, memberships }) {
  const requested = headerId || queryId || bodyId || null;
  if (requested) {
    if (!isUuid(requested)) throw badRequest('workspace_id must be a valid id');
    const hit = (memberships || []).find((m) => m.workspace_id === requested);
    if (!hit) throw forbidden('You are not a member of this workspace');
    return { workspaceId: requested, role: hit.role };
  }
  if (!memberships?.length) throw forbidden('No workspace membership found — create or join a workspace first');
  if (memberships.length === 1) return { workspaceId: memberships[0].workspace_id, role: memberships[0].role };
  throw badRequest('workspace_id is required (you belong to multiple workspaces)');
}

export function bearerToken(req) {
  const h = req.headers.authorization || req.headers.Authorization || '';
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return m ? m[1].trim() : null;
}

/** Verify the Supabase access token with Supabase Auth (server-side). */
export async function verifyUser(req) {
  const token = bearerToken(req);
  if (!token) throw unauthorized();
  const { data, error } = await anonDb().auth.getUser(token);
  if (error || !data?.user) throw unauthorized('Invalid or expired session');
  return { user: data.user, token, db: userDb(token) };
}

export async function listMemberships(db, userId) {
  const { data, error } = await db
    .from('workspace_members').select('workspace_id, role').eq('user_id', userId);
  if (error) {
    // Generic client message: raw PostgREST error text must not leak.
    console.error('[auth] membership load failed', error.message);
    throw forbidden('Could not verify your workspace membership');
  }
  return data || [];
}

/**
 * Full gate for authenticated workspace-scoped endpoints:
 * 1) valid session token  2) workspace membership verified server-side
 * 3) optional RBAC permission check.
 * Returns { user, token, db(user JWT client -> RLS), workspaceId, role }.
 */
export async function requireWorkspace(req, { permission = null } = {}) {
  const { user, token, db } = await verifyUser(req);
  const memberships = await listMemberships(db, user.id);
  const { workspaceId, role } = pickWorkspaceId({
    headerId: req.headers['x-workspace-id'],
    queryId: req.query?.workspace_id,
    bodyId: req.body?.workspace_id,
    memberships,
  });
  if (!isWorkspaceRole(role)) throw forbidden('Invalid workspace role');
  if (permission && !can(role, permission)) {
    throw forbidden(`Role '${role}' may not perform '${permission}'`);
  }
  return { user, token, db, workspaceId, role, memberships };
}

/** Gate for endpoints that only need a valid session (e.g. list my workspaces). */
export async function requireUser(req) {
  return verifyUser(req);
}
