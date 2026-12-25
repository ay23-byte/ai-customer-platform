import { createClient } from '@supabase/supabase-js';
import { supabaseUrl, supabaseAnonKey, supabaseServiceKey, isDbConfigured, isServiceConfigured } from './env.js';
import { notConfigured } from './http.js';

let serviceClient = null;

/** Service-role client. Bypasses RLS — server-side only, narrowly scoped
 * operations (webhooks, usage recording, widget/public lookups, chat
 * persistence after authorization). Never expose to the browser. */
export function serviceDb() {
  if (!isServiceConfigured()) throw notConfigured('database (SUPABASE_SERVICE_ROLE_KEY)');
  serviceClient ??= createClient(supabaseUrl(), supabaseServiceKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return serviceClient;
}

/** Per-user client carrying the caller's JWT, so Postgres RLS applies in
 * addition to our application-level membership checks (defence in depth). */
export function userDb(token) {
  if (!isDbConfigured()) throw notConfigured('database (SUPABASE_URL / SUPABASE_ANON_KEY)');
  return createClient(supabaseUrl(), supabaseAnonKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

/** Anon client (no user JWT) — used only to validate tokens. */
export function anonDb() {
  if (!isDbConfigured()) throw notConfigured('database (SUPABASE_URL / SUPABASE_ANON_KEY)');
  return createClient(supabaseUrl(), supabaseAnonKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
