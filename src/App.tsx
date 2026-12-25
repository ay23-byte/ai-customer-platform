import { useCallback, useEffect, useMemo, useState } from 'react';
import { LayoutDashboard, BookOpen, Inbox, Bot, BarChart3, CreditCard, Users, Settings, MessageSquare, Sparkles, Search, Menu, X, Ticket, Code2, Globe, ShieldCheck, LogOut, LifeBuoy } from 'lucide-react';
import Dashboard from './components/Dashboard';
import Knowledge from './components/Knowledge';
import InboxView from './components/Inbox';
import Playground from './components/Playground';
import Analytics from './components/Analytics';
import Billing from './components/Billing';
import Tickets from './components/Tickets';
import WidgetSettings from './components/WidgetSettings';
import Integrations from './components/Integrations';
import AccountSecurity from './components/AccountSecurity';
import Auth from './components/Auth';
import Onboarding from './components/Onboarding';
import { Team, Settings as SettingsView } from './components/TeamSettings';
import { AuthProvider } from './lib/auth';
import { useAuth } from './lib/auth-state';
import { apiFetch, apiJson, getWorkspaceId, setWorkspaceId } from './lib/api';

type View = 'dashboard' | 'agents' | 'knowledge' | 'inbox' | 'tickets' | 'playground' | 'analytics' | 'billing' | 'team' | 'settings' | 'widget' | 'integrations' | 'account';

const NAV: { id: View; label: string; icon: any }[] = [
  { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
  { id: 'agents', label: 'AI Agents', icon: Bot },
  { id: 'knowledge', label: 'Knowledge Base', icon: BookOpen },
  { id: 'playground', label: 'Chatbot Playground', icon: Bot },
  { id: 'inbox', label: 'Inbox & Escalations', icon: Inbox },
  { id: 'tickets', label: 'Tickets', icon: Ticket },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'team', label: 'Support Team', icon: Users },
  { id: 'widget', label: 'Widget', icon: Code2 },
  { id: 'integrations', label: 'Integrations', icon: Globe },
  { id: 'billing', label: 'Billing & Usage', icon: CreditCard },
  { id: 'settings', label: 'Bot Settings', icon: Settings },
  { id: 'account', label: 'Profile & Security', icon: ShieldCheck },
];

function Shell() {
  const auth = useAuth();
  const [view, setView] = useState<View>((() => {
    const v = new URLSearchParams(window.location.search).get('view');
    return (NAV.some((n) => n.id === v) ? v : 'dashboard') as View;
  })());
  const [mobile, setMobile] = useState(false);
  const [workspaces, setWorkspaces] = useState<any[]>([]);
  const [loadingWs, setLoadingWs] = useState(true);
  const [esc, setEsc] = useState(0);

  const applyWorkspaces = useCallback((list: any) => {
    const arr = Array.isArray(list) ? list : [];
    setWorkspaces(arr);
    if (arr.length && !arr.some((w: any) => w.id === getWorkspaceId())) setWorkspaceId(arr[0].id);
    if (!arr.length) setWorkspaceId('');
  }, []);

  useEffect(() => {
    let live = true;
    apiJson<any[]>('/api/workspaces')
      .then((list) => { if (live) applyWorkspaces(list); })
      .catch(() => { if (live) setWorkspaces([]); })
      .finally(() => { if (live) setLoadingWs(false); });
    return () => { live = false; };
  }, [applyWorkspaces, auth.user?.id]);

  const reloadWorkspaces = useCallback(async () => {
    try { applyWorkspaces(await apiJson<any[]>('/api/workspaces')); } catch { setWorkspaces([]); }
    finally { setLoadingWs(false); }
  }, [applyWorkspaces]);
  useEffect(() => {
    if (!getWorkspaceId()) return;
    apiFetch('/api/stats').then((r) => r.json()).then((d) => setEsc(d?.escalated || 0)).catch(() => {});
  }, [view, workspaces]);

  const current = useMemo(() => workspaces.find((w) => w.id === getWorkspaceId()) || workspaces[0], [workspaces]);
  const initials = (auth.user?.email || '?').split('@')[0].slice(0, 2).toUpperCase();

  const sidebarContent = () => (
    <div className='flex flex-col h-full'>
      <div className='flex items-center gap-3 px-2'>
        <div className='w-10 h-10 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 grid place-items-center shadow-lg shadow-violet-900/50'><MessageSquare size={20} /></div>
        <div><div className='font-display font-bold leading-none text-lg'>ResolveAI</div><div className='text-[11px] text-white/50'>AI Support OS</div></div>
      </div>
      <div className='mt-6 bg-white/5 ring-1 ring-white/10 rounded-2xl p-3'>
        <div className='text-[11px] text-white/40 font-bold'>WORKSPACE</div>
        {workspaces.length > 1 ? (
          <select aria-label='Switch workspace' value={current?.id || ''} onChange={(e) => { setWorkspaceId(e.target.value); window.location.reload(); }} className='w-full bg-transparent font-bold text-sm mt-0.5 outline-none [&>option]:text-slate-900'>
            {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        ) : <div className='font-bold text-sm mt-0.5'>{current?.name || '—'}</div>}
        <div className='text-xs text-white/50'>{current ? `${current.role} role` : ''}</div>
      </div>
      <nav className='mt-5 space-y-1 flex-1 overflow-y-auto min-h-0 no-scrollbar' aria-label='Main'>
        {NAV.map((n) => {
          const active = view === n.id;
          return (
            <button key={n.id} onClick={() => { setView(n.id); setMobile(false); }} className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${active ? 'bg-gradient-to-r from-violet-600 to-purple-600 text-white shadow-lg shadow-violet-950/40' : 'text-white/65 hover:bg-white/5 hover:text-white'}`}>
              <n.icon size={18} />{n.label}
              {n.id === 'inbox' && esc > 0 && <span className='ml-auto bg-rose-500 text-white text-[10px] px-2 py-0.5 rounded-full font-bold'>{esc} escalated</span>}
            </button>
          );
        })}
      </nav>
      <div className='mt-3 shrink-0 bg-gradient-to-br from-violet-600/30 to-fuchsia-600/20 ring-1 ring-white/10 rounded-2xl p-4'>
        <div className='flex gap-2 font-bold text-sm'><Sparkles className='text-amber-300' size={17} /> Embed your agent</div>
        <p className='text-xs text-white/60 mt-1'>Add the widget snippet to your site; conversations land here automatically.</p>
        <button onClick={() => { setView('widget'); setMobile(false); }} className='mt-3 w-full bg-white text-slate-950 text-xs font-bold py-2 rounded-lg'>Get install snippet</button>
      </div>
      <div className='flex items-center gap-3 px-2 pt-4'>
        <div className='w-9 h-9 rounded-full bg-amber-400 text-slate-950 grid place-items-center text-xs font-bold' aria-hidden='true'>{initials}</div>
        <div className='text-sm min-w-0 flex-1'><div className='font-bold leading-none truncate'>{auth.user?.user_metadata?.display_name || auth.user?.email}</div><div className='text-white/40 text-xs mt-1 capitalize'>{current?.role || ''} member</div></div>
        <button onClick={() => auth.signOut()} aria-label='Sign out' className='text-white/50 hover:text-white p-1.5'><LogOut size={16} /></button>
      </div>
    </div>
  );

  if (loadingWs) return <div className='min-h-screen grid place-items-center bg-[#F4F5FA]'><div className='text-slate-500 text-sm'>Loading your workspace…</div></div>;
  if (!workspaces.length) return <Onboarding onDone={() => { setLoadingWs(true); void reloadWorkspaces(); }} />;

  return (
    <div className='resolve-shell min-h-screen lg:flex bg-[#F4F5FA]'>
      <aside className='resolve-sidebar hidden lg:flex flex-col w-[260px] shrink-0 bg-slate-950 text-white p-4 sticky top-0 h-screen'>{sidebarContent()}</aside>
      {mobile && (
        <div className='fixed inset-0 z-50 flex'>
          <div className='w-[280px] bg-slate-950 text-white p-4 h-full overflow-auto'>{sidebarContent()}</div>
          <button className='flex-1 bg-black/50' onClick={() => setMobile(false)} aria-label='Close menu'><X className='text-white m-4' /></button>
        </div>
      )}
      <main className='resolve-main flex-1 min-w-0'>
        <header className='resolve-header sticky top-0 z-30 bg-[#F4F5FA]/85 backdrop-blur border-b border-slate-200/70 px-4 sm:px-6 lg:px-8 py-3 flex items-center gap-3'>
          <button className='lg:hidden bg-white ring-1 ring-slate-200 p-2 rounded-xl' onClick={() => setMobile(true)} aria-label='Open menu'><Menu size={18} /></button>
          <div className='relative flex-1 max-w-lg hidden sm:block'>
            <Search className='absolute left-3 top-2.5 text-slate-400' size={17} />
            <input placeholder='Search in Inbox / Knowledge…' className='w-full bg-white ring-1 ring-slate-200 rounded-xl pl-9 pr-3 py-2 text-sm outline-none focus:ring-violet-400' aria-label='Search' onKeyDown={(e) => { if (e.key === 'Enter') setView(e.currentTarget.value ? 'inbox' : view); }} />
          </div>
          <div className='ml-auto flex gap-2 items-center'>
            <span className='hidden md:inline-flex text-[11px] font-bold bg-white ring-1 ring-slate-200 px-2.5 py-1.5 rounded-full items-center gap-1'><LifeBuoy size={12} className='text-violet-600' /> {current?.name}</span>
            <button onClick={() => setView('playground')} className='bg-slate-950 text-white text-sm font-bold px-4 py-2 rounded-xl flex gap-2 items-center'><Bot size={16} /> Test AI</button>
            <button onClick={() => setView('account')} className='w-9 h-9 rounded-full bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white grid place-items-center text-xs font-bold' aria-label='Profile and security'>{initials}</button>
          </div>
        </header>

        {view === 'dashboard' && <Dashboard go={setView} workspaceName={current?.name} userLabel={auth.user?.email} />}
        {view === 'agents' && <Team />}
        {view === 'knowledge' && <Knowledge />}
        {view === 'playground' && <Playground go={setView} />}
        {view === 'inbox' && <InboxView />}
        {view === 'tickets' && <Tickets />}
        {view === 'analytics' && <Analytics />}
        {view === 'team' && <Team />}
        {view === 'widget' && <WidgetSettings />}
        {view === 'integrations' && <Integrations />}
        {view === 'billing' && <Billing />}
        {view === 'settings' && <SettingsView />}
        {view === 'account' && <AccountSecurity />}
      </main>
    </div>
  );
}

function Gate() {
  const auth = useAuth();
  if (auth.loading) return <div className='min-h-screen grid place-items-center bg-[#0b0618] text-white/60 text-sm'>Loading ResolveAI…</div>;
  if (!auth.user) return <Auth />;
  return <Shell />;
}

export default function App() {
  return (
    <AuthProvider>
      <Gate />
    </AuthProvider>
  );
}
