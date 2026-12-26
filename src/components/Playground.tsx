import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, BookOpen, Bot, Copy, Check, RotateCcw, Send } from 'lucide-react';
import { apiFetch, apiJson, asArray } from '../lib/api';
import { Button, Select } from './ui';
import { toast } from '../lib/toast';
import type { Go } from '../App';

const MAX_QUESTION = 4000; // mirrors api/chat.js reqString max (server authoritative)
const SUGGESTIONS = ['What are your opening hours?', 'How do returns and refunds work?', 'How long does shipping take?', 'How do I reset my password?', 'Can I speak to a human about a damaged item?', 'Do you offer discounts for schools?'];

interface Msg { sender: 'customer' | 'ai'; content: string; isError?: boolean; escalated?: boolean; citations?: any[]; groundedness?: any; streaming?: boolean; errorCode?: string; retryQuestion?: string }

function friendlyError(code: string | undefined, message: string | undefined): string {
  if (code === 'ai_provider_not_configured') return 'No AI provider is configured on this server yet (set OPENAI_API_KEY, ANTHROPIC_API_KEY or GEMINI_API_KEY). ResolveAI will not fake an answer — configure a provider, then retry.';
  if (code === 'usage_limit_exceeded') return `Monthly AI message limit reached. ${message || ''}`;
  if (code === 'knowledge_not_configured' || code === 'no_knowledge_configured') return 'No knowledge sources are configured yet. Add sources in the Knowledge Base so the AI has something grounded to answer from.';
  return `Error: ${message || 'request failed'}`;
}

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

export default function Playground({ go }: { go: Go }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<any>(null);
  const [bot, setBot] = useState<any>(null);
  const [convId, setConvId] = useState<string | null>(null);
  const [agents, setAgents] = useState<any[]>([]);
  const [agentId, setAgentId] = useState('');
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    apiJson<any>('/api/settings').then((d) => { setBot(d); if (d?.welcome_message) setMsgs([{ sender: 'ai', content: d.welcome_message }]); }).catch(() => {});
    apiJson<any>('/api/agents').then((d) => setAgents(asArray(d))).catch(() => setAgents([]));
    return () => abortRef.current?.abort();
  }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs, busy]);

  const selectedAgent = agents.find((a) => a.id === agentId);

  const ask = async (q?: string) => {
    const question = (q || input).trim();
    if (!question || busy) return;
    if (question.length > MAX_QUESTION) { toast(`Question is too long (${question.length}/${MAX_QUESTION} characters). Please shorten it.`, 'error'); return; }
    setInput('');
    setMsgs((m) => [...m, { sender: 'customer', content: question }, { sender: 'ai', content: '', streaming: true }]);
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    let streamed = '';
    const patchStreaming = (content: string, patch: Partial<Msg> = {}) =>
      setMsgs((m) => { const copy = [...m]; copy[copy.length - 1] = { ...copy[copy.length - 1], content, streaming: false, ...patch }; return copy; });
    try {
      const res = await apiFetch('/api/chat', {
        method: 'POST',
        body: JSON.stringify({ question, conversation_id: convId || undefined, agent_id: agentId || undefined, stream: true }),
        signal: controller.signal,
      });
      const ctype = res.headers.get('content-type') || '';
      if (!res.ok || !ctype.includes('text/event-stream')) {
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(new Error(friendlyError(d?.error?.code, d?.error?.message)), { code: d?.error?.code });
        // Non-streaming JSON success (fallback)
        finalize(d);
        return;
      }
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() || '';
        for (const ev of events) {
          const line = ev.trim().split('\n').find((l) => l.startsWith('data:'));
          if (!line) continue;
          let data: any;
          try { data = JSON.parse(line.slice(5).trim()); } catch { continue; }
          if (data.type === 'delta') {
            streamed += data.text || '';
            setMsgs((m) => { const copy = [...m]; copy[copy.length - 1] = { ...copy[copy.length - 1], content: streamed, streaming: true }; return copy; });
          } else if (data.type === 'done') {
            finalize(data);
            return;
          } else if (data.type === 'error') {
            throw Object.assign(new Error(friendlyError(data.error?.code, data.error?.message)), { code: data.error?.code });
          }
        }
      }
      // Stream ended without done/error (ST-02): the server only streams
      // VERIFIED, persisted answers, so anything accumulated here was never
      // confirmed — never present it as a final answer.
      patchStreaming('', { isError: true, content: 'The response stream ended unexpectedly, so this answer was not confirmed. Please retry.', retryQuestion: question });
    } catch (e: any) {
      if (e?.name === 'AbortError') {
        patchStreaming(streamed || '', { isError: true, content: 'Request cancelled. Your question was not completed — retry to resend.', retryQuestion: question });
      } else {
        patchStreaming('', { isError: true, content: e?.message || 'Network error — please try again.', errorCode: e?.code, retryQuestion: question });
      }
    } finally { setBusy(false); abortRef.current = null; }

    function finalize(d: any) {
      setLast(d);
      if (d.conversation_id) setConvId(d.conversation_id);
      patchStreaming(d.answer || streamed || '(empty response)', {
        escalated: d.escalated, citations: d.citations, groundedness: d.groundedness,
      });
    }
  };

  const reset = () => {
    abortRef.current?.abort();
    setMsgs(bot?.welcome_message ? [{ sender: 'ai', content: bot.welcome_message }] : []);
    setLast(null); setConvId(null); setBusy(false);
  };

  const copyMsg = async (i: number, text: string) => {
    if (await copyText(text)) { setCopiedIdx(i); toast('Response copied'); setTimeout(() => setCopiedIdx(null), 2000); }
    else toast('Copy failed — select the text manually.', 'error');
  };

  const escalatedReason = last?.escalation_reason;
  const groundedScore = last?.groundedness != null ? Number(last.groundedness.score ?? last.groundedness) : null;

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1400px] mx-auto'>
      <div className='flex flex-wrap justify-between items-start gap-3'>
        <div>
          <h1 className='font-display text-2xl sm:text-3xl font-bold'>Chatbot playground</h1>
          <p className='text-slate-500 mt-1'>Live test against your real knowledge and configured AI provider. Answers are grounded in retrieved sources — or escalated.</p>
        </div>
        <div className='flex flex-wrap gap-2 items-center'>
          <label className='flex items-center gap-2 text-sm font-semibold text-slate-600'>Agent
            <Select value={agentId} onChange={(e) => setAgentId(e.target.value)} aria-label='Select agent for playground' className='!w-auto mt-0'>
              <option value=''>Workspace default (first online)</option>
              {agents.map((a) => <option key={a.id} value={a.id}>{a.name}{a.status ? ` (${a.status})` : ''}</option>)}
            </Select>
          </label>
          <Button variant='secondary' onClick={reset}><RotateCcw size={15} /> New session</Button>
        </div>
      </div>

      <div className='grid lg:grid-cols-[1fr_340px] gap-5 mt-6 items-start'>
        <div className='bg-white rounded-[28px] ring-1 ring-slate-200 shadow-xl overflow-hidden'>
          <div className='bg-slate-950 text-white p-4 flex items-center gap-3'>
            <div className='w-11 h-11 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 grid place-items-center shrink-0'><Bot /></div>
            <div className='flex-1 min-w-0'>
              <div className='font-display font-bold truncate'>{selectedAgent?.name || bot?.bot_name || 'Resolve AI'}</div>
              <div className='text-xs text-emerald-300 truncate'>● Authenticated test session{convId ? ` · conversation ${String(convId).slice(0, 8)}…` : ''}</div>
            </div>
            <span className='text-[11px] bg-white/10 px-2 py-1 rounded-full shrink-0'>Playground (staff)</span>
          </div>
          <div className='h-[480px] max-h-[60vh] overflow-auto p-4 space-y-3 bg-gradient-to-b from-slate-50 to-white' aria-live='polite' aria-label='Playground conversation'>
            {msgs.map((m, i) => (
              <div key={i} className={`flex ${m.sender === 'customer' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] sm:max-w-[82%] px-4 py-3 rounded-3xl text-sm leading-relaxed whitespace-pre-wrap break-words ${m.sender === 'customer' ? 'bg-slate-950 text-white rounded-br-md' : m.isError ? 'bg-rose-50 ring-1 ring-rose-200 text-rose-800 rounded-bl-md' : 'bg-white ring-1 ring-slate-200 rounded-bl-md shadow-sm'}`}>
                  {m.sender === 'ai' && !m.isError && (m.content) && (
                    <div className='flex flex-wrap gap-1.5 mb-2 items-center'>
                      <span className='text-[10px] font-bold bg-violet-50 text-violet-700 px-2 py-0.5 rounded-full'>{m.streaming ? 'AI · STREAMING' : 'AI ANSWER'}</span>
                      {m.groundedness && <span title='Share of answer content words found in retrieved knowledge (heuristic, not a probability)' className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${m.escalated ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>groundedness {Math.round(Number(m.groundedness.score ?? m.groundedness) * 100)}%</span>}
                      {m.citations?.[0]?.title && <span className='text-[10px] font-bold bg-amber-50 text-amber-700 px-2 py-0.5 rounded-full'>Source: {m.citations[0].title}</span>}
                      {m.escalated && <span className='text-[10px] font-bold bg-rose-600 text-white px-2 py-0.5 rounded-full'>ESCALATED TO STAFF</span>}
                      {!m.streaming && m.content && (
                        <button onClick={() => void copyMsg(i, m.content)} className='ml-auto inline-flex items-center gap-1 text-[10px] font-bold text-slate-500 hover:text-violet-700' aria-label='Copy response'>
                          {copiedIdx === i ? <Check size={11} className='text-emerald-600' /> : <Copy size={11} />} {copiedIdx === i ? 'Copied' : 'Copy'}
                        </button>
                      )}
                    </div>
                  )}
                  {m.content || (m.streaming ? '…' : '')}
                  {m.citations && m.citations.length > 1 && (
                    <div className='mt-2 space-y-1'>
                      {m.citations.slice(1).map((c: any, ci: number) => (
                        <button key={ci} onClick={() => go('knowledge', { kb: c.id || c.chunk_id || '' })} className='flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 bg-amber-50 ring-1 ring-amber-100 rounded-lg px-2 py-1 w-full text-left'>
                          <BookOpen size={11} className='shrink-0' /> {c.title || 'Source'}
                        </button>
                      ))}
                    </div>
                  )}
                  {m.isError && m.retryQuestion && (
                    <button onClick={() => void ask(m.retryQuestion)} className='mt-2 bg-rose-600 text-white text-xs font-bold px-3 py-1.5 rounded-lg'>Retry question</button>
                  )}
                </div>
              </div>
            ))}
            {busy && !msgs.some((m) => m.streaming && m.content) && (
              <div className='flex gap-1.5 pl-2' role='status' aria-label='AI is thinking'>
                <span className='w-2 h-2 bg-violet-400 rounded-full animate-bounce' /><span className='w-2 h-2 bg-violet-400 rounded-full animate-bounce [animation-delay:120ms]' /><span className='w-2 h-2 bg-violet-400 rounded-full animate-bounce [animation-delay:240ms]' />
              </div>
            )}
            <div ref={endRef} />
          </div>
          <div className='p-3 border-t'>
            <div className='flex gap-2 overflow-x-auto no-scrollbar pb-2' aria-label='Example questions'>
              {SUGGESTIONS.map((s) => <button key={s} onClick={() => void ask(s)} disabled={busy} className='whitespace-nowrap text-xs font-semibold bg-violet-50 text-violet-700 px-3 py-2 rounded-full hover:bg-violet-100 disabled:opacity-50'>{s}</button>)}
            </div>
            <form onSubmit={(e) => { e.preventDefault(); void ask(); }} className='flex gap-2'>
              <label className='sr-only' htmlFor='playground-q'>Test question</label>
              <input id='playground-q' value={input} onChange={(e) => setInput(e.target.value.slice(0, MAX_QUESTION + 50))} placeholder='Ask as a customer…' maxLength={MAX_QUESTION + 50} className='flex-1 min-w-0 ring-1 ring-slate-200 rounded-2xl px-4 py-3 outline-none focus:ring-violet-400' aria-describedby='pg-count' />
              {busy
                ? <Button variant='danger' type='button' onClick={() => abortRef.current?.abort()}>Stop</Button>
                : <Button type='submit' disabled={!input.trim()}><Send size={15} /> Ask</Button>}
            </form>
            <p id='pg-count' className={`text-[11px] mt-1.5 text-right ${input.length > MAX_QUESTION ? 'text-rose-600 font-bold' : 'text-slate-400'}`}>{input.length}/{MAX_QUESTION}</p>
          </div>
        </div>

        <div className='space-y-4'>
          <div className='bg-slate-950 text-white rounded-3xl p-5'>
            <h3 className='font-display font-bold flex gap-2 items-center'><BookOpen size={18} className='text-amber-300' /> How this answer worked</h3>
            {last ? (
              <div className='mt-4 space-y-3 text-sm'>
                {groundedScore != null && (
                  <div>
                    <div className='flex justify-between text-xs text-white/60'><span>Groundedness (retrieval overlap)</span><b className='text-white'>{Math.round(groundedScore * 100)}%</b></div>
                    <div className='h-2 bg-white/15 rounded-full mt-1 overflow-hidden'><div className={`h-full rounded-full ${last.escalated ? 'bg-rose-400' : 'bg-emerald-400'}`} style={{ width: `${Math.min(100, Math.max(0, groundedScore * 100))}%` }} /></div>
                    <p className='text-xs text-white/50 mt-1'>Unsupported answers below threshold are escalated instead of shown as authoritative. This is a documented heuristic, not a confidence probability.</p>
                  </div>
                )}
                {last.provider && <p className='text-xs text-white/50'>Provider: {last.provider} · model: {last.model} · tokens: {last.usage?.totalTokens ?? '—'} · est. cost: {last.estimated_cost_usd == null ? '—' : `$${Number(last.estimated_cost_usd).toFixed(5)}`}</p>}
                {last.escalated ? (
                  <div className='bg-rose-500/15 ring-1 ring-rose-400/30 rounded-2xl p-3'>
                    <b className='flex gap-1 items-center'><AlertTriangle size={15} /> Escalated to staff</b>
                    <p className='text-white/70 text-xs mt-1'>
                      {escalatedReason === 'no_knowledge_retrieved'
                        ? 'No matching knowledge was retrieved for this question, so the AI handed over instead of guessing.'
                        : `Reason: ${escalatedReason || 'insufficient_groundedness'} · ticket in Inbox/Tickets${last.ticket_id ? ` (${String(last.ticket_id).slice(0, 8)}…)` : ''}.`}
                    </p>
                    <div className='flex flex-wrap gap-2 mt-2'>
                      {last.ticket_id && <button onClick={() => go('tickets', { ticket: last.ticket_id })} className='bg-white text-slate-950 px-3 py-1.5 rounded-lg font-bold text-xs'>Open ticket →</button>}
                      {last.conversation_id && <button onClick={() => go('inbox', { conv: last.conversation_id })} className='bg-white/10 px-3 py-1.5 rounded-lg font-bold text-xs'>Open in Inbox →</button>}
                    </div>
                  </div>
                ) : <div className='bg-emerald-500/15 ring-1 ring-emerald-400/30 rounded-2xl p-3 text-xs'>Resolved by AI from your knowledge. Logged as conversation {String(last.conversation_id || '').slice(0, 8)}…</div>}
                <div>
                  <p className='text-xs font-bold text-white/60 mb-2'>RETRIEVED SOURCES</p>
                  {last.citations?.length ? last.citations.map((c: any, i: number) => (
                    <button key={i} onClick={() => go('knowledge', { kb: c.id || c.chunk_id || '' })} className='w-full text-left flex gap-2 bg-white/5 hover:bg-white/10 rounded-xl px-3 py-2 mb-1.5' title='Open in Knowledge Base'>
                      <BookOpen size={14} className='mt-0.5 text-violet-300 shrink-0' /><span>{c.title || '(untitled)'}</span>
                    </button>
                  )) : <p className='text-white/50 text-xs'>No matching knowledge — that is why it escalated.</p>}
                </div>
              </div>
            ) : <p className='text-white/60 text-sm mt-3'>Ask a question to see retrieval, provider/model, groundedness scoring and the escalation decision.</p>}
          </div>
          <div className='bg-white rounded-3xl ring-1 ring-slate-100 p-5'>
            <h3 className='font-bold'>Try an escalation</h3>
            <p className='text-sm text-slate-500 mt-1'>Ask about something <b>not</b> in your knowledge base, or ask for a human — the conversation escalates with a ticket.</p>
            <button onClick={() => void ask('I would like to talk to a human support agent about a damaged item')} disabled={busy} className='mt-3 w-full bg-rose-50 text-rose-700 font-bold py-2.5 rounded-xl text-sm disabled:opacity-50'>Ask for a human →</button>
          </div>
        </div>
      </div>
    </div>
  );
}
