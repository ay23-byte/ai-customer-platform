import { useEffect, useState } from 'react';
import { Building2, Bot, BookOpen, CheckCircle2, ArrowRight, ArrowLeft, SkipForward, MessageSquare } from 'lucide-react';
import { apiJson, setWorkspaceId } from '../lib/api';

/** Guided onboarding: workspace → AI agent → first knowledge → done.
 * Every step calls the real API; finishing requires a workspace at minimum.
 * Progress is saved locally so a reload mid-setup resumes where the user
 * left off (optional steps stay skippable — never forced). */

const STORE_KEY = 'resolveai.onboarding.v1';
interface Saved { step: number; wsName: string; agentName: string; kbTitle: string; kbContent: string; wsCreated: boolean }

function readSaved(): Saved {
  const base: Saved = { step: 0, wsName: '', agentName: 'Support Assistant', kbTitle: '', kbContent: '', wsCreated: false };
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return base;
    const s = JSON.parse(raw) as Partial<Saved>;
    return {
      step: typeof s.step === 'number' ? Math.min(3, Math.max(0, s.step)) : 0,
      wsName: s.wsName || '',
      agentName: s.agentName || base.agentName,
      kbTitle: s.kbTitle || '',
      kbContent: s.kbContent || '',
      wsCreated: s.wsCreated === true,
    };
  } catch { return base; }
}

export default function Onboarding({ onDone }: { onDone: () => void }) {
  const [initial] = useState<Saved>(readSaved);
  const [step, setStep] = useState(initial.step);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [wsName, setWsName] = useState(initial.wsName);
  const [agentName, setAgentName] = useState(initial.agentName);
  const [kbTitle, setKbTitle] = useState(initial.kbTitle);
  const [kbContent, setKbContent] = useState(initial.kbContent);
  const [wsCreated, setWsCreated] = useState(initial.wsCreated);

  // Persist progress on change.
  useEffect(() => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ step, wsName, agentName, kbTitle, kbContent, wsCreated } satisfies Saved)); }
    catch { /* storage unavailable */ }
  }, [step, wsName, agentName, kbTitle, kbContent, wsCreated]);

  const steps = [
    { icon: Building2, label: 'Create workspace' },
    { icon: Bot, label: 'Create AI agent' },
    { icon: BookOpen, label: 'Add knowledge' },
    { icon: CheckCircle2, label: 'Done' },
  ];

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await fn(); }
    catch (e: any) { setError(e?.message || 'Something went wrong'); }
    finally { setBusy(false); }
  };

  const createWorkspace = () => run(async () => {
    const ws = await apiJson<any>('/api/workspaces', { method: 'POST', body: { name: wsName.trim() } });
    setWorkspaceId(ws.id);
    setWsCreated(true);
    setStep(1);
  });
  const createAgent = () => run(async () => {
    await apiJson('/api/agents', { method: 'POST', body: { name: agentName.trim(), status: 'online' } });
    setStep(2);
  });
  const addKnowledge = () => run(async () => {
    await apiJson('/api/knowledge', { method: 'POST', body: { title: kbTitle.trim(), type: 'document', category: 'General', content: kbContent } });
    setStep(3);
  });

  const finish = () => {
    try { localStorage.removeItem(STORE_KEY); } catch { /* noop */ }
    onDone();
  };

  const primaryBtn = 'flex-1 bg-violet-600 disabled:opacity-50 text-white font-bold py-2.5 rounded-xl flex gap-2 items-center justify-center';
  const ghostBtn = 'px-4 ring-1 ring-slate-200 rounded-xl text-sm font-bold flex gap-1 items-center text-slate-700';

  return (
    <div className='min-h-screen bg-[#F4F5FA] grid place-items-center p-4'>
      <div className='w-full max-w-xl bg-white rounded-[28px] ring-1 ring-slate-200 shadow-xl p-6 sm:p-8'>
        <div className='flex items-center gap-3'>
          <div className='w-10 h-10 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 grid place-items-center text-white shrink-0'><MessageSquare size={20} /></div>
          <div><div className='font-display font-bold text-lg leading-none'>Welcome to ResolveAI</div><div className='text-xs text-slate-400 mt-0.5'>Set up your first workspace — about a minute. Progress is saved on this device.</div></div>
        </div>

        <ol className='flex gap-2 mt-6' aria-label='Onboarding progress'>
          {steps.map((s, i) => (
            <li key={s.label} aria-current={i === step ? 'step' : undefined} className={`flex-1 rounded-xl px-2 py-2 text-center text-[11px] font-bold ${i < step ? 'bg-emerald-50 text-emerald-700' : i === step ? 'bg-violet-600 text-white' : 'bg-slate-50 text-slate-400'}`}>
              <s.icon size={14} className='mx-auto mb-1' aria-hidden='true' />{s.label}
            </li>
          ))}
        </ol>

        {error && <div role='alert' className='mt-4 bg-rose-50 ring-1 ring-rose-200 text-rose-700 rounded-xl px-3 py-2.5 text-sm'>{error} — your entered text is kept; fix it and retry.</div>}

        {step === 0 && (
          <form className='mt-6 space-y-4' onSubmit={(e) => { e.preventDefault(); if (wsName.trim() && !busy) void createWorkspace(); }}>
            <label className='block'><span className='text-xs font-bold'>Business / workspace name</span><input autoFocus value={wsName} onChange={(e) => setWsName(e.target.value)} placeholder='e.g. Acme Store' className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5' /></label>
            <p className='text-xs text-slate-400'>Your workspace gets its own isolated data, team, agents, knowledge and billing. You are the owner. A free-trial subscription is created automatically.</p>
            <p className='text-xs text-slate-400'>Joining an existing workspace instead? Sign in with the account you were invited with — memberships appear automatically.</p>
            <button type='submit' disabled={busy || !wsName.trim()} className={primaryBtn}>{busy ? 'Creating…' : <>Create workspace <ArrowRight size={16} /></>}</button>
          </form>
        )}
        {step === 1 && (
          <form className='mt-6 space-y-4' onSubmit={(e) => { e.preventDefault(); if (agentName.trim() && !busy) void createAgent(); }}>
            <label className='block'><span className='text-xs font-bold'>AI agent name</span><input autoFocus value={agentName} onChange={(e) => setAgentName(e.target.value)} className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5' /></label>
            <p className='text-xs text-slate-400'>The AI provider and model come from your server configuration (OPENAI_API_KEY / ANTHROPIC_API_KEY / GEMINI_API_KEY). No provider configured? The agent is still created — chat will honestly report that, never fake an answer. You can fine-tune instructions later under AI Agents.</p>
            <div className='flex gap-2 flex-wrap'>
              {!wsCreated && <button type='button' disabled={busy} onClick={() => setStep(0)} className={ghostBtn}><ArrowLeft size={15} /> Back</button>}
              <button type='submit' disabled={busy || !agentName.trim()} className={primaryBtn}>{busy ? 'Creating…' : 'Create agent'}</button>
              <button type='button' disabled={busy} onClick={() => setStep(2)} className={ghostBtn}><SkipForward size={15} /> Skip</button>
            </div>
          </form>
        )}
        {step === 2 && (
          <form className='mt-6 space-y-4' onSubmit={(e) => { e.preventDefault(); if (kbTitle.trim() && kbContent.trim() && !busy) void addKnowledge(); }}>
            <label className='block'><span className='text-xs font-bold'>First knowledge title</span><input value={kbTitle} onChange={(e) => setKbTitle(e.target.value)} placeholder='e.g. Shipping & returns' className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5' /></label>
            <label className='block'><span className='text-xs font-bold'>Knowledge text</span><textarea rows={6} value={kbContent} onChange={(e) => setKbContent(e.target.value)} placeholder='Paste your policy / FAQ text here. The AI will answer only from sources like this…' className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5' /></label>
            <div className='flex gap-2 flex-wrap'>
              <button type='button' disabled={busy} onClick={() => setStep(1)} className={ghostBtn}><ArrowLeft size={15} /> Back</button>
              <button type='submit' disabled={busy || !kbTitle.trim() || !kbContent.trim()} className={primaryBtn}>{busy ? 'Indexing…' : 'Add & index knowledge'}</button>
              <button type='button' disabled={busy} onClick={() => setStep(3)} className={ghostBtn}><SkipForward size={15} /> Skip</button>
            </div>
            <p className='text-xs text-slate-400'>You can also upload PDF/DOCX or a website URL later from Knowledge → Add source. Skipping is fine — add knowledge any time.</p>
          </form>
        )}
        {step === 3 && (
          <div className='mt-6 text-center space-y-3'>
            <CheckCircle2 size={40} className='mx-auto text-emerald-500' aria-hidden='true' />
            <h2 className='font-display text-xl font-bold'>Workspace ready</h2>
            <p className='text-sm text-slate-500'>Next: test your agent in the Playground, customize the widget and paste the install snippet on your site, then pick a plan when you're ready to grow. The dashboard checklist tracks each step.</p>
            <button onClick={finish} className='w-full bg-violet-600 text-white font-bold py-2.5 rounded-xl'>Open dashboard</button>
          </div>
        )}
      </div>
    </div>
  );
}
