import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LayoutDashboard, BookOpen, Inbox, Bot, BarChart3, CreditCard, Users, Settings, MessageSquare, Sparkles, Search, Menu, X, Ticket, Code2, Globe, ShieldCheck, LogOut, LifeBuoy, Bell, PlayCircle, FileText, TriangleAlert } from 'lucide-react';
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
import DemoWorkspace from './components/DemoWorkspace';
import Auth from './components/Auth';
import Onboarding from './components/Onboarding';
import { Team, Settings as SettingsView } from './components/TeamSettings';
import { AuthProvider } from './lib/auth';
import { useAuth } from './lib/auth-state';
import { apiFetch, apiJson, asArray, getWorkspaceId, setWorkspaceId } from './lib/api';

type View = 'dashboard' | 'agents' | 'knowledge' | 'inbox' | 'tickets' | 'playground' | 'analytics' | 'billing' | 'team' | 'settings' | 'widget' | 'integrations' | 'account' | 'demo';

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
  { id: 'demo', label: 'Demo Workspace', icon: PlayCircle },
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
  // Global search (real API queries; conversations + knowledge server-side q, invoices filtered from billing payload)
  const [searchQ, setSearchQ] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const [results, setResults] = useState<{ convs: any[]; kb: any[]; invs: any[] }>({ convs: [], kb: [], invs: [] });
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
  // Deep-link targets from search/notifications
  const [focusConv, setFocusConv] = useState<string | null>(null);
  const [focusKb, setFocusKb] = useState<string | null>(null);
  const [focusInv, setFocusInv] = useState<string | null>(null);

  useEffect(() => {
    if (!searchOpen || searchQ.trim().length < 2) return;
    const seq = ++searchSeqRef.current;
    const timer = setTimeout(async () => {
      setSearchLoading(true);
      const q = encodeURIComponent(searchQ.trim());
      const [cRes, kRes, bRes] = await Promise.allSettled([
        apiJson<any>(`/api/conversations?q=${q}&limit=5`),
        apiJson<any>(`/api/knowledge?q=${q}&limit=5`),
        apiJson<any>('/api/billing'),
      ]);
      if (seq !== searchSeqRef.current) return;
      const convs = cRes.status === 'fulfilled' ? asArray(cRes.value) : [];
      const kb = kRes.status === 'fulfilled' ? asArray(kRes.value) : [];
      let invs: any[] = [];
      if (bRes.status === 'fulfilled') {
        const term = searchQ.trim().toLowerCase();
        invs = (bRes.value?.invoices || []).filter((inv: any) => String(inv.invoice_number || '').toLowerCase().includes(term) || String(inv.description || '').toLowerCase().includes(term)).slice(0, 5);
      }
      setResults({ convs, kb, invs });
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
      const tickets = (tk ? asArray(tk) : []).filter((x: any) => ['open', 'in_progress'].includes(x.status)).slice(0, 5);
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
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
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
  const initials = (auth.user?.email || '?').split('@')[0].slice(0, 2).toUpperCase();
  const flatActions: { action: () => void }[] = [
    ...results.convs.map((c: any) => ({ action: () => { setFocusConv(c.id); setView('inbox'); } })),
    ...results.kb.map((k: any) => ({ action: () => { setFocusKb(k.id); setView('knowledge'); } })),
    ...results.invs.map((inv: any) => ({ action: () => { setFocusInv(inv.id); setView('billing'); } })),
  ];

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
            <button key={n.id} onClick={() => { setView(n.id); setMobile(false); setFocusConv(null); setFocusKb(null); setFocusInv(null); }} className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${active ? 'bg-gradient-to-r from-violet-600 to-purple-600 text-white shadow-lg shadow-violet-950/40' : 'text-white/65 hover:bg-white/5 hover:text-white'}`}>
              <n.icon size={18} />{n.label}
              {n.id === 'inbox' && esc > 0 && <span className='ml-auto bg-rose-500 text-white text-[10px] px-2 py-0.5 rounded-full font-bold'>{esc} escalated</span>}
              {n.id === 'demo' && <span className='ml-auto bg-amber-400 text-slate-950 text-[10px] px-2 py-0.5 rounded-full font-bold'>SAMPLE</span>}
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
          <div className='relative flex-1 max-w-md' ref={searchBoxRef}>
            <Search className='absolute left-3 top-2.5 text-slate-400' size={17} aria-hidden='true' />
            <input
              value={searchQ}
              onChange={(e) => { setSearchQ(e.target.value); setSearchOpen(true); }}
              onFocus={() => setSearchOpen(true)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setSearchOpen(true); setActiveIdx((pidx) => Math.min(pidx + 1, flatActions.length - 1)); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIdx((pidx) => Math.max(pidx - 1, -1)); }
                else if (e.key === 'Enter') { const a = flatActions[activeIdx] || flatActions[0]; if (a) gotoSearch(a.action); }
                else if (e.key === 'Escape') { setSearchOpen(false); setActiveIdx(-1); }
              }}
              placeholder='Search conversations, knowledge, invoices…'
              className='w-full bg-white ring-1 ring-slate-200 rounded-xl pl-9 pr-9 py-2 text-sm outline-none focus:ring-violet-400'
              aria-label='Search workspace'
              role='combobox'
              aria-expanded={searchOpen}
              aria-controls='global-search-results'
              aria-autocomplete='list'
            />
            {searchQ && <button onClick={() => { setSearchQ(''); setResults({ convs: [], kb: [], invs: [] }); }} aria-label='Clear search' className='absolute right-2 top-2 text-slate-400 hover:text-slate-700 p-0.5'><X size={15} /></button>}
            {searchOpen && searchQ.trim().length >= 2 && (
              <div id='global-search-results' role='listbox' aria-label='Search results' className='absolute left-0 right-0 top-full mt-2 bg-white ring-1 ring-slate-200 rounded-2xl shadow-xl shadow-slate-300/40 overflow-hidden max-h-[70vh] overflow-y-auto z-40'>
                {searchLoading ? <p className='px-4 py-3 text-sm text-slate-500'>Searching this workspace…</p>
                  : flatActions.length === 0 ? <p className='px-4 py-3 text-sm text-slate-500'>No matches for “{searchQ.trim()}” in this workspace.</p>
                  : (<>
                    {results.convs.length > 0 && (<div>
                      <p className='px-4 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400'>Conversations</p>
                      {results.convs.map((c: any, i: number) => (
                        <button key={c.id} role='option' aria-selected={activeIdx === i} onMouseEnter={() => setActiveIdx(i)} onClick={() => gotoSearch(() => { setFocusConv(c.id); setView('inbox'); })} className={`w-full text-left px-4 py-2 flex gap-3 items-center ${activeIdx === i ? 'bg-violet-50' : 'hover:bg-slate-50'}`}>
                          <MessageSquare size={15} className='text-violet-600 shrink-0' />
                          <span className='min-w-0'><span className='block text-sm font-semibold truncate'>{c.subject || 'Conversation'}</span><span className='block text-xs text-slate-500 truncate'>{c.customer_name || ''} · {c.status}</span></span>
                        </button>))}
                    </div>)}
                    {results.kb.length > 0 && (<div>
                      <p className='px-4 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400'>Knowledge</p>
                      {results.kb.map((k: any, i: number) => { const idx = results.convs.length + i; return (
                        <button key={k.id} role='option' aria-selected={activeIdx === idx} onMouseEnter={() => setActiveIdx(idx)} onClick={() => gotoSearch(() => { setFocusKb(k.id); setView('knowledge'); })} className={`w-full text-left px-4 py-2 flex gap-3 items-center ${activeIdx === idx ? 'bg-violet-50' : 'hover:bg-slate-50'}`}>
                          <BookOpen size={15} className='text-emerald-600 shrink-0' />
                          <span className='min-w-0'><span className='block text-sm font-semibold truncate'>{k.title || 'Knowledge source'}</span><span className='block text-xs text-slate-500 truncate'>{k.status || ''} · {k.type || ''}</span></span>
                        </button>); })}
                    </div>)}
                    {results.invs.length > 0 && (<div className='pb-2'>
                      <p className='px-4 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400'>Invoices</p>
                      {results.invs.map((inv: any, i: number) => { const idx = results.convs.length + results.kb.length + i; return (
                        <button key={inv.id} role='option' aria-selected={activeIdx === idx} onMouseEnter={() => setActiveIdx(idx)} onClick={() => gotoSearch(() => { setFocusInv(inv.id); setView('billing'); })} className={`w-full text-left px-4 py-2 flex gap-3 items-center ${activeIdx === idx ? 'bg-violet-50' : 'hover:bg-slate-50'}`}>
                          <FileText size={15} className='text-fuchsia-600 shrink-0' />
                          <span className='min-w-0'><span className='block text-sm font-semibold truncate'>{inv.invoice_number || 'Invoice'}</span><span className='block text-xs text-slate-500 truncate'>{inv.description || ''} · {inv.status || ''}</span></span>
                        </button>); })}
                    </div>)}
                  </>)}
              </div>
            )}
            {searchOpen && searchQ.trim().length === 1 && (
              <div className='absolute left-0 right-0 top-full mt-2 bg-white ring-1 ring-slate-200 rounded-2xl shadow-xl px-4 py-3 text-sm text-slate-500 z-40'>Type at least 2 characters to search this workspace.</div>
            )}
          </div>
          <div className='ml-auto flex gap-2 items-center'>
            <span className='hidden md:inline-flex text-[11px] font-bold bg-white ring-1 ring-slate-200 px-2.5 py-1.5 rounded-full items-center gap-1'><LifeBuoy size={12} className='text-violet-600' /> {current?.name}</span>
            <button onClick={() => setView('playground')} className='bg-slate-950 text-white text-sm font-bold px-4 py-2 rounded-xl flex gap-2 items-center'><Bot size={16} /> <span className='hidden sm:inline'>Test AI</span></button>
            <div className='relative' ref={bellRef}>
              <button onClick={() => { const next = !bellOpen; setBellOpen(next); setAcctOpen(false); if (next) void loadNotifs(); }} aria-label={`Notifications${esc > 0 ? `, ${esc} escalated` : ''}`} aria-haspopup='true' aria-expanded={bellOpen} className='relative w-9 h-9 bg-white ring-1 ring-slate-200 rounded-xl grid place-items-center text-slate-600 hover:text-slate-900'>
                <Bell size={17} />
                {esc > 0 && <span className='absolute -top-1.5 -right-1.5 bg-rose-500 text-white text-[10px] min-w-[18px] h-[18px] px-1 rounded-full font-bold grid place-items-center'>{esc}</span>}
              </button>
              {bellOpen && (
                <div className='absolute right-0 top-full mt-2 w-80 max-w-[90vw] bg-white ring-1 ring-slate-200 rounded-2xl shadow-xl shadow-slate-300/40 overflow-hidden z-40' role='menu' aria-label='Notifications'>
                  <p className='px-4 py-3 font-display font-bold text-sm border-b border-slate-100'>Needs attention</p>
                  {notifLoading ? <p className='px-4 py-3 text-sm text-slate-500'>Loading…</p>
                    : !notifs || (notifs.convs.length === 0 && notifs.tickets.length === 0) ? <p className='px-4 py-3 text-sm text-slate-500'>All clear — no escalated conversations or open tickets.</p>
                    : (<div className='max-h-[60vh] overflow-y-auto'>
                        {notifs.convs.map((c: any) => (
                          <button key={c.id} onClick={() => { setFocusConv(c.id); setView('inbox'); setBellOpen(false); }} className='w-full text-left px-4 py-2.5 hover:bg-slate-50 flex gap-3 items-start'>
                            <TriangleAlert size={15} className='text-rose-500 mt-0.5 shrink-0' />
                            <span className='min-w-0'><span className='block text-sm font-semibold truncate'>{c.subject || 'Escalated conversation'}</span><span className='block text-xs text-slate-500 truncate'>{c.customer_name || ''} · escalated</span></span>
                          </button>))}
                        {notifs.tickets.map((tk: any) => (
                          <button key={tk.id} onClick={() => { setView('tickets'); setBellOpen(false); }} className='w-full text-left px-4 py-2.5 hover:bg-slate-50 flex gap-3 items-start'>
                            <Ticket size={15} className='text-amber-600 mt-0.5 shrink-0' />
                            <span className='min-w-0'><span className='block text-sm font-semibold truncate'>{tk.title || 'Open ticket'}</span><span className='block text-xs text-slate-500 truncate'>{tk.status} · {tk.priority || ''}</span></span>
                          </button>))}
                      </div>)}
                  <button onClick={() => { setView('inbox'); setBellOpen(false); }} className='w-full px-4 py-2.5 text-sm font-bold text-violet-700 hover:bg-violet-50 border-t border-slate-100'>Open inbox</button>
                </div>
              )}
            </div>
            <div className='relative' ref={acctRef}>
              <button onClick={() => { setAcctOpen(!acctOpen); setBellOpen(false); }} aria-label='Account menu' aria-haspopup='true' aria-expanded={acctOpen} className='w-9 h-9 rounded-full bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white grid place-items-center text-xs font-bold'>{initials}</button>
              {acctOpen && (
                <div className='absolute right-0 top-full mt-2 w-72 max-w-[90vw] bg-white ring-1 ring-slate-200 rounded-2xl shadow-xl shadow-slate-300/40 overflow-hidden z-40' role='menu' aria-label='Account'>
                  <div className='px-4 py-3 border-b border-slate-100'>
                    <p className='font-display font-bold text-sm truncate'>{auth.user?.user_metadata?.display_name || auth.user?.email}</p>
                    <p className='text-xs text-slate-500 truncate'>{auth.user?.email}</p>
                    <p className='mt-2'><span className='text-[11px] font-bold bg-violet-50 text-violet-700 ring-1 ring-violet-200 px-2 py-0.5 rounded-full capitalize'>{current?.name || 'Workspace'} · {current?.role || ''}</span></p>
                  </div>
                  <button onClick={() => { setView('account'); setAcctOpen(false); }} className='w-full text-left px-4 py-2.5 text-sm font-semibold hover:bg-slate-50 flex gap-2 items-center'><ShieldCheck size={15} className='text-violet-600' /> Profile &amp; security</button>
                  <button onClick={() => { setView('billing'); setAcctOpen(false); }} className='w-full text-left px-4 py-2.5 text-sm font-semibold hover:bg-slate-50 flex gap-2 items-center'><CreditCard size={15} className='text-violet-600' /> Billing &amp; usage</button>
                  <button onClick={() => auth.signOut()} className='w-full text-left px-4 py-2.5 text-sm font-semibold text-rose-600 hover:bg-rose-50 flex gap-2 items-center border-t border-slate-100'><LogOut size={15} /> Sign out</button>
                </div>
              )}
            </div>
          </div>
        </header>

        {view === 'dashboard' && <Dashboard go={setView} workspaceName={current?.name} userLabel={auth.user?.user_metadata?.display_name || auth.user?.email} />}
        {view === 'agents' && <Team focus="agents" />}
        {view === 'knowledge' && <Knowledge focusId={focusKb} />}
        {view === 'playground' && <Playground go={setView} />}
        {view === 'inbox' && <InboxView focusId={focusConv} />}
        {view === 'tickets' && <Tickets />}
        {view === 'analytics' && <Analytics />}
        {view === 'team' && <Team />}
        {view === 'widget' && <WidgetSettings />}
        {view === 'integrations' && <Integrations />}
        {view === 'billing' && <Billing focusInvoiceId={focusInv} />}
        {view === 'settings' && <SettingsView />}
        {view === 'account' && <AccountSecurity />}
        {view === 'demo' && <DemoWorkspace go={setView} />}
      </main>
    </div>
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
  return (
    <AuthProvider>
      <Gate />
    </AuthProvider>
  );
}
