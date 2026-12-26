import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, CheckCircle2, Inbox, TriangleAlert } from 'lucide-react';
import { apiJson, asArray } from '../lib/api';
import { Badge, Button, EmptyState, ErrorState, Field, Input, Pagination, Select, Textarea, type BadgeTone } from './ui';
import { toast, toastError } from '../lib/toast';
import { useDebouncedValue } from '../lib/hooks';
import { fmtDate } from '../lib/helpers';
import type { Go } from '../App';

const PAGE_SIZE = 25;
const STATUSES = ['', 'open', 'escalated', 'in_progress', 'ai_resolved', 'resolved', 'closed'];
const STATUS_LABEL: Record<string, string> = { open: 'Open', escalated: 'Escalated', in_progress: 'In progress', ai_resolved: 'AI-resolved', resolved: 'Resolved', closed: 'Closed' };
const STATUS_TONE: Record<string, BadgeTone> = { open: 'sky', escalated: 'rose', in_progress: 'amber', ai_resolved: 'emerald', resolved: 'emerald', closed: 'slate' };
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];

export default function InboxView({ focusId, go }: { focusId?: string | null; go?: Go } = {}) {
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [channel, setChannel] = useState('');
  const [assignee, setAssignee] = useState('');
  const [sort, setSort] = useState('recent');
  const [q, setQ] = useState('');
  const debouncedQ = useDebouncedValue(q, 350);
  const [members, setMembers] = useState<any[]>([]);
  const [channels, setChannels] = useState<string[]>([]);

  const [sel, setSel] = useState<any>(null);
  const selRef = useRef<any>(null);
  useEffect(() => { selRef.current = sel; }, [sel]);
  const [msgs, setMsgs] = useState<any[]>([]);
  const [msgsLoading, setMsgsLoading] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [updating, setUpdating] = useState(false);
  const [linkedTickets, setLinkedTickets] = useState<any[]>([]);
  const [focusNotice, setFocusNotice] = useState('');
  // Mobile (<lg) is sequential: list first, then the opened conversation.
  const [mobileView, setMobileView] = useState<'list' | 'conv'>('list');
  const selectConv = (c: any) => { setSel(c); setDraft(''); setSendError(''); setMsgsLoading(true); setMobileView('conv'); };
  const endRef = useRef<HTMLDivElement>(null);
  const seqRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++seqRef.current;
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String((page - 1) * PAGE_SIZE), sort });
    if (status) params.set('status', status);
    if (priority) params.set('priority', priority);
    if (channel) params.set('channel', channel);
    if (assignee) params.set('assigned_to', assignee);
    if (debouncedQ.trim()) params.set('q', debouncedQ.trim());
    return apiJson<any>(`/api/conversations?${params}`)
      .then((d) => {
        if (seq !== seqRef.current) return;
        const list = asArray(d);
        setItems(list);
        setTotal(Number(d?.total ?? list.length));
        const wantedId = selRef.current?.id;
        const next = (wantedId && list.find((c: any) => c.id === wantedId)) || list[0] || null;
        if (next?.id !== wantedId) {
          setSel(next);
          if (next) { setDraft(''); setSendError(''); setMsgsLoading(true); }
        }
      })
      .catch((e) => {
        if (seq !== seqRef.current) return;
        setError(e instanceof Error ? e.message : 'Could not load conversations');
      })
      .finally(() => { if (seq === seqRef.current) setLoading(false); });
  }, [page, status, priority, channel, assignee, sort, debouncedQ]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    apiJson<any>('/api/workspaces?action=members').then((d) => setMembers(asArray(d))).catch(() => setMembers([]));
    apiJson<any>('/api/conversations?limit=100').then((d) => {
      setChannels(Array.from(new Set(asArray(d).map((c: any) => c.channel).filter(Boolean))).sort());
    }).catch(() => {});
  }, []);

  // Deep-link focus: select the conversation if present in the loaded page
  // (render-adjust pattern); otherwise look it up unfiltered in an effect;
  // if it truly isn't there (deleted / no access), say so plainly.
  const [focusApplied, setFocusApplied] = useState<string | null>(null);
  if (focusId && focusId !== focusApplied && sel?.id !== focusId) {
    const found = items.find((c) => c.id === focusId);
    if (found) { setFocusApplied(focusId); selectConv(found); setFocusNotice(''); }
  }
  useEffect(() => {
    if (!focusId || sel?.id === focusId) return;
    if (items.some((c) => c.id === focusId)) return;
    let live = true;
    apiJson<any>('/api/conversations?limit=100&sort=newest')
      .then((d) => {
        if (!live) return;
        const f = asArray(d).find((c: any) => c.id === focusId);
        if (f) { selectConv(f); setFocusNotice(''); }
        else setFocusNotice('That conversation is not available — it may have been deleted, or you no longer have access to it.');
      })
      .catch(() => { if (live) setFocusNotice('That conversation could not be loaded. It may have been deleted or you lost access.'); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, items.length]);

  const loadMsgs = useCallback((id: string) => {
    return apiJson<any>(`/api/messages?conversation_id=${id}`)
      .then((d) => setMsgs(asArray(d)))
      .catch((e) => { toastError(e, 'Could not load messages'); setMsgs([]); })
      .finally(() => setMsgsLoading(false));
  }, []);

  const selId = sel?.id;
  useEffect(() => { if (selId) void loadMsgs(selId); }, [selId, loadMsgs]);

  useEffect(() => {
    if (!selId) return;
    apiJson<any>(`/api/tickets?conversation_id=${selId}`)
      .then((d) => setLinkedTickets(asArray(d)))
      .catch(() => setLinkedTickets([]));
  }, [selId]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs, msgsLoading]);

  const memberName = (m: any) => m.profile?.display_name || m.profile?.email || 'Member';

  /** Send a reply. FIX (03.5): the draft is cleared ONLY after the server
   * confirms; failures keep the text and offer Retry — never fake success. */
  const send = async () => {
    const content = draft.trim();
    if (!sel || !content || sending) return;
    setSending(true); setSendError('');
    try {
      await apiJson('/api/messages', { method: 'POST', body: { conversation_id: sel.id, sender: 'agent', content } });
      setDraft('');
      toast('Reply sent');
      await loadMsgs(sel.id);
      load();
    } catch (e) {
      setSendError(e instanceof Error ? `Sending failed: ${e.message}. Your draft is preserved — retry when ready.` : 'Sending failed. Your draft is preserved.');
    } finally { setSending(false); }
  };

  const patch = async (p: Record<string, unknown>) => {
    if (!sel) return;
    setUpdating(true);
    try {
      const updated = await apiJson<any>('/api/conversations', { method: 'PUT', body: { id: sel.id, ...p } });
      setSel((prev: any) => ({ ...prev, ...updated }));
      toast('Conversation updated');
      load();
    } catch (e) { toastError(e, 'Update failed'); }
    finally { setUpdating(false); }
  };


  const listPanel = (
    <div className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm flex flex-col min-h-0'>
      <div className='p-4 space-y-2.5 border-b border-slate-100'>
        <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); setLoading(true); }} placeholder='Search subject or customer…' aria-label='Search conversations' type='search' />
        <div className='flex flex-wrap gap-1.5' role='group' aria-label='Filter by status'>
          {STATUSES.map((s) => (
            <button key={s || 'all'} onClick={() => { setStatus(s); setPage(1); setLoading(true); }} aria-pressed={status === s}
              className={`px-2.5 py-1.5 rounded-full text-xs font-bold ${status === s ? 'bg-slate-950 text-white' : 'bg-slate-50 ring-1 ring-slate-200 text-slate-600 hover:bg-slate-100'}`}>
              {s ? STATUS_LABEL[s] : 'All'}
            </button>
          ))}
        </div>
        <div className='grid grid-cols-3 gap-2'>
          <Select value={priority} onChange={(e) => { setPriority(e.target.value); setPage(1); setLoading(true); }} aria-label='Filter by priority'>
            <option value=''>Any priority</option>
            {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
          </Select>
          <Select value={channel} onChange={(e) => { setChannel(e.target.value); setPage(1); setLoading(true); }} aria-label='Filter by channel'>
            <option value=''>Any channel</option>
            {channels.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
          <Select value={assignee} onChange={(e) => { setAssignee(e.target.value); setPage(1); setLoading(true); }} aria-label='Filter by assignee'>
            <option value=''>Anyone</option>
            {members.map((m) => <option key={m.user_id} value={m.user_id}>{memberName(m)}</option>)}
          </Select>
        </div>
        <Select value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); setLoading(true); }} aria-label='Sort conversations'>
          <option value='recent'>Recently updated first</option>
          <option value='newest'>Newest first</option>
          <option value='oldest'>Oldest first</option>
        </Select>
      </div>
      <div className='overflow-y-auto flex-1 min-h-[200px]' aria-label='Conversations'>
        {focusNotice && <p role='status' className='mx-4 mt-3 text-xs font-semibold text-amber-800 bg-amber-50 ring-1 ring-amber-200 rounded-xl px-3 py-2'>{focusNotice}</p>}
        {loading ? (
          <div className='p-4 space-y-3' aria-busy='true'>{[0, 1, 2, 3].map((i) => <div key={i} className='h-16 bg-slate-50 rounded-2xl animate-pulse' />)}</div>
        ) : error ? (
          <div className='p-4'><ErrorState message={error} onRetry={() => { setLoading(true); setError(''); load(); }} /></div>
        ) : items.length === 0 ? (
          <p className='px-5 py-10 text-center text-sm text-slate-500'>
            {q || status || priority || channel || assignee ? 'No conversations match these filters.' : 'No conversations yet. They appear here when visitors use the widget or playground.'}
          </p>
        ) : items.map((c) => (
          <button key={c.id} onClick={() => selectConv(c)} aria-current={sel?.id === c.id ? 'true' : undefined}
            className={`w-full text-left px-4 py-3 border-b border-slate-50 hover:bg-violet-50/50 ${sel?.id === c.id ? 'bg-violet-50' : ''}`}>
            <span className='flex items-center gap-2'>
              <span className='font-semibold text-sm truncate flex-1'>{c.subject || 'Conversation'}</span>
              {c.priority && c.priority !== 'normal' && <Badge tone={c.priority === 'urgent' ? 'rose' : c.priority === 'high' ? 'amber' : 'slate'}>{c.priority}</Badge>}
            </span>
            <span className='block text-xs text-slate-500 truncate mt-0.5'>{c.customer_name || 'Visitor'}{c.channel ? ` · ${c.channel}` : ''}</span>
            <span className='flex items-center gap-2 mt-1.5'>
              <Badge tone={STATUS_TONE[c.status] || 'slate'}>{STATUS_LABEL[c.status] || c.status}</Badge>
              {c.customer_email ? <span className='text-[11px] text-slate-400 truncate'>{c.customer_email}</span> : null}
              <span className='text-[11px] text-slate-400 ml-auto shrink-0'>{c.updated_at ? fmtDate(c.updated_at) : ''}</span>
            </span>
          </button>
        ))}
      </div>
      <div className='p-3 border-t border-slate-100'><Pagination page={page} pageSize={PAGE_SIZE} total={total} onPage={(p) => { setPage(p); setLoading(true); }} /></div>
    </div>
  );

  const details = sel && (
    <div className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5 space-y-4'>
      <h2 className='font-display font-bold'>Customer details</h2>
      <dl className='text-sm space-y-2.5'>
        <div><dt className='text-xs font-bold text-slate-400 uppercase tracking-wide'>Customer</dt><dd className='font-semibold mt-0.5'>{sel.customer_name || '—'}</dd></div>
        <div><dt className='text-xs font-bold text-slate-400 uppercase tracking-wide'>Email</dt><dd className='mt-0.5 break-words'>{sel.customer_email || 'Not provided'}</dd></div>
        <div><dt className='text-xs font-bold text-slate-400 uppercase tracking-wide'>Channel</dt><dd className='mt-0.5 capitalize'>{sel.channel || '—'}</dd></div>
        <div><dt className='text-xs font-bold text-slate-400 uppercase tracking-wide'>Started</dt><dd className='mt-0.5'>{sel.created_at ? fmtDate(sel.created_at) : '—'}</dd></div>
        <div><dt className='text-xs font-bold text-slate-400 uppercase tracking-wide'>Last activity</dt><dd className='mt-0.5'>{sel.updated_at ? fmtDate(sel.updated_at) : '—'}</dd></div>
        {sel.satisfaction ? <div><dt className='text-xs font-bold text-slate-400 uppercase tracking-wide'>Satisfaction</dt><dd className='mt-0.5'>{sel.satisfaction} / 5</dd></div> : null}
      </dl>
      <Field label='Assigned to'>
        <Select value={sel.assigned_to || ''} disabled={updating} onChange={(e) => patch({ assigned_to: e.target.value || null })} aria-label='Assign conversation'>
          <option value=''>Unassigned</option>
          {members.map((m) => <option key={m.user_id} value={m.user_id}>{memberName(m)}</option>)}
        </Select>
      </Field>
      <Field label='Priority'>
        <Select value={sel.priority || 'normal'} disabled={updating} onChange={(e) => patch({ priority: e.target.value })} aria-label='Conversation priority' className='capitalize'>
          {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
        </Select>
      </Field>
      <div>
        <h3 className='text-xs font-bold text-slate-400 uppercase tracking-wide mb-1.5'>Linked tickets</h3>
        {linkedTickets.length === 0 ? <p className='text-xs text-slate-400'>No tickets linked to this conversation.</p> : linkedTickets.map((t: any) => (
          <button key={t.id} onClick={() => go?.('tickets', { ticket: t.id })} className='block w-full text-left text-sm font-semibold text-violet-700 hover:underline truncate py-0.5' title='Open ticket'>
            {t.title || 'Ticket'} <span className='text-slate-400 font-normal'>({t.status})</span>
          </button>
        ))}
      </div>
      <p className='text-[11px] text-slate-400 leading-relaxed'>Conversation ID <span className='font-mono'>{String(sel.id).slice(0, 8)}…</span>. Internal notes are not stored by the current API, so no note control is shown (see Phase 03 ledger).</p>
    </div>
  );

  const conversation = sel ? (
    <div className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm flex flex-col min-h-0 overflow-hidden'>
      <div className='p-4 border-b border-slate-100 flex flex-wrap items-center gap-2'>
        <button onClick={() => setMobileView('list')} className='lg:hidden p-1.5 -ml-1 text-slate-500' aria-label='Back to conversation list'><ArrowLeft size={18} /></button>
        <div className='min-w-0 flex-1'>
          <h2 className='font-display font-bold truncate'>{sel.subject || 'Conversation'}</h2>
          <p className='text-xs text-slate-400 truncate'>{sel.customer_name || 'Visitor'}{sel.customer_email ? ` · ${sel.customer_email}` : ''} · {sel.channel || ''}</p>
        </div>
        <Badge tone={STATUS_TONE[sel.status] || 'slate'}>{STATUS_LABEL[sel.status] || sel.status}</Badge>
        {sel.status === 'escalated' && <Badge tone='rose'><TriangleAlert size={11} /> Escalated</Badge>}
        <Select value={sel.status || 'open'} disabled={updating} onChange={(e) => patch({ status: e.target.value })} aria-label='Change conversation status' className='!w-auto mt-0 capitalize'>
          {Object.keys(STATUS_LABEL).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </Select>
      </div>
      <div className='flex-1 overflow-y-auto p-4 space-y-3 bg-gradient-to-b from-slate-50 to-white min-h-[240px]' aria-label='Conversation messages'>
        {msgsLoading ? <div className='space-y-3' aria-busy='true'>{[0, 1, 2].map((i) => <div key={i} className='h-14 bg-white rounded-2xl ring-1 ring-slate-100 animate-pulse' />)}</div>
          : msgs.length === 0 ? <p className='text-center text-sm text-slate-400 py-10'>No messages in this conversation yet.</p>
          : msgs.map((m: any) => {
            const mine = m.sender === 'agent';
            const ai = m.sender === 'ai';
            return (
              <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] px-4 py-3 rounded-3xl text-sm leading-relaxed whitespace-pre-wrap break-words ${mine ? 'bg-slate-950 text-white rounded-br-md' : ai ? 'bg-violet-50 ring-1 ring-violet-100 text-slate-800 rounded-bl-md' : 'bg-white ring-1 ring-slate-200 rounded-bl-md shadow-sm'}`}>
                  {(ai || mine) && <div className='flex flex-wrap gap-1.5 mb-1.5'>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${ai ? 'bg-violet-100 text-violet-700' : 'bg-white/20 text-white'}`}>{ai ? 'AI' : 'You'}</span>
                    {m.groundedness != null && <span className='text-[10px] font-bold bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded-full' title='Share of answer words found in retrieved knowledge (heuristic, not a probability)'>groundedness {Math.round(Number(m.groundedness) * 100)}%</span>}
                  </div>}
                  {m.content}
                  {Array.isArray(m.citations) && m.citations.length > 0 && (
                    <div className='mt-2 space-y-1'>
                      {m.citations.map((c: any, i: number) => (
                        <button key={i} onClick={() => go?.('knowledge', { kb: c.id || c.chunk_id || '' })} className='flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 bg-amber-50 ring-1 ring-amber-100 rounded-lg px-2 py-1 w-full text-left' title='Open source in Knowledge Base'>
                          <BookOpen size={11} className='shrink-0' /> {c.title || 'Source'}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className={`text-[10px] mt-1.5 ${mine ? 'text-white/50' : 'text-slate-400'}`}>{m.created_at ? fmtDate(m.created_at) : ''}</div>
                </div>
              </div>
            );
          })}
        <div ref={endRef} />
      </div>
      <div className='p-3 border-t border-slate-100 space-y-2'>
        {sendError && (
          <div role='alert' className='flex flex-wrap items-center gap-2 bg-rose-50 ring-1 ring-rose-200 text-rose-800 rounded-xl px-3 py-2 text-xs font-semibold'>
            <span className='flex-1 min-w-[160px]'>{sendError}</span>
            <Button variant='secondary' size='sm' loading={sending} onClick={() => void send()}>Retry send</Button>
          </div>
        )}
        <form onSubmit={(e) => { e.preventDefault(); void send(); }} className='flex gap-2 items-end'>
          <label className='sr-only' htmlFor='inbox-reply'>Reply to customer</label>
          <Textarea id='inbox-reply' rows={2} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder='Reply as your support team… (Enter to send, Shift+Enter for a new line)' maxLength={8000}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }} className='flex-1 mt-0 resize-none' />
          <Button type='submit' loading={sending} disabled={!draft.trim()}>Send</Button>
        </form>
        <p className='text-[11px] text-slate-400'>Sent replies are stored before the UI confirms delivery — if sending fails, your text stays here.</p>
      </div>
    </div>
  ) : (
    <EmptyState icon={<Inbox size={40} />} title='Select a conversation' description='Choose a conversation from the list to read and reply. Escalated conversations are marked in rose.' />
  );

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1500px] mx-auto'>
      <div className='flex flex-wrap items-center justify-between gap-3 mb-5'>
        <div>
          <h1 className='font-display text-2xl sm:text-3xl font-bold'>Inbox &amp; Escalations</h1>
          <p className='text-slate-500 mt-1'>Every conversation across widget, playground and API — reply, assign and resolve without leaving this page.</p>
        </div>
        <span className='inline-flex items-center gap-1.5 text-xs font-bold bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 px-3 py-1.5 rounded-full'><CheckCircle2 size={13} /> {total} matching</span>
      </div>
      {/* Mobile: sequential list → conversation (details inline below). Desktop: three panels. */}
      <div className='lg:hidden space-y-4'>
        {mobileView === 'list' || !sel ? listPanel : (
          <>
            {conversation}
            {details}
          </>
        )}
      </div>
      <div className='hidden lg:grid lg:grid-cols-[340px_minmax(0,1fr)_300px] gap-5 items-start h-[calc(100vh-190px)] min-h-[480px]'>
        {listPanel}
        {conversation}
        {details}
      </div>
    </div>
  );
}
