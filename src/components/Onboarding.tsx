import { useState } from 'react';
import { Building2, Bot, BookOpen, CheckCircle2, ArrowRight, SkipForward, MessageSquare } from 'lucide-react';
import { apiJson, setWorkspaceId } from '../lib/api';

/** Guided onboarding: workspace → AI agent → first knowledge → done.
 * Every step calls the real API; finishing requires a workspace at minimum. */
export default function Onboarding({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [wsName, setWsName] = useState('');
  const [agentName, setAgentName] = useState('Support Assistant');
  const [kbTitle, setKbTitle] = useState('');
  const [kbContent, setKbContent] = useState('');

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
    const ws = await apiJson('/api/workspaces', { method: 'POST', body: { name: wsName.trim() } });
    setWorkspaceId(ws.id);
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

  return (
    <div className='min-h-screen bg-[#F4F5FA] grid place-items-center p-4'>
      <div className='w-full max-w-xl bg-white rounded-[28px] ring-1 ring-slate-200 shadow-xl p-6 sm:p-8'>
        <div className='flex items-center gap-3'>
          <div className='w-10 h-10 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 grid place-items-center text-white'><MessageSquare size={20} /></div>
          <div><div className='font-display font-bold text-lg leading-none'>Welcome to ResolveAI</div><div className='text-xs text-slate-400'>Set up your first workspace — about a minute.</div></div>
        </div>

        <ol className='flex gap-2 mt-6' aria-label='Onboarding progress'>
          {steps.map((s, i) => (
            <li key={s.label} className={`flex-1 rounded-xl px-2 py-2 text-center text-[11px] font-bold ${i < step ? 'bg-emerald-50 text-emerald-700' : i === step ? 'bg-violet-600 text-white' : 'bg-slate-50 text-slate-400'}`}>
              <s.icon size={14} className='mx-auto mb-1' />{s.label}
            </li>
          ))}
        </ol>

        {error && <div role='alert' className='mt-4 bg-rose-50 ring-1 ring-rose-200 text-rose-700 rounded-xl px-3 py-2.5 text-sm'>{error}</div>}

        {step === 0 && (
          <div className='mt-6 space-y-4'>
            <label className='block'><span className='text-xs font-bold'>Business / workspace name</span><input autoFocus value={wsName} onChange={(e) => setWsName(e.target.value)} placeholder='e.g. Acme Store' className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5' /></label>
            <p className='text-xs text-slate-400'>Your workspace gets its own isolated data, team, agents, knowledge and billing. You are the owner. A free-trial subscription is created automatically.</p>
            <button disabled={busy || !wsName.trim()} onClick={createWorkspace} className='w-full bg-violet-600 disabled:opacity-50 text-white font-bold py-2.5 rounded-xl flex gap-2 items-center justify-center'>{busy ? 'Creating…' : <>Create workspace <ArrowRight size={16} /></>}</button>
          </div>
        )}
        {step === 1 && (
          <div className='mt-6 space-y-4'>
            <label className='block'><span className='text-xs font-bold'>AI agent name</span><input autoFocus value={agentName} onChange={(e) => setAgentName(e.target.value)} className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5' /></label>
            <p className='text-xs text-slate-400'>The AI provider and model come from your server configuration (OPENAI_API_KEY / ANTHROPIC_API_KEY / GEMINI_API_KEY). No provider configured? The agent is still created — chat will honestly report that, never fake an answer.</p>
            <div className='flex gap-2'>
              <button disabled={busy || !agentName.trim()} onClick={createAgent} className='flex-1 bg-violet-600 disabled:opacity-50 text-white font-bold py-2.5 rounded-xl'>{busy ? 'Creating…' : 'Create agent'}</button>
              <button disabled={busy} onClick={() => setStep(2)} className='px-4 ring-1 ring-slate-200 rounded-xl text-sm font-bold flex gap-1 items-center'><SkipForward size={15} /> Skip</button>
            </div>
          </div>
        )}
        {step === 2 && (
          <div className='mt-6 space-y-4'>
            <label className='block'><span className='text-xs font-bold'>First knowledge title</span><input value={kbTitle} onChange={(e) => setKbTitle(e.target.value)} placeholder='e.g. Shipping & returns' className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5' /></label>
            <label className='block'><span className='text-xs font-bold'>Knowledge text</span><textarea rows={6} value={kbContent} onChange={(e) => setKbContent(e.target.value)} placeholder='Paste your policy / FAQ text here. The AI will answer only from sources like this…' className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5' /></label>
            <div className='flex gap-2'>
              <button disabled={busy || !kbTitle.trim() || !kbContent.trim()} onClick={addKnowledge} className='flex-1 bg-violet-600 disabled:opacity-50 text-white font-bold py-2.5 rounded-xl'>{busy ? 'Indexing…' : 'Add & index knowledge'}</button>
              <button disabled={busy} onClick={() => setStep(3)} className='px-4 ring-1 ring-slate-200 rounded-xl text-sm font-bold flex gap-1 items-center'><SkipForward size={15} /> Skip</button>
            </div>
            <p className='text-xs text-slate-400'>You can also upload PDF/DOCX or a website URL later from Knowledge → Add source.</p>
          </div>
        )}
        {step === 3 && (
          <div className='mt-6 text-center space-y-3'>
            <CheckCircle2 size={40} className='mx-auto text-emerald-500' />
            <h2 className='font-display text-xl font-bold'>Workspace ready</h2>
            <p className='text-sm text-slate-500'>Next: test your agent in the Playground, customize the widget and paste the install snippet on your site, then pick a plan when you're ready to grow.</p>
            <button onClick={onDone} className='w-full bg-violet-600 text-white font-bold py-2.5 rounded-xl'>Open dashboard</button>
          </div>
        )}
      </div>
    </div>
  );
}
