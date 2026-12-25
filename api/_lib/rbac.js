// Role-based access control. Single source of truth mirrored in SQL
// (public.has_workspace_permission). Roles: owner > admin > agent/analyst > viewer.
export const ROLES = ['owner', 'admin', 'agent', 'analyst', 'viewer'];

export const PERMISSIONS = {
  'workspace:read': ['owner', 'admin', 'agent', 'analyst', 'viewer'],
  'workspace:update': ['owner', 'admin'],
  'workspace:delete': ['owner'],
  'members:read': ['owner', 'admin', 'agent', 'analyst', 'viewer'],
  'members:manage': ['owner', 'admin'],
  'agents:read': ['owner', 'admin', 'agent', 'analyst', 'viewer'],
  'agents:manage': ['owner', 'admin'],
  'knowledge:read': ['owner', 'admin', 'agent', 'analyst', 'viewer'],
  'knowledge:manage': ['owner', 'admin'],
  'conversations:read': ['owner', 'admin', 'agent', 'analyst', 'viewer'],
  'conversations:reply': ['owner', 'admin', 'agent'],
  'conversations:assign': ['owner', 'admin', 'agent'],
  'conversations:delete': ['owner', 'admin'],
  'tickets:read': ['owner', 'admin', 'agent', 'analyst'],
  'tickets:manage': ['owner', 'admin', 'agent'],
  'analytics:read': ['owner', 'admin', 'analyst'],
  'billing:read': ['owner', 'admin'],
  'billing:manage': ['owner'], // checkout/portal initiation; state changes only via webhook
  'settings:manage': ['owner', 'admin'],
  'widget:manage': ['owner', 'admin'],
  'integrations:manage': ['owner', 'admin'],
  'audit:read': ['owner', 'admin'],
  'export:data': ['owner', 'admin'],
};

export function can(role, permission) {
  if (!role || !PERMISSIONS[permission]) return false;
  return PERMISSIONS[permission].includes(role);
}
export const isWorkspaceRole = (r) => ROLES.includes(r);
