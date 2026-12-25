import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Browser client uses ONLY the anon/publishable key (safe to expose; data
// access is governed by Postgres RLS). The service-role key must never
// appear in frontend code or VITE_ variables.
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(url && anon);
export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url!, anon!, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
  : null;
