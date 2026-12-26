import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { LayoutDashboard, BookOpen, Inbox, Bot, BarChart3, CreditCard, Users, Settings, MessageSquare, Sparkles, Search, Menu, X, Ticket, Code2, Globe, ShieldCheck, LogOut, LifeBuoy, Bell, PlayCircle, FileText, TriangleAlert, PanelLeftOpen, ChevronRight } from 'lucide-react';
import Auth from './components/Auth';
import Onboarding from './components/Onboarding';
import { Skeleton } from './components/ui';

/** Route-level code splitting (TASK 03.20): each workspace page loads on
 * demand instead of bloating the initial bundle. The shell, auth gate and
 * onboarding stay eager because every session needs them immediately. */
const Dashboard = lazy(() => import('./components/Dashboard'));
const Knowledge = lazy(() => import('./components/Knowledge'));
const InboxView = lazy(() => import('./components/Inbox'));
const Playground = lazy(() => import('./components/Playground'));
const Analytics = lazy(() => import('./components/Analytics'));
const Billing = lazy(() => import('./components/Billing'));
const Tickets = lazy(() => import('./components/Tickets'));
const WidgetSettings = lazy(() => import('./components/WidgetSettings'));
const Integrations = lazy(() => import('./components/Integrations'));
const AccountSecurity = lazy(() => import('./components/AccountSecurity'));
const DemoWorkspace = lazy(() => import('./components/DemoWorkspace'));
const Team = lazy(() => import('./components/TeamSettings').then((m) => ({ default: m.Team })));
const SettingsView = lazy(() => import('./components/TeamSettings').then((m) => ({ default: m.Settings })));
import { PageErrorBoundary, Toasts } from './components/ui';
import { AuthProvider } from './lib/auth';
import { useAuth } from './lib/auth-state';
import { apiFetch, apiJson, asArray, getWorkspaceId, setWorkspaceId } from './lib/api';
import { GoContext } from './lib/nav';

export type View = 'dashboard' | 'agents' | 'knowledge' | 'inbox' | 'tickets' | 'playground' | 'analytics' | 'billing' | 'team' | 'settings' | 'widget' | 'integrations' | 'account' | 'demo';
export type Go = (view: string, params?: Record<string, string>) => void;

const NAV: { id: View; label: string; icon: any }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'agents', label: 'AI Agents', icon: Bot },
  { id: 'knowledge', label: 'Knowledge Base', icon: BookOpen },
  { id: 'playground', label: 'Playground', icon: Bot },
  { id: 'inbox', label: 'Inbox & Escalations', icon: Inbox },
  { id: 'tickets', label: 'Tickets', icon: Ticket },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'team', label: 'Team Management', icon: Users },
  { id: 'widget', label: 'Widget Settings', icon: Code2 },
  { id: 'integrations', label: 'Integrations', icon: Globe },
  { id: 'billing', label: 'Billing & Usage', icon: CreditCard },
  { id: 'settings', label: 'Bot Settings', icon: Settings },
  { id: 'account', label: 'Profile & Security', icon: ShieldCheck },
  { id: 'demo', label: 'Demo Workspace', icon: PlayCircle },
];

/** Role-aware navigation (TASK 03.3). Hiding is a courtesy layer only —
 * the API remains the authorizer for every action (see RBAC matrix). */
function navVisible(id: View, role?: string): boolean {
  const adminOnly: View[] = ['billing', 'integrations'];
  if (adminOnly.includes(id)) return role === 'owner' || role === 'admin' || !role;
  if (id === 'settings' || id === 'widget') return role !== 'viewer';
  return true;
}

interface Focus { conv: string | null; kb: string | null; inv: string | null; ticket: string | null }
function readUrl(): { view: View; focus: Focus } {
  const p = new URLSearchParams(window.location.search);
  const v = p.get('view');
  return {
    view: (NAV.some((n) => n.id === v) ? v : 'dashboard') as View,
    focus: { conv: p.get('conv'), kb: p.get('kb'), inv: p.get('inv'), ticket: p.get('ticket') },
  };
}

function Shell() {
  const auth = useAuth();
  const [route, setRoute] = useState(() => readUrl());
  const { view, focus } = route;
  const [mobile, setMobile] = useState(false);
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem('resolveai.sidebar') === 'rail'; } catch { return false; } });
  const [workspaces, setWorkspaces] = useState<any[]>([]);
  const [loadingWs, setLoadingWs] = useState(true);
  const [esc, setEsc] = useState(0);
  // Global search (real API queries: conversations + knowledge + tickets server-side, invoices from billing payload)
  const [searchQ, setSearchQ] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const [results, setResults] = useState<{ convs: any[]; kb: any[]; tickets: any[]; invs: any[] }>({ convs: [], kb: [], tickets: [], invs: [] });
  const [activeIdx, setActiveIdx] = useState(-1);
  const searchSeqRef = useRef(0);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  // Notifications + account menus
  const [bellOpen, setBellOpen] = useState(false);
  const [acctOpen, setAcctOpen] = useState(false);
  const [notifs, setNotifs] = useState<{ convs: any[]; tickets: any[] } | null>(null);
  const [notifLoading, setNotifLoading] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);
  const acctRef = useRef<HTMLDivElement>(null);

  /** Single navigation entry point: updates URL (pushState) so reload,
   * direct links, back/forward all work (TASK 03.3). */
  const navigate: Go = useCallback((next, params) => {
    const clean = NAV.some((n) => n.id === next) ? next : 'dashboard';
    const p = new URLSearchParams(window.location.search);
    p.set('view', clean);
    for (const k of ['conv', 'kb', 'inv', 'ticket']) p.delete(k);
    if (params) for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
    window.history.pushState(null, '', `${window.location.pathname}?${p.toString()}`);
    setRoute(readUrl());
    setMobile(false);
  }, []);

  useEffect(() => {
    const onPop = () => setRoute(readUrl());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    try { localStorage.setItem('resolveai.sidebar', collapsed ? 'rail' : 'full'); } catch { /* private mode */ }
  }, [collapsed]);

  useEffect(() => {
    if (!searchOpen || searchQ.trim().length < 2) return;
    const seq = ++searchSeqRef.current;
    const timer = setTimeout(async () => {
      setSearchLoading(true);
      const q = encodeURIComponent(searchQ.trim());
      const [cRes, kRes, tRes, bRes] = await Promise.allSettled([
        apiJson<any>(`/api/conversations?q=${q}&limit=5`),
        apiJson<any>(`/api/knowledge?q=${q}&limit=5`),
        apiJson<any>(`/api/tickets?q=${q}&limit=5`),
        apiJson<any>('/api/billing'),
      ]);
      if (seq !== searchSeqRef.current) return; // stale response — ignore
      const convs = cRes.status === 'fulfilled' ? asArray(cRes.value) : [];
      const kb = kRes.status === 'fulfilled' ? asArray(kRes.value) : [];
      const tickets = tRes.status === 'fulfilled' ? asArray(tRes.value) : [];
      let invs: any[] = [];
      if (bRes.status === 'fulfilled') {
        const term = searchQ.trim().toLowerCase();
        invs = (bRes.value?.invoices || []).filter((inv: any) => String(inv.invoice_number || '').toLowerCase().includes(term) || String(inv.description || '').toLowerCase().includes(term)).slice(0, 5);
      }
      setResults({ convs, kb, tickets, invs });
      setActiveIdx(-1);
      setSearchLoading(false);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQ, searchOpen]);

  const loadNotifs = useCallback(async () => {
    setNotifLoading(true);
    try {
      const [c, tk] = await Promise.all([
        apiJson<any>('/api/conversations?status=escalated&limit=5'),
        apiJson<any>('/api/tickets?limit=10').catch(() => null),
      ]);
      const tickets = (tk ? asArray(tk) : []).filter((x: any) => ['open', 'pending', 'in_progress'].includes(x.status)).slice(0, 5);
      setNotifs({ convs: asArray(c), tickets });
    } catch { setNotifs({ convs: [], tickets: [] }); }
    finally { setNotifLoading(false); }
  }, []);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      const node = e.target as Node;
      if (searchBoxRef.current && !searchBoxRef.current.contains(node)) setSearchOpen(false);
      if (bellRef.current && !bellRef.current.contains(node)) setBellOpen(false);
      if (acctRef.current && !acctRef.current.contains(node)) setAcctOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setSearchOpen(false); setBellOpen(false); setAcctOpen(false); setMobile(false); }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); document.getElementById('global-search')?.focus(); }
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, []);

  const gotoSearch = useCallback((action: () => void) => {
    action();
    setSearchOpen(false);
    setSearchQ('');
    setActiveIdx(-1);
  }, []);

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
  const role: string | undefined = current?.role;
  const initials = (auth.user?.email || '?').split('@')[0].slice(0, 2).toUpperCase();
  const navItems = NAV.filter((n) => navVisible(n.id, role));
  const flatActions: { action: () => void }[] = [
    ...results.convs.map((c: any) => ({ action: () => navigate('inbox', { conv: c.id }) })),
    ...results.kb.map((k: any) => ({ action: () => navigate('knowledge', { kb: k.id }) })),
    ...results.tickets.map((t: any) => ({ action: () => navigate('tickets', { ticket: t.id }) })),
    ...results.invs.map((inv: any) => ({ action: () => navigate('billing', { inv: inv.id }) })),
  ];
  const pageLabel = NAV.find((n) => n.id === view)?.label || 'Dashboard';

  const hl = (text: string): ReactNode => {
    const t = searchQ.trim();
    if (!t || !text) return text;
    const idx = text.toLowerCase().indexOf(t.toLowerCase());
    if (idx < 0) return text;
    return <>{text.slice(0, idx)}<mark className='ra-hl'>{text.slice(idx, idx + t.length)}</mark>{text.slice(idx + t.length)}</>;
  };

  const switchWorkspace = (id: string) => { setWorkspaceId(id); window.location.reload(); };

  const sidebarContent = (rail: boolean) => (
    <div className='flex flex-col h-full'>
      <div className={rail ? 'flex justify-center' : 'flex items-center gap-3 px-2'}>
        <div className='w-10 h-10 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 grid place-items-center shadow-lg shadow-violet-900/50 shrink-0'><MessageSquare size={20} /></div>
        {!rail && <div><div className='font-display font-bold leading-none text-lg'>ResolveAI</div><div className='text-[11px] text-white/50'>AI Support OS</div></div>}
      </div>
      {!rail && (
        <div className='mt-6 bg-white/5 ring-1 ring-white/10 rounded-2xl p-3'>
          <div className='text-[11px] text-white/40 font-bold'>WORKSPACE</div>
          {workspaces.length > 1 ? (
            <select aria-label='Switch workspace' value={current?.id || ''} onChange={(e) => switchWorkspace(e.target.value)} className='w-full bg-transparent font-bold text-sm mt-0.5 outline-none [&>option]:text-slate-900'>
              {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          ) : <div className='font-bold text-sm mt-0.5'>{current?.name || '—'}</div>}
          <div className='text-xs text-white/50'>{current ? `${current.role} role` : ''}</div>
        </div>
      )}
      {rail && workspaces.length > 1 && (
        <select aria-label='Switch workspace' title={current?.name} value={current?.id || ''} onChange={(e) => switchWorkspace(e.target.value)} className='mt-4 w-10 mx-auto bg-white/5 ring-1 ring-white/10 rounded-xl h-10 text-xs outline-none [&>option]:text-slate-900'>
          {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name.slice(0, 2).toUpperCase()}</option>)}
        </select>
      )}
      <nav className='mt-5 space-y-1 flex-1 overflow-y-auto min-h-0 no-scrollbar' aria-label='Main'>
        {navItems.map((n) => {
          const active = view === n.id;
          return (
            <button key={n.id} onClick={() => navigate(n.id)} aria-current={active ? 'page' : undefined} title={rail ? n.label : undefined}
              className={`w-full flex items-center ${rail ? 'justify-center px-2' : 'gap-3 px-3'} py-2.5 rounded-xl text-sm font-semibold transition ${active ? 'bg-gradient-to-r from-violet-600 to-purple-600 text-white shadow-lg shadow-violet-950/40' : 'text-white/65 hover:bg-white/5 hover:text-white'}`}>
              <n.icon size={18} className='shrink-0' />
              {!rail && n.label}
              {!rail && n.id === 'inbox' && esc > 0 && <span className='ml-auto bg-rose-500 text-white text-[10px] px-2 py-0.5 rounded-full font-bold'>{esc} escalated</span>}
              {rail && n.id === 'inbox' && esc > 0 && <span className='absolute -mt-6 ml-6 bg-rose-500 text-white text-[9px] px-1 rounded-full font-bold'>{esc}</span>}
              {!rail && n.id === 'demo' && <span className='ml-auto bg-amber-400 text-slate-950 text-[10px] px-2 py-0.5 rounded-full font-bold'>SAMPLE</span>}
            </button>
          );
        })}
      </nav>
      {!rail && (
        <div className='mt-3 shrink-0 bg-gradient-to-br from-violet-600/30 to-fuchsia-600/20 ring-1 ring-white/10 rounded-2xl p-4'>
          <div className='flex gap-2 font-bold text-sm'><Sparkles className='text-amber-300' size={17} /> Embed your agent</div>
          <p className='text-xs text-white/60 mt-1'>Add the widget snippet to your site; conversations land here automatically.</p>
          <button onClick={() => navigate('widget')} className='mt-3 w-full bg-white text-slate-950 text-xs font-bold py-2 rounded-lg'>Get install snippet</button>
        </div>
      )}
      <div className={`mt-3 flex items-center ${rail ? 'justify-center' : 'gap-3 px-2 pt-3'}`}>
        {!rail && (
          <>
            <div className='w-9 h-9 rounded-full bg-amber-400 text-slate-950 grid place-items-center text-xs font-bold' aria-hidden='true'>{initials}</div>
            <div className='text-sm min-w-0 flex-1'><div className='font-bold leading-none truncate'>{auth.user?.user_metadata?.display_name || auth.user?.email}</div><div className='text-white/40 text-xs mt-1 capitalize'>{current?.role || ''} member</div></div>
          </>
        )}
        {rail && <div className='w-9 h-9 rounded-full bg-amber-400 text-slate-950 grid place-items-center text-xs font-bold' title={`${auth.user?.email || ''} (${current?.role || ''})`} aria-label={`${auth.user?.email || 'Signed in'} — ${current?.role || ''} member`}>{initials}</div>}
        <button onClick={() => auth.signOut()} aria-label='Sign out' title='Sign out' className='text-white/50 hover:text-white p-1.5 shrink-0'><LogOut size={16} /></button>
      </div>
    </div>
  );

  if (loadingWs) return <div className='min-h-screen grid place-items-center'><div className='text-slate-500 text-sm'>Loading your workspace…</div></div>;
  if (!workspaces.length) return <Onboarding onDone={() => { setLoadingWs(true); void reloadWorkspaces(); }} />;

  const page = (label: string, node: ReactNode) => (
    <PageErrorBoundary label={label}>
      <Suspense fallback={<div className='p-4 sm:p-6 lg:p-8 max-w-[1400px] mx-auto space-y-4' aria-busy='true' aria-label={`Loading ${label}`}><Skeleton className='h-10 w-64' /><Skeleton className='h-64' /></div>}>
        {node}
      </Suspense>
    </PageErrorBoundary>
  );

  return (
    <GoContext.Provider value={navigate}>
    <div className='resolve-shell min-h-screen lg:flex bg-[#F4F5FA]'>
      <a href='#main-content' className='sr-only focus:not-sr-only focus:absolute focus:z-[70] focus:m-3 focus:bg-white focus:ring-2 focus:ring-violet-500 focus:rounded-xl focus:px-4 focus:py-2 text-sm font-bold'>Skip to main content</a>
      <aside className={`resolve-sidebar hidden lg:flex flex-col shrink-0 bg-slate-950 text-white sticky top-0 h-screen transition-[width] ${collapsed ? 'w-[76px] p-3' : 'w-[260px] p-4'}`}>
        {sidebarContent(collapsed)}
        <button onClick={() => setCollapsed((c) => !c)} aria-expanded={!collapsed} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} className='mt-2 mx-auto w-9 h-9 grid place-items-center rounded-xl text-white/50 hover:text-white hover:bg-white/5'>
          {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftOpen size={17} className='rotate-180' />}
        </button>
        <span className='sr-only'>{collapsed ? 'Sidebar collapsed' : 'Sidebar expanded'}</span>
      </aside>
      {mobile && (
        <div className='fixed inset-0 z-50 flex' role='dialog' aria-modal='true' aria-label='Navigation menu'>
          <div className='w-[280px] max-w-[85vw] bg-slate-950 text-white p-4 h-full overflow-auto'>{sidebarContent(false)}</div>
          <button className='flex-1 bg-black/50' onClick={() => setMobile(false)} aria-label='Close menu'><X className='text-white m-4' /></button>
        </div>
      )}
      <main className='resolve-main flex-1 min-w-0' id='main-content' tabIndex={-1}>
        <header className='resolve-header sticky top-0 z-30 bg-[#F4F5FA]/85 backdrop-blur border-b border-slate-200/70 px-4 sm:px-6 lg:px-8 py-3 flex items-center gap-3'>
          <button className='lg:hidden bg-white ring-1 ring-slate-200 p-2 rounded-xl shrink-0' onClick={() => setMobile(true)} aria-label='Open menu' aria-expanded={mobile}><Menu size={18} /></button>
          <nav aria-label='Breadcrumb' className='hidden md:flex items-center gap-1 text-sm text-slate-400 shrink-0 min-w-0'>
            <span className='truncate max-w-[140px]' title={current?.name}>{current?.name || 'Workspace'}</span>
            <ChevronRight size={14} aria-hidden='true' />
            <span aria-current='page' className='font-display font-bold text-slate-800 truncate'>{pageLabel}</span>
          </nav>
          <div className='relative flex-1 max-w-md' ref={searchBoxRef}>
            <Search className='absolute left-3 top-2.5 text-slate-400' size={17} aria-hidden='true' />
            <input
              id='global-search'
              value={searchQ}
              onChange={(e) => { setSearchQ(e.target.value); setSearchOpen(true); }}
              onFocus={() => setSearchOpen(true)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setSearchOpen(true); setActiveIdx((pidx) => Math.min(pidx + 1, flatActions.length - 1)); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIdx((pidx) => Math.max(pidx - 1, -1)); }
                else if (e.key === 'Enter') { const a = flatActions[activeIdx] || flatActions[0]; if (a) gotoSearch(a.action); }
                else if (e.key === 'Escape') { setSearchOpen(false); setActiveIdx(-1); }
              }}
              placeholder='Search conversations, knowledge, tickets…  (Ctrl+K)'
              className='w-full bg-white ring-1 ring-slate-200 rounded-xl pl-9 pr-9 py-2 text-sm outline-none focus:ring-violet-400'
              aria-label='Search workspace'
              role='combobox'
              aria-expanded={searchOpen}
              aria-controls='global-search-results'
              aria-autocomplete='list'
            />
            {searchQ && <button onClick={() => { setSearchQ(''); setResults({ convs: [], kb: [], tickets: [], invs: [] }); }} aria-label='Clear search' className='absolute right-2 top-2 text-slate-400 hover:text-slate-700 p-0.5'><X size={15} /></button>}
            {searchOpen && searchQ.trim().length >= 2 && (
              <div id='global-search-results' role='listbox' aria-label='Search results' className='absolute left-0 right-0 top-full mt-2 bg-white ring-1 ring-slate-200 rounded-2xl shadow-xl shadow-slate-300/40 overflow-hidden max-h-[70vh] overflow-y-auto z-40'>
                {searchLoading ? <p className='px-4 py-3 text-sm text-slate-500' role='status'>Searching this workspace…</p>
                  : flatActions.length === 0 ? <p className='px-4 py-3 text-sm text-slate-500'>No matches for “{searchQ.trim()}” in this workspace.</p>
                  : (<>
                    {results.convs.length > 0 && (<div>
                      <p className='px-4 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400'>Conversations</p>
                      {results.convs.map((c: any, i: number) => (
                        <button key={c.id} role='option' aria-selected={activeIdx === i} onMouseEnter={() => setActiveIdx(i)} onClick={() => gotoSearch(() => navigate('inbox', { conv: c.id }))} className={`w-full text-left px-4 py-2 flex gap-3 items-center ${activeIdx === i ? 'bg-violet-50' : 'hover:bg-slate-50'}`}>
                          <MessageSquare size={15} className='text-violet-600 shrink-0' />
                          <span className='min-w-0'><span className='block text-sm font-semibold truncate'>{hl(c.subject || 'Conversation')}</span><span className='block text-xs text-slate-500 truncate'>{hl(c.customer_name || '')} · {c.status}</span></span>
                        </button>))}
                    </div>)}
                    {results.kb.length > 0 && (<div>
                      <p className='px-4 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400'>Knowledge</p>
                      {results.kb.map((k: any, i: number) => { const idx = results.convs.length + i; return (
                        <button key={k.id} role='option' aria-selected={activeIdx === idx} onMouseEnter={() => setActiveIdx(idx)} onClick={() => gotoSearch(() => navigate('knowledge', { kb: k.id }))} className={`w-full text-left px-4 py-2 flex gap-3 items-center ${activeIdx === idx ? 'bg-violet-50' : 'hover:bg-slate-50'}`}>
                          <BookOpen size={15} className='text-emerald-600 shrink-0' />
                          <span className='min-w-0'><span className='block text-sm font-semibold truncate'>{hl(k.title || 'Knowledge source')}</span><span className='block text-xs text-slate-500 truncate'>{k.status || ''} · {k.type || ''}</span></span>
                        </button>); })}
                    </div>)}
                    {results.tickets.length > 0 && (<div>
                      <p className='px-4 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400'>Tickets</p>
                      {results.tickets.map((t: any, i: number) => { const idx = results.convs.length + results.kb.length + i; return (
                        <button key={t.id} role='option' aria-selected={activeIdx === idx} onMouseEnter={() => setActiveIdx(idx)} onClick={() => gotoSearch(() => navigate('tickets', { ticket: t.id }))} className={`w-full text-left px-4 py-2 flex gap-3 items-center ${activeIdx === idx ? 'bg-violet-50' : 'hover:bg-slate-50'}`}>
                          <Ticket size={15} className='text-amber-600 shrink-0' />
                          <span className='min-w-0'><span className='block text-sm font-semibold truncate'>{hl(t.title || 'Ticket')}</span><span className='block text-xs text-slate-500 truncate'>{t.status}{t.priority ? ` · ${t.priority}` : ''}</span></span>
                        </button>); })}
                    </div>)}
                    {results.invs.length > 0 && (<div className='pb-2'>
                      <p className='px-4 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400'>Invoices</p>
                      {results.invs.map((inv: any, i: number) => { const idx = results.convs.length + results.kb.length + results.tickets.length + i; return (
                        <button key={inv.id} role='option' aria-selected={activeIdx === idx} onMouseEnter={() => setActiveIdx(idx)} onClick={() => gotoSearch(() => navigate('billing', { inv: inv.id }))} className={`w-full text-left px-4 py-2 flex gap-3 items-center ${activeIdx === idx ? 'bg-violet-50' : 'hover:bg-slate-50'}`}>
                          <FileText size={15} className='text-fuchsia-600 shrink-0' />
                          <span className='min-w-0'><span className='block text-sm font-semibold truncate'>{hl(inv.invoice_number || 'Invoice')}</span><span className='block text-xs text-slate-500 truncate'>{inv.description || ''} · {inv.status || ''}</span></span>
                        </button>); })}
                    </div>)}
                  </>)}
              </div>
            )}
            {searchOpen && searchQ.trim().length === 1 && (
              <div className='absolute left-0 right-0 top-full mt-2 bg-white ring-1 ring-slate-200 rounded-2xl shadow-xl px-4 py-3 text-sm text-slate-500 z-40'>Type at least 2 characters to search this workspace.</div>
            )}
          </div>
          <div className='ml-auto flex gap-2 items-center shrink-0'>
            <span className='hidden md:inline-flex text-[11px] font-bold bg-white ring-1 ring-slate-200 px-2.5 py-1.5 rounded-full items-center gap-1'><LifeBuoy size={12} className='text-violet-600' /> {current?.name}</span>
            <button onClick={() => navigate('playground')} className='bg-slate-950 text-white text-sm font-bold px-3 sm:px-4 py-2 rounded-xl flex gap-2 items-center'><Bot size={16} /> <span className='hidden sm:inline'>Test AI</span></button>
            <div className='relative' ref={bellRef}>
              <button onClick={() => { const next = !bellOpen; setBellOpen(next); setAcctOpen(false); if (next) void loadNotifs(); }} aria-label={`Notifications${esc > 0 ? `, ${esc} escalated conversations` : ''}`} aria-haspopup='true' aria-expanded={bellOpen} className='relative w-9 h-9 bg-white ring-1 ring-slate-200 rounded-xl grid place-items-center text-slate-600 hover:text-slate-900'>
                <Bell size={17} />
                {esc > 0 && <span className='absolute -top-1.5 -right-1.5 bg-rose-500 text-white text-[10px] min-w-[18px] h-[18px] px-1 rounded-full font-bold grid place-items-center'>{esc}</span>}
              </button>
              {bellOpen && (
                <div className='absolute right-0 top-full mt-2 w-80 max-w-[90vw] bg-white ring-1 ring-slate-200 rounded-2xl shadow-xl shadow-slate-300/40 overflow-hidden z-40 animate-pop' role='menu' aria-label='Notifications'>
                  <p className='px-4 py-3 font-display font-bold text-sm border-b border-slate-100 flex items-center justify-between'>Needs attention
                    <button onClick={() => void loadNotifs()} className='text-xs font-bold text-violet-700 hover:underline' aria-label='Refresh notifications'>Refresh</button>
                  </p>
                  {notifLoading ? <p className='px-4 py-3 text-sm text-slate-500' role='status'>Loading…</p>
                    : !notifs || (notifs.convs.length === 0 && notifs.tickets.length === 0) ? <p className='px-4 py-3 text-sm text-slate-500'>All clear — no escalated conversations or open tickets.</p>
                    : (<div className='max-h-[60vh] overflow-y-auto'>
                        {notifs.convs.map((c: any) => (
                          <button key={c.id} onClick={() => { navigate('inbox', { conv: c.id }); setBellOpen(false); }} className='w-full text-left px-4 py-2.5 hover:bg-slate-50 flex gap-3 items-start'>
                            <TriangleAlert size={15} className='text-rose-500 mt-0.5 shrink-0' />
                            <span className='min-w-0'><span className='block text-sm font-semibold truncate'>{c.subject || 'Escalated conversation'}</span><span className='block text-xs text-slate-500 truncate'>{c.customer_name || ''} · escalated</span></span>
                          </button>))}
                        {notifs.tickets.map((tk: any) => (
                          <button key={tk.id} onClick={() => { navigate('tickets', { ticket: tk.id }); setBellOpen(false); }} className='w-full text-left px-4 py-2.5 hover:bg-slate-50 flex gap-3 items-start'>
                            <Ticket size={15} className='text-amber-600 mt-0.5 shrink-0' />
                            <span className='min-w-0'><span className='block text-sm font-semibold truncate'>{tk.title || 'Open ticket'}</span><span className='block text-xs text-slate-500 truncate'>{tk.status} · {tk.priority || ''}</span></span>
                          </button>))}
                      </div>)}
                  <button onClick={() => { navigate('inbox'); setBellOpen(false); }} className='w-full px-4 py-2.5 text-sm font-bold text-violet-700 hover:bg-violet-50 border-t border-slate-100'>Open inbox</button>
                </div>
              )}
            </div>
            <div className='relative' ref={acctRef}>
              <button onClick={() => { setAcctOpen(!acctOpen); setBellOpen(false); }} aria-label='Account menu' aria-haspopup='true' aria-expanded={acctOpen} className='w-9 h-9 rounded-full bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white grid place-items-center text-xs font-bold'>{initials}</button>
              {acctOpen && (
                <div className='absolute right-0 top-full mt-2 w-72 max-w-[90vw] bg-white ring-1 ring-slate-200 rounded-2xl shadow-xl shadow-slate-300/40 overflow-hidden z-40 animate-pop' role='menu' aria-label='Account'>
                  <div className='px-4 py-3 border-b border-slate-100'>
                    <p className='font-display font-bold text-sm truncate'>{auth.user?.user_metadata?.display_name || auth.user?.email}</p>
                    <p className='text-xs text-slate-500 truncate'>{auth.user?.email}</p>
                    <p className='mt-2'><span className='text-[11px] font-bold bg-violet-50 text-violet-700 ring-1 ring-violet-200 px-2 py-0.5 rounded-full capitalize'>{current?.name || 'Workspace'} · {current?.role || ''}</span></p>
                  </div>
                  <button onClick={() => { navigate('account'); setAcctOpen(false); }} className='w-full text-left px-4 py-2.5 text-sm font-semibold hover:bg-slate-50 flex gap-2 items-center'><ShieldCheck size={15} className='text-violet-600' /> Profile &amp; security</button>
                  <button onClick={() => { navigate('account'); setAcctOpen(false); }} className='w-full text-left px-4 py-2.5 text-sm font-semibold hover:bg-slate-50 flex gap-2 items-center'><Bell size={15} className='text-violet-600' /> Notification preferences</button>
                  {navVisible('billing', role) && <button onClick={() => { navigate('billing'); setAcctOpen(false); }} className='w-full text-left px-4 py-2.5 text-sm font-semibold hover:bg-slate-50 flex gap-2 items-center'><CreditCard size={15} className='text-violet-600' /> Billing &amp; usage</button>}
                  <button onClick={() => auth.signOut()} className='w-full text-left px-4 py-2.5 text-sm font-semibold text-rose-600 hover:bg-rose-50 flex gap-2 items-center border-t border-slate-100'><LogOut size={15} /> Sign out</button>
                </div>
              )}
            </div>
          </div>
        </header>

        {view === 'dashboard' && page('Dashboard', <Dashboard go={navigate} workspaceName={current?.name} userLabel={auth.user?.user_metadata?.display_name || auth.user?.email} />)}
        {view === 'agents' && page('AI Agents', <Team focus="agents" />)}
        {view === 'knowledge' && page('Knowledge Base', <Knowledge focusId={focus.kb} />)}
        {view === 'playground' && page('Playground', <Playground go={navigate} />)}
        {view === 'inbox' && page('Inbox', <InboxView focusId={focus.conv} go={navigate} />)}
        {view === 'tickets' && page('Tickets', <Tickets focusId={focus.ticket} go={navigate} />)}
        {view === 'analytics' && page('Analytics', <Analytics />)}
        {view === 'team' && page('Team Management', <Team />)}
        {view === 'widget' && page('Widget Settings', <WidgetSettings />)}
        {view === 'integrations' && page('Integrations', <Integrations />)}
        {view === 'billing' && page('Billing', <Billing focusInvoiceId={focus.inv} />)}
        {view === 'settings' && page('Bot Settings', <SettingsView />)}
        {view === 'account' && page('Profile & Security', <AccountSecurity />)}
        {view === 'demo' && page('Demo Workspace', <DemoWorkspace go={navigate} />)}
      </main>
      <Toasts />
    </div>
    </GoContext.Provider>
  );
}

function Gate() {
  const auth = useAuth();
  if (auth.loading) return <div className='min-h-screen grid place-items-center bg-[#0b0618] text-white/60 text-sm'>Loading ResolveAI…</div>;
  // Password-recovery links land with ?reset=1 AND a live recovery session;
  // the update-password screen must win over the dashboard in that case.
  const isReset = new URLSearchParams(window.location.search).get('reset') === '1';
  if (!auth.user || isReset) return <Auth />;
  return <Shell />;
}

export default function App() {
  const params = new URLSearchParams(window.location.search);
  // Deliberately isolated, synthetic UI preview. Never mounts AuthProvider,
  // Shell, or any API-backed page; all normal routes retain their auth gate.
  if (params.get('preview') === 'demo' && !params.has('reset')) {
    return (
      <main className="min-h-screen bg-canvas">
        <header className="bg-shell text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="font-display font-bold flex items-center gap-2"><MessageSquare size={21} /> ResolveAI</div>
          <a href={window.location.pathname} className="text-sm font-semibold text-violet-200 hover:underline">Back to application</a>
        </header>
        <Suspense fallback={<p role="status" className="p-6">Loading sample workspace…</p>}>
          <DemoWorkspace preview go={() => { window.location.assign(window.location.pathname); }} />
        </Suspense>
      </main>
    );
  }
  return (
    <AuthProvider>
      <Gate />
    </AuthProvider>
  );
}
