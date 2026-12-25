import { useEffect, useState } from 'react';
import { Save, Bot, UserPlus, Trash2 } from 'lucide-react';
import { apiFetch, apiJson, asArray } from '../lib/api';

const ROLES = ['owner', 'admin', 'agent', 'analyst', 'viewer'];

export function Team({ focus }: { focus?: 'agents' | 'members' } = {}) {
  const [members, setMembers] = useState<any[]>([]);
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
      setEmail('');
    } catch (err: any) { setNotice(`Invite failed: ${err?.message || err}`); }
    finally { setBusy(false); }
  };

  const setMemberRole = async (userId: string, r: string) => {
    try { await apiJson('/api/workspaces?action=member', { method: 'PUT', body: { user_id: userId, role: r } }); load(); }
    catch (err: any) { setNotice(`Role change failed: ${err?.message || err}`); }
  };
  const removeMember = async (userId: string) => {
    if (!confirm('Remove this member from the workspace?')) return;
    try { await apiJson('/api/workspaces?action=member', { method: 'DELETE', body: { user_id: userId } }); load(); }
    catch (err: any) { setNotice(`Remove failed: ${err?.message || err}`); }
  };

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
            </div>
          ))}
          {members.length === 0 && <p className='text-slate-400 text-sm'>No members loaded (check permissions — members:read is required).</p>}
        </div>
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
    </div>
  );
}
