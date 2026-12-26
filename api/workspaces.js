import { createHash, randomBytes } from 'node:crypto';
import { handleCors, sendJson, sendError, readBody, requireMethod } from './_lib/http.js';
import { enforceRateLimit } from './_lib/ratelimit.js';
import { requireUser, requireWorkspace } from './_lib/auth.js';
import { badRequest, forbidden, notFound } from './_lib/http.js';
import { reqString, optString, optEnum, reqEmail, reqUuid } from './_lib/validate.js';
import { logAudit } from './_lib/audit.js';
import { ROLES } from './_lib/rbac.js';

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

async function listMine(req, res) {
  const { user, db } = await requireUser(req);
  const { data: memberships, error } = await db.from('workspace_members')
    .select('role, workspace:workspaces(*)').eq('user_id', user.id).order('created_at', { ascending: true });
  if (error) throw error;
  const includeArchived = String(req.query?.include_archived || '') === '1';
  const rows = (memberships || [])
    .filter((m) => m.workspace && (includeArchived || !m.workspace.deleted_at))
    .map((m) => ({ ...m.workspace, role: m.role }));
  sendJson(res, 200, rows);
}

async function create(req, res) {
  const { user, db } = await requireUser(req);
  const body = await readBody(req);
  const name = reqString(body, 'name', { max: 120 });
  // SECURITY DEFINER rpc creates workspace + owner membership + trial
  // subscription + default bot settings + widget config atomically.
  const { data, error } = await db.rpc('create_workspace', { p_name: name });
  if (error) throw new Error(error.message);
  await logAudit(req, { workspaceId: data.id, actorId: user.id, action: 'workspace.created', targetType: 'workspace', targetId: data.id });
  sendJson(res, 201, data);
}

async function updateWorkspace(req, res) {
  const ctx = await requireWorkspace(req, { permission: 'workspace:update' });
  const body = await readBody(req);
  const payload = {};
  const name = optString(body, 'name', { max: 120 }); if (name !== undefined) payload.name = name;
  payload.updated_at = new Date().toISOString();
  const { data, error } = await ctx.db.from('workspaces').update(payload).eq('id', ctx.workspaceId).select().single();
  if (error) throw error;
  await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'workspace.updated', targetType: 'workspace', targetId: ctx.workspaceId });
  sendJson(res, 200, data);
}

async function deleteWorkspace(req, res) {
  const ctx = await requireWorkspace(req, { permission: 'workspace:delete' });
  const body = await readBody(req).catch(() => ({}));
  // Explicit confirmation is mandatory: the exact workspace name must be
  // echoed back. (Previously the check only ran when a value was sent.)
  const { data: ws } = await ctx.db.from('workspaces').select('name').eq('id', ctx.workspaceId).maybeSingle();
  if (!ws) throw notFound('Workspace not found');
  if (!body.confirm_name || body.confirm_name !== ws.name) {
    throw badRequest('confirm_name must exactly match the workspace name to delete it');
  }
  await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'workspace.deleted', targetType: 'workspace', targetId: ctx.workspaceId });
  const { error } = await ctx.db.from('workspaces').delete().eq('id', ctx.workspaceId);
  if (error) throw error;
  sendJson(res, 200, { deleted: true });
}

async function listMembers(req, res) {
  const ctx = await requireWorkspace(req, { permission: 'members:read' });
  const { data, error } = await ctx.db.from('workspace_members')
    .select('*, profile:profiles!workspace_members_user_id_fkey(id, email, display_name)').eq('workspace_id', ctx.workspaceId).order('created_at');
  if (error) throw error;
  sendJson(res, 200, data || []);
}

async function invite(req, res) {
  const ctx = await requireWorkspace(req, { permission: 'members:manage' });
  await enforceRateLimit(req, res, `invite:${ctx.user.id}`, { limit: 20, windowMs: 3600_000 });
  const body = await readBody(req);
  const email = reqEmail(body);
  const role = optEnum(body, 'role', ROLES.filter((r) => r !== 'owner'), { fallback: 'agent' });
  const token = randomBytes(24).toString('hex');
  const expires = new Date(Date.now() + 7 * 24 * 3600_000).toISOString();
  const insertInvite = () => ctx.db.from('workspace_invites').insert({
    workspace_id: ctx.workspaceId, email, role,
    token_hash: sha256(token), expires_at: expires, created_by: ctx.user.id,
  }).select('id, email, role, expires_at').single();
  let { data, error } = await insertInvite();
  let replacedPending = false;
  if (error && /invites_pending_uniq|duplicate key/i.test(error.message || '')) {
    // A pending invite for this email already exists (DB partial-unique
    // index is the backstop): cancel it and issue a fresh token instead
    // of leaving two live tokens for the same person.
    const nowIso = new Date().toISOString();
    const { data: pend } = await ctx.db.from('workspace_invites').select('id')
      .eq('workspace_id', ctx.workspaceId).ilike('email', email)
      .is('accepted_at', null).is('cancelled_at', null);
    for (const row of pend || []) {
      await ctx.db.from('workspace_invites').update({ cancelled_at: nowIso }).eq('id', row.id);
      replacedPending = true;
    }
    ({ data, error } = await insertInvite());
  }
  if (error) throw error;
  await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'member.invited', targetType: 'workspace_invite', targetId: data.id, metadata: { role, replaced_pending: replacedPending } });
  // Email delivery depends on the project's SMTP settings (Supabase Auth /
  // transactional provider). The invite row is created and the token is
  // returned to the inviting admin so it can be delivered out-of-band;
  // we never claim an email was sent unless SMTP confirms it.
  sendJson(res, 201, { ...data, invite_token: token, email_status: 'not_sent_configure_smtp' });
}

async function acceptInvite(req, res) {
  const { user, db } = await requireUser(req);
  const body = await readBody(req);
  const token = reqString(body, 'token', { max: 200 });
  const { data, error } = await db.rpc('accept_workspace_invite', { p_token_hash: sha256(token) });
  if (error) {
    // Generic client text (no raw RPC/Postgres leakage); detailed reason server-side.
    console.error('[workspaces] accept invite failed', error.message);
    throw badRequest(/expired/i.test(error.message || '') ? 'This invite has expired — ask for a new one' : 'Invalid or already-used invite');
  }
  await logAudit(req, { workspaceId: data?.workspace_id, actorId: user.id, action: 'member.joined_via_invite', targetType: 'workspace', targetId: data?.workspace_id });
  sendJson(res, 200, data);
}

async function updateMemberRole(req, res) {
  const ctx = await requireWorkspace(req, { permission: 'members:manage' });
  const body = await readBody(req);
  const targetUserId = reqUuid(body, 'user_id');
  const role = optEnum(body, 'role', ROLES);
  if (!role) throw badRequest('role is required');
  if (role === 'owner' && ctx.role !== 'owner') throw forbidden('Only the owner can grant ownership');
  const { data: target } = await ctx.db.from('workspace_members').select('*')
    .eq('workspace_id', ctx.workspaceId).eq('user_id', targetUserId).maybeSingle();
  if (!target) throw notFound('Member not found');
  if (target.role === 'owner' && role !== 'owner') {
    const { count } = await ctx.db.from('workspace_members').select('id', { count: 'exact', head: true })
      .eq('workspace_id', ctx.workspaceId).eq('role', 'owner');
    if ((count || 0) <= 1) throw badRequest('Cannot demote the last owner of a workspace');
  }
  const { data, error } = await ctx.db.from('workspace_members').update({ role })
    .eq('workspace_id', ctx.workspaceId).eq('user_id', targetUserId).select().single();
  if (error) throw error;
  await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'member.role_changed', targetType: 'workspace_member', targetId: targetUserId, metadata: { from: target.role, to: role } });
  sendJson(res, 200, data);
}

async function removeMember(req, res) {
  const ctx = await requireWorkspace(req, { permission: 'members:manage' });
  const body = await readBody(req);
  const targetUserId = reqUuid(body, 'user_id');
  const { data: target } = await ctx.db.from('workspace_members').select('*')
    .eq('workspace_id', ctx.workspaceId).eq('user_id', targetUserId).maybeSingle();
  if (!target) throw notFound('Member not found');
  if (target.role === 'owner') {
    const { count } = await ctx.db.from('workspace_members').select('id', { count: 'exact', head: true })
      .eq('workspace_id', ctx.workspaceId).eq('role', 'owner');
    if ((count || 0) <= 1) throw badRequest('Cannot remove the last owner of a workspace');
  }
  const { error } = await ctx.db.from('workspace_members').delete()
    .eq('workspace_id', ctx.workspaceId).eq('user_id', targetUserId);
  if (error) throw error;
  await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'member.removed', targetType: 'workspace_member', targetId: targetUserId });
  sendJson(res, 200, { removed: true });
}

async function listInvites(req, res) {
  const ctx = await requireWorkspace(req, { permission: 'members:manage' });
  const { data, error } = await ctx.db.from('workspace_invites')
    .select('id, email, role, expires_at, accepted_at, cancelled_at, created_at, created_by')
    .eq('workspace_id', ctx.workspaceId).order('created_at', { ascending: false }).limit(100);
  if (error) throw error;
  const now = Date.now();
  sendJson(res, 200, (data || []).map((i) => ({
    ...i,
    status: i.accepted_at ? 'accepted' : i.cancelled_at ? 'cancelled' : new Date(i.expires_at).getTime() < now ? 'expired' : 'pending',
  })));
}

async function cancelInvite(req, res) {
  const ctx = await requireWorkspace(req, { permission: 'members:manage' });
  const body = await readBody(req);
  const id = reqUuid(body, 'id');
  const { data, error } = await ctx.db.from('workspace_invites')
    .update({ cancelled_at: new Date().toISOString() })
    .eq('id', id).eq('workspace_id', ctx.workspaceId).is('accepted_at', null).is('cancelled_at', null)
    .select('id').maybeSingle();
  if (error) throw error;
  if (!data) throw notFound('Pending invite not found');
  await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'member.invite_cancelled', targetType: 'workspace_invite', targetId: id });
  sendJson(res, 200, { cancelled: true });
}

/** Atomic ownership transfer via SECURITY DEFINER RPC (promote-then-demote
 * + owner_id + audit row in one transaction). Owner-only: gated here by
 * the owner-only 'workspace:delete' permission and re-checked in SQL. */
async function transferOwnership(req, res) {
  const ctx = await requireWorkspace(req, { permission: 'workspace:delete' });
  const body = await readBody(req);
  const targetUserId = reqUuid(body, 'user_id');
  const { data, error } = await ctx.db.rpc('transfer_workspace_ownership', {
    p_workspace_id: ctx.workspaceId, p_new_owner_id: targetUserId,
  });
  if (error) {
    console.error('[workspaces] ownership transfer failed', error.message);
    throw badRequest('Ownership transfer failed — the target must be a workspace member and you must be the owner');
  }
  sendJson(res, 200, data);
}

/** Self-service exit. Any member may leave; the last-owner guard trigger
 * (and the RPC) refuse to strand the workspace. */
async function leaveWorkspace(req, res) {
  const ctx = await requireWorkspace(req);
  const { error } = await ctx.db.rpc('leave_workspace', { p_workspace_id: ctx.workspaceId });
  if (error) {
    console.error('[workspaces] leave failed', error.message);
    throw badRequest(/last owner/i.test(error.message || '') ? 'You are the last owner — transfer ownership or delete the workspace before leaving' : 'Could not leave workspace');
  }
  sendJson(res, 200, { left: true });
}

async function archiveWorkspace(req, res, archive) {
  const ctx = await requireWorkspace(req, { permission: 'workspace:update' });
  const payload = archive
    ? { deleted_at: new Date().toISOString() }
    : { deleted_at: null };
  const { data, error } = await ctx.db.from('workspaces').update(payload)
    .eq('id', ctx.workspaceId).select().single();
  if (error) throw error;
  await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: archive ? 'workspace.archived' : 'workspace.restored', targetType: 'workspace', targetId: ctx.workspaceId });
  sendJson(res, 200, data);
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    const action = req.query?.action || '';
    if (req.method === 'GET' && action === 'members') return await listMembers(req, res);
    if (req.method === 'GET' && action === 'invites') return await listInvites(req, res);
    if (req.method === 'GET') return await listMine(req, res);
    if (req.method === 'POST' && action === 'accept-invite') return await acceptInvite(req, res);
    if (req.method === 'POST' && action === 'invite') return await invite(req, res);
    if (req.method === 'POST' && action === 'invite-cancel') return await cancelInvite(req, res);
    if (req.method === 'POST' && action === 'transfer-ownership') return await transferOwnership(req, res);
    if (req.method === 'POST' && action === 'leave') return await leaveWorkspace(req, res);
    if (req.method === 'POST' && action === 'archive') return await archiveWorkspace(req, res, true);
    if (req.method === 'POST' && action === 'restore') return await archiveWorkspace(req, res, false);
    if (req.method === 'POST') return await create(req, res);
    if (req.method === 'PUT' && action === 'member') return await updateMemberRole(req, res);
    if (req.method === 'PUT') return await updateWorkspace(req, res);
    if (req.method === 'DELETE' && action === 'member') return await removeMember(req, res);
    if (req.method === 'DELETE') return await deleteWorkspace(req, res);
    requireMethod(req, 'GET', 'POST', 'PUT', 'DELETE');
  } catch (e) { sendError(res, e); }
}
