import { describe, it, expect } from 'vitest';
import { can, PERMISSIONS } from '../api/_lib/rbac.js';
import { pickWorkspaceId } from '../api/_lib/auth.js';

describe('RBAC matrix', () => {
  it('owner can do everything defined', () => {
    for (const perm of Object.keys(PERMISSIONS)) expect(can('owner', perm), perm).toBe(true);
  });
  it('viewer is read-only', () => {
    expect(can('viewer', 'conversations:read')).toBe(true);
    expect(can('viewer', 'conversations:reply')).toBe(false);
    expect(can('viewer', 'billing:read')).toBe(false);
    expect(can('viewer', 'members:manage')).toBe(false);
    expect(can('viewer', 'knowledge:manage')).toBe(false);
  });
  it('agent can reply and manage tickets but not billing or members', () => {
    expect(can('agent', 'conversations:reply')).toBe(true);
    expect(can('agent', 'tickets:manage')).toBe(true);
    expect(can('agent', 'billing:manage')).toBe(false);
    expect(can('agent', 'members:manage')).toBe(false);
    expect(can('agent', 'analytics:read')).toBe(false);
  });
  it('analyst can read analytics but not reply', () => {
    expect(can('analyst', 'analytics:read')).toBe(true);
    expect(can('analyst', 'conversations:reply')).toBe(false);
  });
  it('unknown role/permission denied', () => {
    expect(can('superuser', 'workspace:read')).toBe(false);
    expect(can('owner', 'everything:delete')).toBe(false);
    expect(can(null, 'workspace:read')).toBe(false);
  });
});

describe('pickWorkspaceId (never trust client-supplied workspace)', () => {
  const memberships = [
    { workspace_id: '11111111-1111-1111-1111-111111111111', role: 'owner' },
    { workspace_id: '22222222-2222-2222-2222-222222222222', role: 'agent' },
  ];
  it('accepts a requested workspace the user belongs to', () => {
    const r = pickWorkspaceId({ headerId: memberships[1].workspace_id, memberships });
    expect(r.workspaceId).toBe(memberships[1].workspace_id);
    expect(r.role).toBe('agent');
  });
  it('rejects a workspace the user does NOT belong to (cross-tenant attempt)', () => {
    expect(() => pickWorkspaceId({ headerId: '99999999-9999-9999-9999-999999999999', memberships })).toThrow();
  });
  it('defaults when the user has exactly one membership', () => {
    const r = pickWorkspaceId({ memberships: [memberships[0]] });
    expect(r.workspaceId).toBe(memberships[0].workspace_id);
  });
  it('requires an explicit workspace when the user has several', () => {
    expect(() => pickWorkspaceId({ memberships })).toThrow(/required/);
  });
  it('rejects users with no memberships', () => {
    expect(() => pickWorkspaceId({ memberships: [] })).toThrow();
  });
  it('rejects malformed ids', () => {
    expect(() => pickWorkspaceId({ headerId: 'not-a-uuid', memberships })).toThrow();
  });
});
