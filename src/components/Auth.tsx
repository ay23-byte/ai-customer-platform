import { useState } from 'react';
import { MessageSquare, Mail, Lock, User, AlertTriangle, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../lib/auth-state';

type Mode = 'login' | 'signup' | 'reset' | 'update-password';

export default function Auth() {
  const auth = useAuth();
  const params = new URLSearchParams(window.location.search);
  const [mode, setMode] = useState<Mode>(params.get('reset') === '1' ? 'update-password' : 'login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [error, setError] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [notice, setNotice] = useState('');

  const run = async (fn: () => Promise<void>, ok?: string) => {
    setBusy(true); setError(''); setNotice(''); setUnconfirmed(false);
    try { await fn(); if (ok) setNotice(ok); }
    catch (e: any) {
      setError(e?.message || 'Something went wrong');
      if (e?.code === 'email_not_confirmed') setUnconfirmed(true);
    }
    finally { setBusy(false); }
  };

  if (!auth.configured) {
    return (
      <div className="min-h-screen grid place-items-center bg-[#0b0618] text-white p-6">
        <div className="max-w-lg w-full bg-white/5 ring-1 ring-white/10 rounded-3xl p-8">
          <div className="flex items-center gap-3"><div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 grid place-items-center"><MessageSquare size={20} /></div><div className="font-display font-bold text-xl">ResolveAI</div></div>
          <div className="mt-6 flex gap-2 text-amber-300 text-sm font-semibold"><AlertTriangle size={18} /> Authentication is not configured</div>
          <p className="text-white/60 text-sm mt-3 leading-relaxed">This deployment has no <code className="text-white/80">VITE_SUPABASE_URL</code> / <code className="text-white/80">VITE_SUPABASE_ANON_KEY</code>, so sign-in is disabled rather than faked. Create a Supabase project, apply <code className="text-white/80">supabase/migrations/</code>, set the variables from <code className="text-white/80">.env.example</code>, and reload. See <code className="text-white/80">docs/DEPLOYMENT_GUIDE.md</code>.</p>
          <a href="?preview=demo" className="inline-block mt-6 text-sm font-semibold text-violet-300 hover:underline">Explore sample workspace</a>
        </div>
      </div>
    );
  }

  const field = "w-full bg-white/5 ring-1 ring-white/15 rounded-xl pl-10 pr-3 py-2.5 text-sm outline-none focus:ring-violet-400 placeholder:text-white/30";

  return (
    <div className="min-h-screen grid lg:grid-cols-2 bg-[#0b0618] text-white">
      <div className="hidden lg:flex flex-col justify-between p-12 bg-gradient-to-br from-violet-800/40 via-[#150a2e] to-black">
        <div className="flex items-center gap-3"><div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 grid place-items-center"><MessageSquare size={20} /></div><div><div className="font-display font-bold text-lg leading-none">ResolveAI</div><div className="text-[11px] text-white/50">AI Customer Support Platform</div></div></div>
        <div>
          <h1 className="font-display text-4xl font-bold leading-tight">Support that answers from <span className="text-fuchsia-300">your knowledge</span> — and knows when to bring in a human.</h1>
          <p className="text-white/60 mt-4 max-w-md">Create a workspace, add an AI agent, upload your business knowledge. Every conversation is tenant-isolated, grounded in your sources, and escalated to your team when it should be.</p>
        </div>
        <p className="text-white/40 text-xs">Demo · sandbox · production environments are configured separately via environment variables. This screen never uses demo credentials.</p>
      </div>

      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-md">
          <div className="lg:hidden flex items-center gap-3 mb-8"><div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 grid place-items-center"><MessageSquare size={20} /></div><div className="font-display font-bold text-lg">ResolveAI</div></div>
          <h2 className="font-display text-2xl font-bold">{mode === 'login' ? 'Welcome back' : mode === 'signup' ? 'Create your account' : mode === 'reset' ? 'Reset your password' : 'Set a new password'}</h2>
          <p className="text-white/50 text-sm mt-1">{mode === 'login' ? 'Sign in to your workspace.' : mode === 'signup' ? 'Start with a free trial workspace — no card required.' : 'We\'ll email you a secure reset link.'}</p>

          {error && <div role="alert" className="mt-4 bg-rose-500/15 ring-1 ring-rose-400/40 text-rose-200 rounded-xl px-3 py-2.5 text-sm flex gap-2"><AlertTriangle size={16} className="shrink-0 mt-0.5" /><span>{error}{unconfirmed && email && <> <button type='button' disabled={busy} onClick={() => run(() => auth.resendConfirmation(email), 'Confirmation email re-sent — check your inbox.')} className='underline font-bold disabled:opacity-50'>Resend confirmation email</button></>}</span></div>}
          {notice && <div role="status" className="mt-4 bg-emerald-500/15 ring-1 ring-emerald-400/40 text-emerald-200 rounded-xl px-3 py-2.5 text-sm flex gap-2"><CheckCircle2 size={16} className="shrink-0 mt-0.5" />{notice}</div>}

          <form className="mt-6 space-y-3" onSubmit={(e) => {
            e.preventDefault();
            if (mode === 'login') void run(() => auth.signIn(email, password));
            else if (mode === 'signup') void run(async () => { const r = await auth.signUp(email, password, name); if (r.needsEmailConfirm) { setNotice('Account created — check your inbox to verify your email, then sign in.'); setMode('login'); } }, 'Welcome to ResolveAI');
            else if (mode === 'reset') void run(() => auth.resetPassword(email), 'If an account exists for that email, a reset link is on its way.');
            else void run(async () => {
              await auth.updatePassword(password);
              // End the recovery session so the login screen (not the
              // dashboard) is shown with the new credentials.
              await auth.signOut();
              window.history.replaceState({}, '', window.location.pathname);
              setMode('login');
            }, 'Password updated — sign in with your new password.');
          }}>
            {mode === 'signup' && (
              <label className="block"><span className="sr-only">Your name</span><div className="relative"><User size={16} className="absolute left-3 top-3 text-white/40" /><input aria-label="Your name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" className={field} /></div></label>
            )}
            {mode !== 'update-password' && (
              <label className="block"><span className="sr-only">Email</span><div className="relative"><Mail size={16} className="absolute left-3 top-3 text-white/40" /><input aria-label="Email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" className={field} /></div></label>
            )}
            {mode !== 'reset' && (
              <label className="block"><span className="sr-only">Password</span><div className="relative"><Lock size={16} className="absolute left-3 top-3 text-white/40" /><input aria-label="Password" type={showPw ? 'text' : 'password'} required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password (8+ characters)" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} className={field + ' pr-11'} /><button type="button" onClick={() => setShowPw(!showPw)} aria-label={showPw ? 'Hide password' : 'Show password'} aria-pressed={showPw} className="absolute right-2.5 top-2.5 text-white/40 hover:text-white">{showPw ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></label>
            )}
            <button disabled={busy} className="w-full bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white font-bold py-2.5 rounded-xl text-sm">{busy ? 'Working…' : mode === 'login' ? 'Sign in' : mode === 'signup' ? 'Create account' : mode === 'reset' ? 'Send reset link' : 'Update password'}</button>
          </form>

          {mode === 'login' && (
            <>
              <button onClick={() => run(() => auth.signInGoogle())} className="w-full mt-3 bg-white/5 ring-1 ring-white/15 hover:bg-white/10 font-bold py-2.5 rounded-xl text-sm">Continue with Google</button>
              <div className="flex justify-between text-sm mt-4">
                <button className="text-violet-300 hover:underline" onClick={() => { setMode('reset'); setError(''); }}>Forgot password?</button>
                <span className="text-white/50">New here? <button className="text-violet-300 hover:underline font-semibold" onClick={() => setMode('signup')}>Create account</button></span>
              </div>
            </>
          )}
          {mode === 'login' && <a href="?preview=demo" className="inline-block mt-6 text-sm font-semibold text-violet-300 hover:underline">Explore sample workspace</a>}
          {mode === 'signup' && <p className="text-sm text-white/50 mt-4">Already have an account? <button className="text-violet-300 hover:underline font-semibold" onClick={() => setMode('login')}>Sign in</button></p>}
          {mode === 'reset' && <p className="text-sm text-white/50 mt-4"><button className="text-violet-300 hover:underline font-semibold" onClick={() => setMode('login')}>Back to sign in</button></p>}
        </div>
      </div>
    </div>
  );
}
