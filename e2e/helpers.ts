/**
 * Shared helpers for the FINAL-006 staging E2E suite.
 * All credentials come from the environment; nothing is hard-coded.
 */

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required E2E env var ${name} — see e2e/README.md`);
  return v;
}

export const e2eUser = () => ({
  email: requireEnv('E2E_USER_EMAIL'),
  password: requireEnv('E2E_USER_PASSWORD'),
});

export const e2eUser2 = () => ({
  email: requireEnv('E2E_USER2_EMAIL'),
  password: requireEnv('E2E_USER2_PASSWORD'),
});

/**
 * Mint a Supabase access token for a disposable staging account via the
 * Auth REST API (password grant). Used only for API-level isolation checks;
 * UI tests sign in through the real login form instead.
 */
export async function supabaseToken(email: string, password: string): Promise<string> {
  const url = requireEnv('E2E_SUPABASE_URL').replace(/\/$/, '');
  const anonKey = requireEnv('E2E_SUPABASE_ANON_KEY');
  const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`Supabase token request failed (${res.status}) for ${email}`);
  const body = (await res.json()) as { access_token?: string };
  if (!body.access_token) throw new Error('Supabase token response had no access_token');
  return body.access_token;
}

export async function apiGet(token: string, path: string, workspaceId?: string) {
  const base = requireEnv('E2E_BASE_URL').replace(/\/$/, '');
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (workspaceId) headers['X-Workspace-Id'] = workspaceId;
  return fetch(`${base}${path}`, { headers });
}

export async function apiPost(token: string, path: string, payload: unknown, workspaceId?: string) {
  const base = requireEnv('E2E_BASE_URL').replace(/\/$/, '');
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
  if (workspaceId) headers['X-Workspace-Id'] = workspaceId;
  return fetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(payload) });
}

/** Create a workspace as `token`'s user and return its id (shape-tolerant). */
export async function createWorkspace(token: string, name: string): Promise<string> {
  const res = await apiPost(token, '/api/workspaces', { name });
  const body = (await res.json().catch(() => ({}))) as any;
  const id = body?.workspace?.id ?? body?.id ?? body?.data?.id;
  if (id) return id;
  const listRes = await apiGet(token, '/api/workspaces');
  const list = (await listRes.json().catch(() => ({}))) as any;
  const rows = list.workspaces ?? list.data ?? list ?? [];
  const found = Array.isArray(rows) ? rows.find((w: any) => w?.name === name) : undefined;
  if (!found?.id) throw new Error(`Could not create/find workspace "${name}" (status ${res.status})`);
  return found.id;
}
