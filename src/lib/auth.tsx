import { useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured } from './supabase';
import { AuthContext, type AuthCtx } from './auth-state';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(isSupabaseConfigured);

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setLoading(false); });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => { setSession(s); setLoading(false); });
    const onExpired = () => { if (supabase) supabase.auth.signOut().finally(() => setSession(null)); };
    window.addEventListener('resolveai:session-expired', onExpired);
    return () => { sub.subscription.unsubscribe(); window.removeEventListener('resolveai:session-expired', onExpired); };
  }, []);

  const value: AuthCtx = {
    configured: isSupabaseConfigured,
    user: session?.user ?? null,
    session,
    loading,
    async signIn(email, password) {
      if (!supabase) throw new Error('Supabase is not configured');
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
    },
    async signUp(email, password, displayName) {
      if (!supabase) throw new Error('Supabase is not configured');
      const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { display_name: displayName || '' }, emailRedirectTo: window.location.origin } });
      if (error) throw error;
      return { needsEmailConfirm: !data.session };
    },
    async signInGoogle() {
      if (!supabase) throw new Error('Supabase is not configured');
      const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } });
      if (error) throw error;
    },
    async signOut() { if (supabase) await supabase.auth.signOut(); setSession(null); },
    async resetPassword(email) {
      if (!supabase) throw new Error('Supabase is not configured');
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/?reset=1` });
      if (error) throw error;
    },
    async updatePassword(password) {
      if (!supabase) throw new Error('Supabase is not configured');
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
