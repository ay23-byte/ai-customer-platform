import { useEffect, useRef, useState } from 'react';
import { Bot, Send, AlertTriangle, BookOpen, RotateCcw } from 'lucide-react';
import { apiFetch } from '../lib/api';

const suggestions = ['What is your refund policy?', 'How long does shipping take?', 'How do I reset my password?', 'Can I speak to a human about a damaged item?', 'Do you offer discounts for schools?'];

export default function Playground({ go }: { go: (v: any) => void }) {
  const [msgs, setMsgs] = useState<any[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<any>(null);
  const [bot, setBot] = useState<any>(null);
  const [convId, setConvId] = useState<string | null>(null);
  const endRef = useRef<any>(null);

  useEffect(() => {
    apiFetch('/api/settings').then((r) => r.json()).then((d) => { setBot(d); if (d?.welcome_message) setMsgs([{ sender: 'ai', content: d.welcome_message }]); }).catch(() => {});
  }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs, busy]);

  const ask = async (q?: string) => {
    const question = (q || input).trim();
    if (!question || busy) return;
    setInput('');
    setMsgs((m) => [...m, { sender: 'customer', content: question }]);
    setBusy(true);
    try {
      const r = await apiFetch('/api/chat', { method: 'POST', body: JSON.stringify({ question, conversation_id: convId || undefined }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        const msg = d?.error?.code === 'ai_provider_not_configured'
          ? 'No AI provider is configured on this server yet (set OPENAI_API_KEY, ANTHROPIC_API_KEY or GEMINI_API_KEY). ResolveAI will not fake an answer.'
          : d?.error?.code === 'usage_limit_exceeded'
            ? `Monthly AI message limit reached. ${d?.error?.message || ''}`
            : `Error: ${d?.error?.message || `HTTP ${r.status}`}`;
        setMsgs((m) => [...m, { sender: 'ai', content: msg, isError: true }]);
        return;
      }
      setLast(d);
      if (d.conversation_id) setConvId(d.conversation_id);
      setMsgs((m) => [...m, { sender: 'ai', content: d.answer, escalated: d.escalated, citations: d.citations, groundedness: d.groundedness }]);
    } catch {
      setMsgs((m) => [...m, { sender: 'ai', content: 'Network error — please try again.', isError: true }]);
    } finally { setBusy(false); }
  };

  const reset = () => { setMsgs(bot?.welcome_message ? [{ sender: 'ai', content: bot.welcome_message }] : []); setLast(null); setConvId(null); };

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1400px] mx-auto'>
      <div className='flex flex-wrap justify-between gap-3'>
        <div><h1 className='font-display text-3xl font-bold'>Chatbot playground</h1><p className='text-slate-500 mt-1'>Live test against your real knowledge and configured AI provider. Answers are grounded in retrieved sources — or escalated.</p></div>
        <button onClick={reset} className='h-fit flex gap-2 bg-white ring-1 ring-slate-200 px-4 py-2.5 rounded-xl font-bold text-sm'><RotateCcw size={16} /> New session</button>
      </div>
      <div className='grid lg:grid-cols-[1fr_340px] gap-5 mt-6 items-start'>
        <div className='bg-white rounded-[28px] ring-1 ring-slate-200 shadow-xl overflow-hidden'>
          <div className='bg-slate-950 text-white p-4 flex items-center gap-3'>
            <div className='w-11 h-11 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 grid place-items-center'><Bot /></div>
            <div className='flex-1'><div className='font-display font-bold'>{bot?.bot_name || 'Resolve AI'}</div><div className='text-xs text-emerald-300'>● Authenticated test session{convId ? ` · conversation ${String(convId).slice(0, 8)}…` : ''}</div></div>
            <span className='text-[11px] bg-white/10 px-2 py-1 rounded-full'>Playground (staff)</span>
          </div>
          <div className='h-[480px] overflow-auto p-4 space-y-3 bg-gradient-to-b from-slate-50 to-white'>
            {msgs.map((m, i) => (
              <div key={i} className={`flex ${m.sender === 'customer' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[82%] px-4 py-3 rounded-3xl text-sm leading-relaxed whitespace-pre-wrap ${m.sender === 'customer' ? 'bg-slate-950 text-white rounded-br-md' : m.isError ? 'bg-rose-50 ring-1 ring-rose-200 text-rose-800 rounded-bl-md' : 'bg-white ring-1 ring-slate-200 rounded-bl-md shadow-sm'}`}>
                  {m.sender === 'ai' && !m.isError && (
                    <div className='flex flex-wrap gap-1.5 mb-2'>
                      <span className='text-[10px] font-bold bg-violet-50 text-violet-700 px-2 py-0.5 rounded-full'>AI ANSWER</span>
                      {m.groundedness && <span title='Share of answer content words found in retrieved knowledge (heuristic, not a probability)' className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${m.escalated ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>groundedness {Math.round(Number(m.groundedness.score ?? m.groundedness) * 100)}%</span>}
                      {m.citations?.[0]?.title && <span className='text-[10px] font-bold bg-amber-50 text-amber-700 px-2 py-0.5 rounded-full'>Source: {m.citations[0].title}</span>}
                      {m.escalated && <span className='text-[10px] font-bold bg-rose-600 text-white px-2 py-0.5 rounded-full'>ESCALATED TO STAFF</span>}
                    </div>
                  )}
                  {m.content}
                </div>
              </div>
            ))}
            {busy && <div className='flex gap-1.5 pl-2'><span className='w-2 h-2 bg-violet-400 rounded-full animate-bounce' /><span className='w-2 h-2 bg-violet-400 rounded-full animate-bounce [animation-delay:120ms]' /><span className='w-2 h-2 bg-violet-400 rounded-full animate-bounce [animation-delay:240ms]' /></div>}
            <div ref={endRef} />
          </div>
          <div className='p-3 border-t'>
            <div className='flex gap-2 overflow-x-auto no-scrollbar pb-2'>{suggestions.map((s) => <button key={s} onClick={() => ask(s)} className='whitespace-nowrap text-xs font-semibold bg-violet-50 text-violet-700 px-3 py-2 rounded-full hover:bg-violet-100'>{s}</button>)}</div>
            <form onSubmit={(e) => { e.preventDefault(); ask(); }} className='flex gap-2'>
              <input value={input} onChange={(e) => setInput(e.target.value)} placeholder='Ask as a customer…' className='flex-1 ring-1 ring-slate-200 rounded-2xl px-4 py-3 outline-none focus:ring-violet-400' aria-label='Test question' />
              <button disabled={busy} className='bg-violet-600 disabled:opacity-50 text-white px-5 rounded-2xl font-bold flex gap-1 items-center'><Send size={16} /> Ask</button>
            </form>
          </div>
        </div>

        <div className='space-y-4'>
          <div className='bg-slate-950 text-white rounded-3xl p-5'>
            <h3 className='font-display font-bold flex gap-2'><BookOpen size={18} className='text-amber-300' /> How this answer worked</h3>
            {last ? (
              <div className='mt-4 space-y-3 text-sm'>
                {last.groundedness && (
                  <div><div className='flex justify-between text-xs text-white/60'><span>Groundedness (retrieval overlap)</span><b className='text-white'>{Math.round(Number(last.groundedness.score ?? 0) * 100)}%</b></div>
                    <div className='h-2 bg-white/15 rounded-full mt-1'><div className={`h-full rounded-full ${last.escalated ? 'bg-rose-400' : 'bg-emerald-400'}`} style={{ width: `${Math.round(Number(last.groundedness.score ?? 0) * 100)}%` }} /></div>
                    <p className='text-xs text-white/50 mt-1'>Unsupported answers below threshold are escalated instead of shown as authoritative. This is a documented heuristic, not a confidence probability.</p></div>
                )}
                {last.provider && <p className='text-xs text-white/50'>Provider: {last.provider} · model: {last.model} · tokens: {last.usage?.totalTokens ?? '—'} · est. cost: {last.estimated_cost_usd == null ? '—' : `$${Number(last.estimated_cost_usd).toFixed(5)}`}</p>}
                {last.escalated ? (
                  <div className='bg-rose-500/15 ring-1 ring-rose-400/30 rounded-2xl p-3'><b className='flex gap-1'><AlertTriangle size={15} /> Escalated to staff</b><p className='text-white/70 text-xs mt-1'>Reason: {last.escalation_reason || 'insufficient_groundedness'} · ticket in Inbox/Tickets{last.ticket_id ? ` (${String(last.ticket_id).slice(0, 8)}…)` : ''}.</p><button onClick={() => go('tickets')} className='mt-2 bg-white text-slate-950 px-3 py-1.5 rounded-lg font-bold text-xs'>Open tickets →</button></div>
                ) : <div className='bg-emerald-500/15 ring-1 ring-emerald-400/30 rounded-2xl p-3 text-xs'>Resolved by AI from your knowledge. Logged as conversation {String(last.conversation_id || '').slice(0, 8)}…</div>}
                <div><p className='text-xs font-bold text-white/60 mb-2'>RETRIEVED SOURCES</p>{last.citations?.length ? last.citations.map((c: any, i: number) => <div key={i} className='flex gap-2 bg-white/5 rounded-xl px-3 py-2 mb-1.5'><BookOpen size={14} className='mt-0.5 text-violet-300' /><span>{c.title || '(untitled)'}</span></div>) : <p className='text-white/50 text-xs'>No matching knowledge — that is why it escalated.</p>}</div>
              </div>
            ) : <p className='text-white/60 text-sm mt-3'>Ask a question to see retrieval, provider/model, groundedness scoring and the escalation decision.</p>}
          </div>
          <div className='bg-white rounded-3xl ring-1 ring-slate-100 p-5'>
            <h3 className='font-bold'>Try an escalation</h3>
            <p className='text-sm text-slate-500 mt-1'>Ask about something <b>not</b> in your knowledge base, or ask for a human — the conversation escalates with a ticket.</p>
            <button onClick={() => ask('I would like to talk to a human support agent about a damaged item')} className='mt-3 w-full bg-rose-50 text-rose-700 font-bold py-2.5 rounded-xl text-sm'>Ask for a human →</button>
          </div>
        </div>
      </div>
    </div>
  );
}
