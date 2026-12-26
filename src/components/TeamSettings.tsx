import { useEffect, useState } from 'react';
import { Bot, PlayCircle, Plus, Save, Trash2, UserPlus } from 'lucide-react';
import { apiJson, asArray, getWorkspaceId } from '../lib/api';
import { useAuth } from '../lib/auth-state';
import { Badge, Button, ConfirmDialog, Field, Input, Modal, Select, Textarea } from './ui';
import { toast, toastError } from '../lib/toast';
import { useRouterGo } from '../lib/nav';

const ROLES = ['owner', 'admin', 'agent', 'analyst', 'viewer'];
const AGENT_STATUSES = ['online', 'away', 'offline'];
const PROVIDERS: [string, string][] = [
  ['', 'Server default provider'],
  ['openai', 'OpenAI'],
  ['anthropic', 'Anthropic'],
  ['gemini', 'Google Gemini'],
  ['openai-compatible', 'OpenAI-compatible endpoint'],
];
const TONES = ['Friendly', 'Professional', 'Concise', 'Playful'];

interface ConfirmState { title: string; body: string; confirmLabel: string; danger?: boolean; action: () => Promise<void> }

const emptyAgent = {
  name: '', job_title: '', role: '', tone: 'Friendly', welcome_message: '', fallback_message: '',
  system_instructions: '', escalation_threshold: 35, ai_provider: '', ai_model: '', language: '', status: 'online',
};

export function Team({ focus }: { focus?: 'agents' | 'members' } = {}) {
  const auth = useAuth();
  const go = useRouterGo();
  const [members, setMembers] = useState<any[]>([]);
  const [invites, setInvites] = useState<any[]>([]);
  const [agents, setAgents] = useState<any[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('agent');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const [agentFormOpen, setAgentFormOpen] = useState(false);
  const [editingAgent, setEditingAgent] = useState<any>(null);
  const [agentForm, setAgentForm] = useState({ ...emptyAgent });
  const [agentError, setAgentError] = useState('');
  const [agentBusy, setAgentBusy] = useState(false);

  useEffect(() => {
    if (focus === 'agents') document.getElementById('ai-agents')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [focus]);

  const load = () => {
    apiJson('/api/workspaces?action=members').then((d) => setMembers(asArray(d))).catch(() => setMembers([]));
    apiJson('/api/workspaces?action=invites').then((d) => setInvites(asArray(d))).catch(() => setInvites([]));
    apiJson('/api/agents').then((d) => setAgents(asArray(d))).catch(() => setAgents([]));
  };
  useEffect(() => { load(); }, []);

  const askConfirm = (c: ConfirmState) => setConfirm(c);
  const runConfirm = async () => {
    if (!confirm) return;
    setConfirmBusy(true);
    try { await confirm.action(); }
    finally { setConfirmBusy(false); setConfirm(null); }
  };

  const invite = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setNotice('');
    try {
      const r = await apiJson<any>('/api/workspaces?action=invite', { method: 'POST', body: { email, role } });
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

  const selfRole = members.find((m) => m.user_id === auth.user?.id)?.role;

  /* ------------------------------ Agents CRUD ------------------------------ */
  const openCreateAgent = () => { setEditingAgent(null); setAgentForm({ ...emptyAgent }); setAgentError(''); setAgentFormOpen(true); };
  const openEditAgent = (a: any) => {
    setEditingAgent(a);
    setAgentForm({
      name: a.name || '', job_title: a.job_title || '', role: a.role || '', tone: a.tone || 'Friendly',
      welcome_message: a.welcome_message || '', fallback_message: a.fallback_message || '',
      system_instructions: a.system_instructions || '', escalation_threshold: a.escalation_threshold ?? 35,
      ai_provider: a.ai_provider || '', ai_model: a.ai_model || '', language: a.language || '', status: a.status || 'online',
    });
    setAgentError(''); setAgentFormOpen(true);
  };

  const saveAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    setAgentError('');
    if (!agentForm.name.trim()) { setAgentError('Name is required.'); return; }
    setAgentBusy(true);
    try {
      const body: any = { ...agentForm, name: agentForm.name.trim(), ai_provider: agentForm.ai_provider || undefined };
      if (editingAgent) {
        await apiJson('/api/agents', { method: 'PUT', body: { id: editingAgent.id, ...body } });
        toast(`Agent “${body.name}” updated`);
      } else {
        await apiJson('/api/agents', { method: 'POST', body });
        toast(`Agent “${body.name}” created`);
      }
      setAgentFormOpen(false);
      load();
    } catch (err: any) {
      setAgentError(err?.message || 'Save failed');
    } finally { setAgentBusy(false); }
  };

  const setAgentStatus = async (a: any, status: string) => {
    try {
      await apiJson('/api/agents', { method: 'PUT', body: { id: a.id, status } });
      toast(`“${a.name}” is now ${status}`);
      load();
    } catch (err: any) { toastError(err, 'Status change failed'); }
  };

  const deleteAgent = (a: any) => askConfirm({
    title: 'Delete this AI agent?',
    body: `“${a.name}” and its configuration will be permanently deleted. If the widget points at this agent, it falls back to the workspace default agent.`,
    confirmLabel: 'Delete agent',
    danger: true,
    action: async () => {
      try { await apiJson('/api/agents', { method: 'DELETE', body: { id: a.id } }); toast(`Agent “${a.name}” deleted`); load(); }
      catch (err) { toastError(err, 'Delete failed'); }
    },
  });

  const form = agentForm;
  const setF = (p: Partial<typeof emptyAgent>) => setAgentForm((f) => ({ ...f, ...p }));

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1200px] mx-auto space-y-8'>
      <div>
        <h1 className='font-display text-2xl sm:text-3xl font-bold'>Team</h1>
        <p className='text-slate-500 mt-1'>Workspace members and roles (owner · admin · agent · analyst · viewer). AI agents are configured separately below.</p>
        {notice && <div role='status' className='mt-4 bg-amber-50 ring-1 ring-amber-200 text-amber-900 rounded-2xl px-4 py-3 text-sm break-words'>{notice}</div>}
        <form onSubmit={invite} className='mt-5 bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-4 flex flex-wrap gap-2 items-end'>
          <Field label='Invite by email' className='flex-1 min-w-[220px]'>
            <Input required type='email' value={email} onChange={(e) => setEmail(e.target.value)} placeholder='teammate@company.com' className='mt-1' />
          </Field>
          <Field label='Role'>
            <Select value={role} onChange={(e) => setRole(e.target.value)} className='mt-1 capitalize'>
              {ROLES.filter((r) => r !== 'owner').map((r) => <option key={r}>{r}</option>)}
            </Select>
          </Field>
          <Button type='submit' loading={busy}><UserPlus size={16} /> Create invite</Button>
        </form>
        <div className='grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-4'>
          {members.map((m) => (
            <div key={m.user_id} className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5'>
              <div className='flex gap-3 items-center'>
                <div className='w-11 h-11 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white grid place-items-center font-bold text-xs shrink-0'>{(m.profile?.display_name || m.profile?.email || '?').slice(0, 2).toUpperCase()}</div>
                <div className='min-w-0'><div className='font-bold truncate'>{m.profile?.display_name || 'Member'}</div><div className='text-xs text-slate-500 truncate'>{m.profile?.email || m.user_id}</div></div>
                {m.user_id === auth.user?.id && <Badge tone='violet' className='ml-auto shrink-0'>You</Badge>}
              </div>
              <div className='flex gap-2 mt-4 items-center'>
                <Select aria-label={`Role for ${m.profile?.email || 'member'}`} value={m.role} disabled={m.user_id === auth.user?.id} onChange={(e) => setMemberRole(m.user_id, e.target.value)} className='capitalize flex-1 !mt-0'>
                  {ROLES.map((r) => <option key={r}>{r}</option>)}
                </Select>
                {m.user_id !== auth.user?.id && (
                  <Button variant='dangerOutline' size='sm' aria-label={`Remove ${m.profile?.email || 'member'}`} title='Remove member'
                    onClick={() => askConfirm({
                      title: 'Remove this member?',
                      body: `${m.profile?.display_name || m.profile?.email || 'This member'} will lose access to this workspace immediately. Their past messages remain.`,
                      confirmLabel: 'Remove member', danger: true,
                      action: async () => {
                        try { await apiJson('/api/workspaces?action=member', { method: 'DELETE', body: { user_id: m.user_id } }); setNotice('Member removed.'); load(); }
                        catch (err: any) { setNotice(`Remove failed: ${err?.message || err}`); }
                      },
                    })} className='px-2.5'><Trash2 size={15} /></Button>
                )}
              </div>
              {m.user_id === auth.user?.id && <p className='text-[11px] text-slate-400 mt-2'>Your own role can only be changed by another owner/admin.</p>}
              {selfRole === 'owner' && m.user_id !== auth.user?.id && m.role !== 'owner' && (
                <button onClick={() => askConfirm({
                  title: 'Transfer workspace ownership?',
                  body: `Make ${m.profile?.display_name || m.profile?.email} the owner? You will become an admin. This is recorded in the audit log.`,
                  confirmLabel: 'Transfer ownership',
                  action: async () => {
                    try { await apiJson('/api/workspaces?action=transfer-ownership', { method: 'POST', body: { user_id: m.user_id } }); setNotice('Ownership transferred. Reloading…'); setTimeout(() => window.location.reload(), 800); }
                    catch (err: any) { setNotice(`Transfer failed: ${err?.message || err}`); }
                  },
                })} className='w-full mt-2 py-1.5 rounded-lg text-xs font-bold ring-1 ring-violet-300 text-violet-700 hover:bg-violet-50'>Make owner (transfer ownership)</button>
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
                  {i.status === 'pending' && <button onClick={() => void cancelInvite(i.id)} className='ml-auto text-xs font-bold text-rose-600 hover:underline'>Cancel invite</button>}
                </li>
              ))}
            </ul>
          </div>
        )}
        <button onClick={() => askConfirm({
          title: 'Leave this workspace?',
          body: 'You will lose access to its data. (Owners must transfer ownership first — the server will refuse otherwise.)',
          confirmLabel: 'Leave workspace', danger: true,
          action: async () => {
            try { await apiJson('/api/workspaces?action=leave', { method: 'POST', body: {} }); window.location.reload(); }
            catch (err: any) { setNotice(`Leave failed: ${err?.message || err}`); }
          },
        })} className='mt-4 text-sm font-bold text-rose-600 hover:underline'>Leave this workspace</button>
      </div>

      <div>
        <div className='flex flex-wrap items-end justify-between gap-3'>
          <div>
            <h2 id='ai-agents' className='font-display text-2xl font-bold scroll-mt-24'>AI agents</h2>
            <p className='text-slate-500 mt-1'>Each agent has its own personality, instructions and model routing. Routing picks the first <b>online</b> agent unless the widget/playground selects one.</p>
          </div>
          <Button onClick={openCreateAgent}><Plus size={16} /> New agent</Button>
        </div>
        <div className='grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-4'>
          {agents.map((a) => (
            <div key={a.id} className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5 flex flex-col'>
              <div className='flex gap-3 items-start'>
                <div className='w-11 h-11 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white grid place-items-center font-bold shrink-0'>{String(a.name || '?').split(' ').map((x: string) => x[0]).join('').slice(0, 2).toUpperCase()}</div>
                <div className='min-w-0 flex-1'>
                  <div className='font-bold truncate'>{a.name}</div>
                  <div className='text-xs text-slate-500 truncate'>{a.job_title || a.role || 'Support agent'} · {a.ai_provider || 'server-default provider'}{a.ai_model ? ` · ${a.ai_model}` : ''}</div>
                </div>
                <Badge tone={a.status === 'online' ? 'emerald' : a.status === 'away' ? 'amber' : 'slate'}>{a.status || 'offline'}</Badge>
              </div>
              {a.system_instructions && <p className='text-xs text-slate-500 line-clamp-2 mt-3'>{a.system_instructions}</p>}
              <div className='mt-auto pt-4 space-y-2'>
                <div className='flex gap-2 items-center'>
                  <label className='text-xs font-bold text-slate-500' htmlFor={`agent-status-${a.id}`}>Status</label>
                  <Select id={`agent-status-${a.id}`} value={a.status || 'offline'} onChange={(e) => void setAgentStatus(a, e.target.value)} className='!mt-0 flex-1 capitalize'>
                    {AGENT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </Select>
                </div>
                <div className='flex gap-2'>
                  <Button variant='dark' size='sm' className='flex-1' onClick={() => openEditAgent(a)}>Configure</Button>
                  <Button variant='secondary' size='sm' onClick={() => go('playground')} aria-label={`Test ${a.name} in the Playground`} title='Test in Playground'><PlayCircle size={15} /></Button>
                  <Button variant='dangerOutline' size='sm' className='px-2.5' onClick={() => deleteAgent(a)} aria-label={`Delete ${a.name}`} title='Delete agent'><Trash2 size={15} /></Button>
                </div>
              </div>
            </div>
          ))}
          {agents.length === 0 && <p className='text-slate-400 text-sm'>No AI agents yet — create your first one.</p>}
        </div>
      </div>

      <Modal open={agentFormOpen} onClose={() => setAgentFormOpen(false)} title={editingAgent ? `Configure “${editingAgent.name}”` : 'Create AI agent'} wide>
        <form onSubmit={saveAgent} className='space-y-4'>
          {agentError && <p role='alert' className='text-sm font-semibold text-rose-700 bg-rose-50 ring-1 ring-rose-200 rounded-xl px-4 py-3'>{agentError}</p>}
          <div className='grid sm:grid-cols-2 gap-3'>
            <Field label='Name (displayed to staff)' required>
              <Input value={form.name} onChange={(e) => setF({ name: e.target.value })} placeholder='e.g. Support Assistant' maxLength={120} required />
            </Field>
            <Field label='Job title / role label'>
              <Input value={form.job_title} onChange={(e) => setF({ job_title: e.target.value })} placeholder='e.g. Customer Support' maxLength={120} />
            </Field>
          </div>
          <Field label='System instructions' hint='Extra instructions prepended to every answer (max 8000 characters). Keep factual company rules here — knowledge itself belongs in the Knowledge Base.'>
            <Textarea rows={4} value={form.system_instructions} onChange={(e) => setF({ system_instructions: e.target.value })} maxLength={8000} placeholder='You are… Always offer… Never promise…' />
          </Field>
          <div className='grid sm:grid-cols-2 gap-3'>
            <Field label='Welcome message'>
              <Textarea rows={2} value={form.welcome_message} onChange={(e) => setF({ welcome_message: e.target.value })} maxLength={2000} />
            </Field>
            <Field label='Fallback / escalation message'>
              <Textarea rows={2} value={form.fallback_message} onChange={(e) => setF({ fallback_message: e.target.value })} maxLength={2000} />
            </Field>
          </div>
          <div className='grid sm:grid-cols-3 gap-3'>
            <Field label='Tone'>
              <Select value={TONES.includes(form.tone) ? form.tone : ''} onChange={(e) => setF({ tone: e.target.value })} className='capitalize'>
                {!TONES.includes(form.tone) && <option value='' disabled>{form.tone || 'Custom'}</option>}
                {TONES.map((t) => <option key={t} value={t}>{t}</option>)}
              </Select>
            </Field>
            <Field label='Language (BCP-47)' hint='e.g. en, en-GB, de'>
              <Input value={form.language} onChange={(e) => setF({ language: e.target.value })} placeholder='en' maxLength={40} />
            </Field>
            <Field label='Status'>
              <Select value={form.status} onChange={(e) => setF({ status: e.target.value })} className='capitalize'>
                {AGENT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </Select>
            </Field>
          </div>
          <div>
            <label className='block text-xs font-bold text-slate-700 flex justify-between'>Escalate below <span className='text-violet-600 font-bold'>{form.escalation_threshold}% groundedness</span></label>
            <input type='range' min={0} max={100} value={form.escalation_threshold} onChange={(e) => setF({ escalation_threshold: Number(e.target.value) })} className='w-full accent-violet-600 mt-2' aria-label='Escalation threshold percent' />
            <span className='text-xs text-slate-400'>Groundedness measures how much of the AI's answer vocabulary appears in retrieved knowledge. Lower = AI answers more; higher = humans step in sooner. It is a heuristic signal, not a confidence probability.</span>
          </div>
          <div className='grid sm:grid-cols-2 gap-3'>
            <Field label='AI provider' hint='Credentials stay on the server — nothing secret is stored in the browser. “Server default” uses the provider configured by your operator.'>
              <Select value={form.ai_provider} onChange={(e) => setF({ ai_provider: e.target.value })}>
                {PROVIDERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </Field>
            <Field label='Model (optional)' hint='Leave empty for the provider default for this deployment.'>
              <Input value={form.ai_model} onChange={(e) => setF({ ai_model: e.target.value })} placeholder='provider default' maxLength={120} />
            </Field>
          </div>
          <div className='flex justify-end gap-2 pt-1'>
            <Button type='button' variant='secondary' onClick={() => setAgentFormOpen(false)} disabled={agentBusy}>Cancel</Button>
            <Button type='submit' loading={agentBusy}><Bot size={15} /> {editingAgent ? 'Save agent' : 'Create agent'}</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        onConfirm={runConfirm}
        title={confirm?.title || ''}
        body={confirm?.body || ''}
        confirmLabel={confirm?.confirmLabel || 'Confirm'}
        danger={confirm?.danger}
        busy={confirmBusy}
      />
    </div>
  );
}

export function Settings() {
  const [f, setF] = useState<any>(null);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [wsName, setWsName] = useState('');
  const [wsBusy, setWsBusy] = useState('');
  const [wsError, setWsError] = useState('');
  const [confirmDeleteWs, setConfirmDeleteWs] = useState(false);

  const loadSettings = () => {
    apiJson<any>('/api/settings').then(setF).catch((e) => setLoadError(e?.message || 'Could not load bot settings'));
  };
  useEffect(() => { loadSettings(); }, []);
  useEffect(() => {
    apiJson<any>('/api/workspaces?include_archived=1').then((rows: any) => {
      const mine = (Array.isArray(rows) ? rows : []).find((r: any) => r.id === getWorkspaceId());
      if (mine) setWsName(mine.name || '');
    }).catch(() => {});
  }, []);

  const archiveWorkspace = async () => {
    setWsBusy('archive'); setWsError('');
    try { await apiJson('/api/workspaces?action=archive', { method: 'POST', body: {} }); window.location.reload(); }
    catch (err: any) { setWsError(err?.message || 'Archive failed'); }
    finally { setWsBusy(''); }
  };
  const deleteWorkspace = async () => {
    setWsBusy('delete'); setWsError('');
    try {
      await apiJson('/api/workspaces', { method: 'DELETE', body: { confirm_name: wsName } });
      window.location.reload();
    } catch (err: any) { setWsError(err?.message || 'Delete failed'); setConfirmDeleteWs(false); }
    finally { setWsBusy(''); }
  };

  if (loadError && !f) {
    return (
      <div className='p-4 sm:p-6'>
        <div role='alert' className='bg-rose-50 ring-1 ring-rose-200 text-rose-800 rounded-2xl p-5 text-sm flex flex-wrap items-center gap-3'>
          <span className='flex-1'>Bot settings unavailable: {loadError}</span>
          <Button variant='secondary' size='sm' onClick={() => { setLoadError(''); loadSettings(); }}>Retry</Button>
        </div>
      </div>
    );
  }
  if (!f) return <div className='p-8 text-slate-500 text-sm'>Loading settings…</div>;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true); setSaveError(''); setSaved(false);
    try {
      const updated = await apiJson<any>('/api/settings', {
        method: 'PUT',
        body: { bot_name: f.bot_name, welcome_message: f.welcome_message, fallback_message: f.fallback_message, tone: f.tone, escalation_threshold: f.escalation_threshold, working_hours: f.working_hours },
      });
      setF(updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err: any) {
      // FIX (03.14): never show “Saved” when the server rejected the update.
      setSaveError(err?.message || 'Save failed');
    } finally { setSaving(false); }
  };

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1100px] mx-auto'>
      <h1 className='font-display text-2xl sm:text-3xl font-bold'>Bot settings</h1>
      <p className='text-slate-500 mt-1'>Workspace-wide defaults for the AI. Per-agent overrides live under AI Agents.</p>
      <div className='grid lg:grid-cols-[1fr_320px] gap-5 mt-6 items-start'>
        <form onSubmit={save} className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-6 space-y-4'>
          {saveError && <p role='alert' className='bg-rose-50 ring-1 ring-rose-200 text-rose-800 rounded-xl px-4 py-3 text-sm font-semibold'>Save failed: {saveError} — your changes were NOT applied.</p>}
          <Field label='Bot name'><Input value={f.bot_name || ''} onChange={(e) => setF({ ...f, bot_name: e.target.value })} /></Field>
          <Field label='Welcome message'><Textarea rows={2} value={f.welcome_message || ''} onChange={(e) => setF({ ...f, welcome_message: e.target.value })} /></Field>
          <Field label='Fallback / escalation message'><Textarea rows={3} value={f.fallback_message || ''} onChange={(e) => setF({ ...f, fallback_message: e.target.value })} /></Field>
          <div className='grid sm:grid-cols-2 gap-3'>
            <Field label='Tone'>
              <Select value={f.tone || 'Friendly'} onChange={(e) => setF({ ...f, tone: e.target.value })}>
                <option>Friendly</option><option>Professional</option><option>Concise</option><option>Playful</option>
              </Select>
            </Field>
            <Field label='Working hours label'><Input value={f.working_hours || ''} onChange={(e) => setF({ ...f, working_hours: e.target.value })} placeholder='Mon–Fri 9:00–17:00' /></Field>
          </div>
          <div>
            <label className='block text-xs font-bold text-slate-700 flex justify-between'>Escalate below <span className='text-violet-600 font-bold'>{f.escalation_threshold}% groundedness</span></label>
            <input type='range' min={0} max={90} value={f.escalation_threshold ?? 35} onChange={(e) => setF({ ...f, escalation_threshold: Number(e.target.value) })} className='w-full accent-violet-600 mt-2' aria-label='Workspace escalation threshold percent' />
            <span className='text-xs text-slate-400'>Groundedness measures how much of the AI's answer vocabulary appears in retrieved knowledge. Lower = AI answers more; higher = humans step in sooner. It is a heuristic signal, not a confidence probability.</span>
          </div>
          <Button type='submit' variant='dark' loading={saving}><Save size={17} /> {saved ? 'Saved ✓' : 'Save settings'}</Button>
        </form>
        <div className='bg-slate-950 text-white rounded-3xl p-5 lg:sticky lg:top-24'>
          <div className='flex gap-3 items-center'><div className='w-10 h-10 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 grid place-items-center'><Bot /></div><div><b>{f.bot_name || 'Resolve AI'}</b><div className='text-xs text-emerald-300'>● Online</div></div></div>
          <div className='bg-white text-slate-800 rounded-3xl rounded-bl-md p-4 mt-4 text-sm'>{f.welcome_message || '—'}</div>
          <p className='text-xs text-white/50 mt-3'>Live preview · {f.tone} tone · escalates below {f.escalation_threshold}% groundedness</p>
        </div>
      </div>
      <div className='mt-6 bg-rose-50 rounded-3xl ring-1 ring-rose-200 p-6'>
        <h2 className='font-display font-bold text-rose-800'>Workspace</h2>
        <p className='text-sm text-rose-700/70 mt-1'>Archive hides the workspace from member lists (data kept, reversible by API). Deleting permanently destroys the workspace and all its data — export first if you need a copy.</p>
        {wsError && <div role='alert' className='mt-3 bg-white/70 ring-1 ring-rose-300 text-rose-700 rounded-xl px-3 py-2 text-sm'>{wsError}</div>}
        <div className='flex flex-wrap gap-2 mt-4'>
          <button disabled={!!wsBusy} onClick={() => void archiveWorkspace()} className='bg-white ring-1 ring-rose-300 text-rose-700 px-4 py-2.5 rounded-xl text-sm font-bold disabled:opacity-50'>{wsBusy === 'archive' ? 'Archiving…' : 'Archive workspace'}</button>
          <button disabled={!!wsBusy} onClick={() => setConfirmDeleteWs(true)} className='bg-rose-600 text-white px-4 py-2.5 rounded-xl text-sm font-bold disabled:opacity-50'>{wsBusy === 'delete' ? 'Deleting…' : 'Delete workspace permanently'}</button>
        </div>
      </div>
      <ConfirmDialog
        open={confirmDeleteWs}
        onClose={() => setConfirmDeleteWs(false)}
        onConfirm={deleteWorkspace}
        title='Permanently delete this workspace?'
        body={<>This destroys the workspace “{wsName}” and all its data. This cannot be undone — export your data first if you need a copy.</>}
        confirmLabel='Delete workspace forever'
        danger
        busy={wsBusy === 'delete'}
        requireText={wsName || undefined}
      />
    </div>
  );
}
