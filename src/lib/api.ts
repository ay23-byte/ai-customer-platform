import { supabase } from './supabase';

export class ApiError extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) {
    super(message); this.status = status; this.code = code;
  }
}

const WORKSPACE_KEY = 'resolveai.workspace_id';
export function getWorkspaceId() { return localStorage.getItem(WORKSPACE_KEY) || ''; }
export function setWorkspaceId(id: string) {
  if (id) localStorage.setItem(WORKSPACE_KEY, id); else localStorage.removeItem(WORKSPACE_KEY);
}

async function authHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  const ws = getWorkspaceId();
  if (ws) headers['X-Workspace-Id'] = ws;
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

/** Drop-in fetch replacement for legacy components: attaches the session
 * token + verified workspace header, returns a standard Response. */
export async function apiFetch(path: string, opts: RequestInit = {}): Promise<Response> {
  const headers = new Headers(opts.headers || undefined);
  const extra = await authHeaders();
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  if (opts.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const res = await fetch(path, { ...opts, headers });
  if (res.status === 401) {
    // Session expired/invalid — let the auth layer re-render the login screen.
    window.dispatchEvent(new CustomEvent('resolveai:session-expired'));
  }
  return res;
}

/** Preferred API: parses JSON, throws ApiError with the server's sanitized
 * {error:{code,message}} payload. */
export async function apiJson<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await apiFetch(path, {
    method: opts.method || 'GET',
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, data?.error?.code || 'request_failed', data?.error?.message || `Request failed (${res.status})`);
  }
  return data as T;
}
export const asArray = (d: any): any[] => (Array.isArray(d) ? d : Array.isArray(d?.items) ? d.items : []);
