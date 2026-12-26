import { useEffect, useState } from 'react';
import { Save, Bot, UserPlus, Trash2 } from 'lucide-react';
import { apiFetch, apiJson, asArray } from '../lib/api';
import { useAuth } from '../lib/auth-state';
import { getWorkspaceId } from '../lib/api';

const ROLES = ['owner', 'admin', 'agent', 'analyst', 'viewer'];

export function Team({ focus }: { focus?: 'agents' | 'members' } = {}) {
  const auth = useAuth();
  const [members, setMembers] = useState<any[]>([]);
  const [invites, setInvites] = useState<any[]>([]);
  const [agents, setAgents] = useState<any[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('agent');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [agentName, setAgentName] = useState('');
  const [agentBusy, setAgentBusy] = useState(false);
  useEffect(() => {
    if (focus === 'agents') document.getElementById('ai-agents')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [focus]);
  const createAgent = async (e: any) => {
    e.preventDefault();
    const name = agentName.trim();
    if (!name || agentBusy) return;
    setAgentBusy(true); setNotice('');
    try {
      await apiJson('/api/agents', { method: 'POST', body: { name, status: 'online' } });
      setAgents(asArray(await apiJson('/api/agents')));
      setAgentName('');
      setNotice(`Agent \u201c${name}\u201d created.`);
    } catch (err: any) {
      setNotice(err?.message || 'Failed to create agent');
    } finally { setAgentBusy(false); }
  };

  const load = () => {
    apiFetch('/api/workspaces?action=members').then((r) => r.json()).then((d) => setMembers(asArray(d))).catch(() => {});
    apiFetch('/api/workspaces?action=invites').then((r) => r.json()).then((d) => setInvites(asArray(d))).catch(() => {});
    apiFetch('/api/agents').then((r) => r.json()).then((d) => setAgents(asArray(d))).catch(() => {});
  };
  useEffect(() => { load(); }, []);

  const cycleAgent = async (a: any) => {
    const next = a.status === 'online' ? 'away' : a.status === 'away' ? 'offline' : 'online';
    await apiFetch('/api/agents', { method: 'PUT', body: JSON.stringify({ id: a.id, status: next }) });
    load();
  };

  const invite = async (e: any) => {
    e.preventDefault(); setBusy(true); setNotice('');
    try {
      const r = await apiJson('/api/workspaces?action=invite', { method: 'POST', body: { email, role } });
      setNotice(`Invite created for ${r.email} (role ${r.role}, expires ${new Date(r.expires_at).toLocaleString()}). Share this one-time token with them — email delivery ${r.email_status === 'not_sent_configure_smtp' ? 'is NOT configured on this server (SMTP), so the token is shown here instead of being emailed.' : ''} Token: ${r.invite_token}`);
      setEmail(''); load();
    } catch (err: any) { setNotice(`Invite failed: ${err?.message || err}`); }
    finally { setBusy(false); }
  };

  const setMemberRole = async (userId: string, r: string) => {
    try { await apiJson('/api/workspaces?action=member', { method: 'PUT', body: { user_id: userId, role: r } }); load(); }
    catch (err: any) { setNotice(`Role change failed: ${err?.message || err}`); }
  };
  const cancelInvite = async (id: string) => {
    try { await apiJson('/api/workspaces?action=invite-cancel', { method: 'POST', body: { id } }); setNotice('Invite cancelled.'); load(); }
    catch (err: any) { setNotice(`Cancel failed: ${err?.message || err}`); }
  };
  const transferOwnership = async (userId: string, name: string) => {
    if (!confirm(`Transfer workspace ownership to ${name}? You will become an admin. This is recorded in the audit log.`)) return;
    try {
      await apiJson('/api/workspaces?action=transfer-ownership', { method: 'POST', body: { user_id: userId } });
      setNotice(`Ownership transferred to ${name}. Reloading…`);
      setTimeout(() => window.location.reload(), 800);
    } catch (err: any) { setNotice(`Transfer failed: ${err?.message || err}`); }
  };
  const leaveWorkspace = async () => {
    if (!confirm('Leave this workspace? You will lose access to its data. (Owners must transfer ownership first.)')) return;
    try {
      await apiJson('/api/workspaces?action=leave', { method: 'POST', body: {} });
      window.location.reload();
    } catch (err: any) { setNotice(`Leave failed: ${err?.message || err}`); }
  };
  const removeMember = async (userId: string) => {
    if (!confirm('Remove this member from the workspace?')) return;
    try { await apiJson('/api/workspaces?action=member', { method: 'DELETE', body: { user_id: userId } }); load(); }
    catch (err: any) { setNotice(`Remove failed: ${err?.message || err}`); }
  };

  const selfRole = members.find((m) => m.user_id === auth.user?.id)?.role;

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1200px] mx-auto space-y-8'>
      <div>
        <h1 className='font-display text-3xl font-bold'>Team</h1>
        <p className='text-slate-500 mt-1'>Workspace members and roles (owner · admin · agent · analyst · viewer). AI agents are configured separately below.</p>
        {notice && <div role='status' className='mt-4 bg-amber-50 ring-1 ring-amber-200 text-amber-900 rounded-2xl px-4 py-3 text-sm break-words'>{notice}</div>}
        <form onSubmit={invite} className='mt-5 bg-white rounded-3xl ring-1 ring-slate-100 p-4 flex flex-wrap gap-2 items-end'>
          <label className='flex-1 min-w-[220px]'><span className='text-xs font-bold'>Invite by email</span><input required type='email' value={email} onChange={(e) => setEmail(e.target.value)} placeholder='teammate@company.com' className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5 text-sm' /></label>
          <label><span className='text-xs font-bold'>Role</span><select value={role} onChange={(e) => setRole(e.target.value)} className='block mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5 text-sm'>{ROLES.filter((r) => r !== 'owner').map((r) => <option key={r}>{r}</option>)}</select></label>
          <button disabled={busy} className='bg-violet-600 disabled:opacity-50 text-white px-4 py-2.5 rounded-xl text-sm font-bold flex gap-2 items-center'><UserPlus size={16} /> {busy ? 'Creating…' : 'Create invite'}</button>
        </form>
        <div className='grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-4'>
          {members.map((m) => (
            <div key={m.user_id} className='bg-white rounded-3xl ring-1 ring-slate-100 p-5'>
              <div className='flex gap-3 items-center'>
                <div className='w-11 h-11 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white grid place-items-center font-bold text-xs'>{(m.profile?.display_name || m.profile?.email || '?').slice(0, 2).toUpperCase()}</div>
                <div className='min-w-0'><div className='font-bold truncate'>{m.profile?.display_name || 'Member'}</div><div className='text-xs text-slate-500 truncate'>{m.profile?.email || m.user_id}</div></div>
              </div>
              <div className='flex gap-2 mt-4 items-center'>
                <select aria-label={`Role for ${m.profile?.email || 'member'}`} value={m.role} onChange={(e) => setMemberRole(m.user_id, e.target.value)} className='ring-1 ring-slate-200 rounded-lg px-2 py-1.5 text-sm capitalize flex-1'>
                  {ROLES.map((r) => <option key={r}>{r}</option>)}
                </select>
                <button onClick={() => removeMember(m.user_id)} className='ring-1 ring-rose-200 text-rose-600 rounded-lg px-2.5 py-1.5' title='Remove member' aria-label='Remove member'><Trash2 size={15} /></button>
              </div>
              {selfRole === 'owner' && m.user_id !== auth.user?.id && m.role !== 'owner' && (
                <button onClick={() => transferOwnership(m.user_id, m.profile?.display_name || m.profile?.email || 'member')} className='w-full mt-2 py-1.5 rounded-lg text-xs font-bold ring-1 ring-violet-300 text-violet-700 hover:bg-violet-50'>Make owner (transfer ownership)</button>
              )}
            </div>
          ))}
          {members.length === 0 && <p className='text-slate-400 text-sm'>No members loaded (check permissions — members:read is required).</p>}
        </div>
        {invites.length > 0 && (
          <div className='mt-4 bg-white rounded-3xl ring-1 ring-slate-100 p-4'>
            <h3 className='font-bold text-sm'>Invitations</h3>
            <ul className='mt-2 space-y-1.5 text-sm'>
              {invites.map((i) => (
                <li key={i.id} className='flex items-center gap-2 flex-wrap'>
                  <span className='truncate'>{i.email}</span>
                  <span className='text-xs text-slate-500 capitalize'>{i.role}</span>
                  <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded ${i.status === 'pending' ? 'bg-emerald-50 text-emerald-700' : i.status === 'accepted' ? 'bg-slate-100 text-slate-600' : 'bg-rose-50 text-rose-600'}`}>{i.status}</span>
                  {i.status === 'pending' && <button onClick={() => cancelInvite(i.id)} className='ml-auto text-xs font-bold text-rose-600 hover:underline'>Cancel invite</button>}
                </li>
              ))}
            </ul>
          </div>
        )}
        <button onClick={leaveWorkspace} className='mt-4 text-sm font-bold text-rose-600 hover:underline'>Leave this workspace</button>
      </div>

      <div>
        <h2 id='ai-agents' className='font-display text-2xl font-bold scroll-mt-24'>AI agents</h2>
        <p className='text-slate-500 mt-1'>Bot availability. Click status to cycle online → away → offline. Routing picks the first online agent.</p>
        <div className='grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-4'>
          {agents.map((a) => (
            <div key={a.id} className='bg-white rounded-3xl ring-1 ring-slate-100 p-5'>
              <div className='flex gap-3'><div className='w-11 h-11 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white grid place-items-center font-bold'>{String(a.name || '?').split(' ').map((x: string) => x[0]).join('').slice(0, 2)}</div><div><div className='font-bold'>{a.name}</div><div className='text-xs text-slate-500'>{a.ai_provider || 'provider from server env'}{a.ai_model ? ` · ${a.ai_model}` : ''}</div></div></div>
              <button onClick={() => cycleAgent(a)} className={`w-full mt-4 py-2 rounded-xl text-sm font-bold capitalize ${a.status === 'online' ? 'bg-emerald-50 text-emerald-700' : a.status === 'away' ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-500'}`}>● {a.status} — tap to change</button>
            </div>
          ))}
          {agents.length === 0 && <p className='text-slate-400 text-sm'>No AI agents yet — create your first one below.</p>}
        </div>
        <form onSubmit={createAgent} className='mt-4 flex flex-col sm:flex-row gap-2'>
          <label className='sr-only' htmlFor='new-agent-name'>New agent name</label>
          <input id='new-agent-name' value={agentName} onChange={(e) => setAgentName(e.target.value)} placeholder='New agent name (e.g. Support Assistant)' className='flex-1 bg-white ring-1 ring-slate-200 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-violet-400' maxLength={120} />
          <button type='submit' disabled={agentBusy || !agentName.trim()} className='bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white font-bold text-sm px-4 py-2.5 rounded-xl flex items-center gap-2'><Bot size={16} />{agentBusy ? 'Creating…' : 'Create agent'}</button>
        </form>
      </div>
    </div>
  );
}

export function Settings() {
  const [f, setF] = useState<any>(null);
  const [saved, setSaved] = useState(false);
  const [wsName, setWsName] = useState('');
  const [wsBusy, setWsBusy] = useState('');
  const [wsError, setWsError] = useState('');
  useEffect(() => {
    apiJson('/api/workspaces?include_archived=1').then((rows: any) => {
      const mine = (Array.isArray(rows) ? rows : []).find((r: any) => r.id === getWorkspaceId());
      if (mine) setWsName(mine.name || '');
    }).catch(() => {});
  }, []);
  const archiveWorkspace = async () => {
    if (!confirm('Archive this workspace? Members will no longer see it in their workspace list until it is restored.')) return;
    setWsBusy('archive'); setWsError('');
    try { await apiJson('/api/workspaces?action=archive', { method: 'POST', body: {} }); window.location.reload(); }
    catch (err: any) { setWsError(err?.message || 'Archive failed'); }
    finally { setWsBusy(''); }
  };
  const deleteWorkspace = async () => {
    const typed = prompt(`Type the exact workspace name to permanently delete it:\n\n${wsName}`);
    if (typed === null) return;
    setWsBusy('delete'); setWsError('');
    try {
      await apiJson('/api/workspaces', { method: 'DELETE', body: { confirm_name: typed } });
      window.location.reload();
    } catch (err: any) { setWsError(err?.message || 'Delete failed'); }
    finally { setWsBusy(''); }
  };
  useEffect(() => { apiFetch('/api/settings').then((r) => r.json()).then(setF).catch(() => {}); }, []);
  if (!f) return <div className='p-8'>Loading settings…</div>;
  const save = async (e: any) => {
    e.preventDefault();
    await apiFetch('/api/settings', { method: 'PUT', body: JSON.stringify({ bot_name: f.bot_name, welcome_message: f.welcome_message, fallback_message: f.fallback_message, tone: f.tone, escalation_threshold: f.escalation_threshold, working_hours: f.working_hours }) });
    setSaved(true); setTimeout(() => setSaved(false), 2500);
  };
  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1100px] mx-auto'>
      <h1 className='font-display text-3xl font-bold'>Chatbot settings</h1>
      <p className='text-slate-500 mt-1'>Control personality, guardrails and when humans take over.</p>
      <div className='grid lg:grid-cols-[1fr_320px] gap-5 mt-6 items-start'>
        <form onSubmit={save} className='bg-white rounded-3xl ring-1 ring-slate-100 p-6 space-y-4'>
          <label className='block'><span className='text-xs font-bold'>Bot name</span><input value={f.bot_name || ''} onChange={(e) => setF({ ...f, bot_name: e.target.value })} className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5' /></label>
          <label className='block'><span className='text-xs font-bold'>Welcome message</span><textarea rows={2} value={f.welcome_message || ''} onChange={(e) => setF({ ...f, welcome_message: e.target.value })} className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5' /></label>
          <label className='block'><span className='text-xs font-bold'>Fallback / escalation message</span><textarea rows={3} value={f.fallback_message || ''} onChange={(e) => setF({ ...f, fallback_message: e.target.value })} className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5' /></label>
          <div className='grid sm:grid-cols-2 gap-3'>
            <label className='block'><span className='text-xs font-bold'>Tone</span><select value={f.tone || 'Friendly'} onChange={(e) => setF({ ...f, tone: e.target.value })} className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5'><option>Friendly</option><option>Professional</option><option>Concise</option><option>Playful</option></select></label>
            <label className='block'><span className='text-xs font-bold'>Working hours label</span><input value={f.working_hours || ''} onChange={(e) => setF({ ...f, working_hours: e.target.value })} className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5' /></label>
          </div>
          <label className='block'><span className='text-xs font-bold flex justify-between'>Escalate below <span className='text-violet-600'>{f.escalation_threshold}% groundedness</span></span><input type='range' min={0} max={90} value={f.escalation_threshold ?? 35} onChange={(e) => setF({ ...f, escalation_threshold: Number(e.target.value) })} className='w-full accent-violet-600 mt-2' /><span className='text-xs text-slate-400'>Groundedness measures how much of the AI's answer vocabulary appears in retrieved knowledge. Lower = AI answers more; higher = humans step in sooner. It is a heuristic signal, not a confidence probability.</span></label>
          <button className='bg-slate-950 text-white px-5 py-3 rounded-xl font-bold flex gap-2'><Save size={17} /> {saved ? 'Saved ✓' : 'Save settings'}</button>
        </form>
        <div className='bg-slate-950 text-white rounded-3xl p-5'>
          <div className='flex gap-3 items-center'><div className='w-10 h-10 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 grid place-items-center'><Bot /></div><div><b>{f.bot_name}</b><div className='text-xs text-emerald-300'>● Online</div></div></div>
          <div className='bg-white text-slate-800 rounded-3xl rounded-bl-md p-4 mt-4 text-sm'>{f.welcome_message}</div>
          <p className='text-xs text-white/50 mt-3'>Live preview · {f.tone} tone · escalates below {f.escalation_threshold}% groundedness</p>
        </div>
      </div>
      <div className='mt-6 bg-rose-50 rounded-3xl ring-1 ring-rose-200 p-6'>
        <h2 className='font-display font-bold text-rose-800'>Workspace</h2>
        <p className='text-sm text-rose-700/70 mt-1'>Archive hides the workspace from member lists (data kept, reversible by API). Deleting permanently destroys the workspace and all its data — export first if you need a copy.</p>
        {wsError && <div role='alert' className='mt-3 bg-white/70 ring-1 ring-rose-300 text-rose-700 rounded-xl px-3 py-2 text-sm'>{wsError}</div>}
        <div className='flex flex-wrap gap-2 mt-4'>
          <button disabled={!!wsBusy} onClick={archiveWorkspace} className='bg-white ring-1 ring-rose-300 text-rose-700 px-4 py-2.5 rounded-xl text-sm font-bold disabled:opacity-50'>{wsBusy === 'archive' ? 'Archiving…' : 'Archive workspace'}</button>
          <button disabled={!!wsBusy} onClick={deleteWorkspace} className='bg-rose-600 text-white px-4 py-2.5 rounded-xl text-sm font-bold disabled:opacity-50'>{wsBusy === 'delete' ? 'Deleting…' : 'Delete workspace permanently'}</button>
        </div>
      </div>
    </div>
  );
}
