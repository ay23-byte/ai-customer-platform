import { serviceDb } from './db.js';
import { isServiceConfigured } from './env.js';
import { clientIp } from './http.js';
import { createHash } from 'node:crypto';

/** Best-effort audit log. Metadata must never contain message bodies,
 * secrets, tokens or payment data — log ids and enum outcomes only. */
export async function logAudit(req, { workspaceId = null, actorId = null, action, targetType = null, targetId = null, metadata = {} }) {
  if (!isServiceConfigured()) return false;
  try {
    const ipHash = req ? createHash('sha256').update(clientIp(req)).digest('hex').slice(0, 16) : null;
    await serviceDb().from('audit_logs').insert({
      workspace_id: workspaceId, actor_id: actorId, action, target_type: targetType,
      target_id: targetId ? String(targetId) : null, ip_hash: ipHash, metadata,
    });
    return true;
  } catch (e) {
    console.warn('[audit] failed to write audit log', e?.message);
    return false;
  }
}
