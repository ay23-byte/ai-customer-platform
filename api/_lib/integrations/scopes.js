// REST API key scopes (TASK 05.3). Keys are workspace-scoped and carry an
// explicit, least-privilege scope set; there is deliberately NO admin,
// billing, member-management, workspace-deletion or key-management scope —
// integration keys can never administer the workspace.
export const API_SCOPES = [
  'agents:read',
  'conversations:read',
  'conversations:write',
  'messages:write',
  'tickets:read',
  'tickets:write',
  'knowledge:read',
  'metrics:read',
];

export const hasScope = (keyRow, scope) => Array.isArray(keyRow?.scopes) && keyRow.scopes.includes(scope);

/** Validate/normalize a requested scope list (throws via badRequest upstream
 * when given a non-array; unknown scopes are rejected, never silently kept). */
export function normalizeScopes(input) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) return null;
  const clean = [...new Set(input.map((s) => String(s).trim()).filter(Boolean))];
  if (clean.length > API_SCOPES.length) return null;
  if (clean.some((s) => !API_SCOPES.includes(s))) return null;
  return clean;
}
