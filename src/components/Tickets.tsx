import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquare, Plus, Ticket, Trash2 } from 'lucide-react';
import { apiJson, asArray } from '../lib/api';
import { Badge, Button, ConfirmDialog, EmptyState, ErrorState, Field, Input, Modal, Pagination, Select, Textarea, type BadgeTone } from './ui';
import { toast, toastError } from '../lib/toast';
import { useDebouncedValue } from '../lib/hooks';
import { fmtDate } from '../lib/helpers';
import type { Go } from '../App';

const PAGE_SIZE = 25;
/** Canonical lifecycle — must match api/tickets.js STATUSES + migration 0008. */
const STATUSES = ['', 'open', 'pending', 'in_progress', 'resolved', 'closed'];
const STATUS_LABEL: Record<string, string> = { open: 'Open', pending: 'Pending', in_progress: 'In progress', resolved: 'Resolved', closed: 'Closed' };
const STATUS_TONE: Record<string, BadgeTone> = { open: 'sky', pending: 'amber', in_progress: 'violet', resolved: 'emerald', closed: 'slate' };
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function Tickets({ focusId, go }: { focusId?: string | null; go?: Go } = {}) {
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const debouncedQ = useDebouncedValue(q, 350);
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [assignee, setAssignee] = useState('');
  const [sort, setSort] = useState('newest');
  const [members, setMembers] = useState<any[]>([]);

  const [sel, setSel] = useState<any>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteError, setNoteError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const [form, setForm] = useState({ title: '', description: '', status: 'open', priority: 'normal', assigned_to: '', conversation_id: '' });
  const [focusNotice, setFocusNotice] = useState('');
  const seqRef = useRef(0);

  const memberName = useCallback((id?: string | null) => {
    if (!id) return 'Unassigned';
    const m = members.find((x) => x.user_id === id);
    return m ? (m.profile?.display_name || m.profile?.email || 'Member') : 'Member';
  }, [members]);

  const load = useCallback(async () => {
    const seq = ++seqRef.current;
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String((page - 1) * PAGE_SIZE) });
    if (status) params.set('status', status);
    if (priority) params.set('priority', priority);
    if (assignee) params.set('assigned_to', assignee);
    if (sort === 'oldest') params.set('sort', 'oldest');
    if (debouncedQ.trim()) params.set('q', debouncedQ.trim());
    return apiJson<any>(`/api/tickets?${params}`)
      .then((d) => {
        if (seq !== seqRef.current) return;
        const list = asArray(d);
        setItems(list);
        setTotal(Number(d?.total ?? list.length));
        setSel((prev: any) => (prev && list.some((t: any) => t.id === prev.id) ? prev : null));
      })
      .catch((e) => {
        if (seq !== seqRef.current) return;
        setError(e instanceof Error ? e.message : 'Could not load tickets');
      })
      .finally(() => { if (seq === seqRef.current) setLoading(false); });
  }, [page, status, priority, assignee, sort, debouncedQ]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { apiJson<any>('/api/workspaces?action=members').then((d) => setMembers(asArray(d))).catch(() => setMembers([])); }, []);

  const [focusApplied, setFocusApplied] = useState<string | null>(null);
  if (focusId && focusId !== focusApplied && sel?.id !== focusId) {
    const found = items.find((t) => t.id === focusId);
    if (found) { setFocusApplied(focusId); setSel(found); setNoteDraft(''); setNoteError(''); setFocusNotice(''); }
  }
  useEffect(() => {
    if (!focusId || sel?.id === focusId) return;
    if (items.some((t) => t.id === focusId)) return;
    let live = true;
    apiJson<any>('/api/tickets?limit=100')
      .then((d) => {
        if (!live) return;
        const f = asArray(d).find((t: any) => t.id === focusId);
        if (f) { setSel(f); setNoteDraft(''); setNoteError(''); setFocusNotice(''); }
        else setFocusNotice('That ticket is not available — it may have been deleted, or you no longer have access.');
      })
      .catch(() => { if (live) setFocusNotice('That ticket could not be loaded.'); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, items.length]);

  const patch = async (p: Record<string, unknown>) => {
    if (!sel) return;
    setBusy(true);
    try {
      const updated = await apiJson<any>('/api/tickets', { method: 'PUT', body: { id: sel.id, ...p } });
      setSel(updated);
      setItems((prev) => prev.map((t) => (t.id === updated.id ? { ...t, ...updated } : t)));
      toast('Ticket updated');
    } catch (e) { toastError(e, 'Update failed'); }
    finally { setBusy(false); }
  };

  /** FIX (03.6): draft cleared only after the server confirms the note. */
  const addNote = async () => {
    const note = noteDraft.trim();
    if (!sel || !note || noteBusy) return;
    setNoteBusy(true); setNoteError('');
    try {
      const updated = await apiJson<any>('/api/tickets', { method: 'PUT', body: { id: sel.id, internal_note: note } });
      setSel(updated);
      setItems((prev) => prev.map((t) => (t.id === updated.id ? { ...t, ...updated } : t)));
      setNoteDraft('');
      toast('Internal note added');
    } catch (e) {
      setNoteError(e instanceof Error ? `Could not add note: ${e.message}. Your text is preserved.` : 'Could not add note. Your text is preserved.');
    } finally { setNoteBusy(false); }
  };

  const create = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setFormError('');
    if (!form.title.trim()) { setFormError('Title is required.'); return; }
    if (form.conversation_id.trim() && !UUID_RE.test(form.conversation_id.trim())) { setFormError('Conversation ID must be a valid UUID (or leave empty).'); return; }
    setBusy(true);
    try {
      const created = await apiJson<any>('/api/tickets', {
        method: 'POST',
        body: {
          title: form.title.trim(), description: form.description, status: form.status, priority: form.priority,
          assigned_to: form.assigned_to || undefined, conversation_id: form.conversation_id.trim() || undefined,
        },
      });
      setCreateOpen(false);
      setForm({ title: '', description: '', status: 'open', priority: 'normal', assigned_to: '', conversation_id: '' });
      toast(`Ticket “${created.title}” created`);
      setSel(created); setNoteDraft(''); setNoteError('');
      load();
    } catch (e) { setFormError(e instanceof Error ? e.message : 'Could not create ticket'); }
    finally { setBusy(false); }
  };

  const remove = async () => {
    if (!sel) return;
    setBusy(true);
    try {
      await apiJson('/api/tickets', { method: 'DELETE', body: { id: sel.id } });
      toast('Ticket deleted');
      setSel(null);
      setConfirmDelete(false);
      load();
    } catch (e) { toastError(e, 'Delete failed (deletion requires workspace owner permission)'); setConfirmDelete(false); }
    finally { setBusy(false); }
  };

  const detail = sel ? (
    <section className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5 space-y-4' aria-labelledby='ticket-detail-title'>
      <div className='flex items-start gap-2'>
        <div className='flex-1 min-w-0'>
          <h2 id='ticket-detail-title' className='font-display font-bold break-words'>{sel.title}</h2>
          <p className='text-xs text-slate-400 mt-0.5'>Created {sel.created_at ? fmtDate(sel.created_at) : '—'}{sel.resolved_at ? ` · Resolved ${fmtDate(sel.resolved_at)}` : ''}</p>
        </div>
        <Badge tone={STATUS_TONE[sel.status] || 'slate'}>{STATUS_LABEL[sel.status] || sel.status}</Badge>
      </div>
      {sel.description && <p className='text-sm text-slate-700 whitespace-pre-wrap break-words bg-slate-50 rounded-2xl p-3'>{sel.description}</p>}
      <form onSubmit={(e) => { e.preventDefault(); const t = new FormData(e.currentTarget).get('t') as string; if (t.trim() && t.trim() !== sel.title) patch({ title: t.trim() }); }} className='flex gap-2 items-end'>
        <Field label='Rename ticket' className='flex-1'><Input name='t' defaultValue={sel.title} maxLength={300} aria-label='Ticket title' /></Field>
        <Button type='submit' variant='secondary' size='sm' disabled={busy}>Rename</Button>
      </form>
      <div className='grid grid-cols-3 gap-2'>
        <Field label='Status'>
          <Select value={sel.status} disabled={busy} onChange={(e) => patch({ status: e.target.value })} aria-label='Ticket status' className='capitalize'>
            {STATUSES.filter(Boolean).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </Select>
        </Field>
        <Field label='Priority'>
          <Select value={sel.priority || 'normal'} disabled={busy} onChange={(e) => patch({ priority: e.target.value })} aria-label='Ticket priority' className='capitalize'>
            {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
          </Select>
        </Field>
        <Field label='Assignee'>
          <Select value={sel.assigned_to || ''} disabled={busy} onChange={(e) => patch({ assigned_to: e.target.value || null })} aria-label='Assign ticket'>
            <option value=''>Unassigned</option>
            {members.map((m) => <option key={m.user_id} value={m.user_id}>{m.profile?.display_name || m.profile?.email || 'Member'}</option>)}
          </Select>
        </Field>
      </div>
      {sel.conversation_id && (
        <button onClick={() => go?.('inbox', { conv: sel.conversation_id })} className='w-full flex items-center gap-2 text-sm font-bold text-violet-700 bg-violet-50 ring-1 ring-violet-200 rounded-xl px-3 py-2.5 hover:bg-violet-100'>
          <MessageSquare size={15} className='shrink-0' /> Open linked conversation
        </button>
      )}
      <div>
        <h3 className='font-bold text-sm mb-2'>Internal notes</h3>
        {Array.isArray(sel.internal_notes) && sel.internal_notes.length > 0 ? (
          <ul className='space-y-2.5'>
            {sel.internal_notes.map((n: any, i: number) => (
              <li key={i} className='bg-amber-50 ring-1 ring-amber-100 rounded-2xl px-3.5 py-2.5'>
                <p className='text-sm whitespace-pre-wrap break-words'>{typeof n === 'string' ? n : n.note}</p>
                <p className='text-[11px] text-slate-500 mt-1'>{typeof n === 'string' ? '' : `${memberName(n.author_id)} · `}{typeof n === 'string' ? '' : n.at ? fmtDate(n.at) : ''}</p>
              </li>
            ))}
          </ul>
        ) : <p className='text-sm text-slate-400'>No internal notes yet. Notes are visible to staff only.</p>}
        <form onSubmit={(e) => { e.preventDefault(); void addNote(); }} className='mt-3 space-y-2'>
          <label className='sr-only' htmlFor='ticket-note'>Add internal note</label>
          <Textarea id='ticket-note' rows={2} value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} placeholder='Add an internal note (staff only)…' maxLength={5000} />
          {noteError && <p role='alert' className='text-xs font-semibold text-rose-700 bg-rose-50 ring-1 ring-rose-200 rounded-xl px-3 py-2'>{noteError}</p>}
          <Button type='submit' size='sm' loading={noteBusy} disabled={!noteDraft.trim()}>Add note</Button>
        </form>
      </div>
      <div className='border-t border-slate-100 pt-3'>
        <button onClick={() => setConfirmDelete(true)} className='text-sm font-bold text-rose-600 hover:underline flex items-center gap-1.5'><Trash2 size={14} /> Delete ticket</button>
        <p className='text-[11px] text-slate-400 mt-1'>Deletion requires the workspace:delete permission (workspace owner). The server enforces this; the UI never hides failures.</p>
      </div>
    </section>
  ) : (
    <EmptyState icon={<Ticket size={40} />} title='Select a ticket' description='Pick a ticket from the list to see its details, notes and linked conversation.' />
  );

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1400px] mx-auto space-y-5'>
      <div className='flex flex-wrap items-end justify-between gap-3'>
        <div>
          <h1 className='font-display text-2xl sm:text-3xl font-bold'>Tickets</h1>
          <p className='text-slate-500 mt-1'>Escalations become tickets your team can own. Status, priority, assignment and internal notes — all server-backed.</p>
        </div>
        <Button onClick={() => { setFormError(''); setCreateOpen(true); }}><Plus size={16} /> New ticket</Button>
      </div>

      {focusNotice && <p role='status' className='text-sm font-semibold text-amber-800 bg-amber-50 ring-1 ring-amber-200 rounded-2xl px-4 py-3'>{focusNotice}</p>}

      <div className='flex flex-wrap gap-2 items-center'>
        <div className='flex-1 min-w-[200px]'><Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); setLoading(true); }} placeholder='Search ticket title or description…' aria-label='Search tickets' type='search' className='mt-0' /></div>
        <Select value={priority} onChange={(e) => { setPriority(e.target.value); setPage(1); setLoading(true); }} aria-label='Filter by priority' className='!w-auto mt-0 capitalize'>
          <option value=''>Any priority</option>{PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
        </Select>
        <Select value={assignee} onChange={(e) => { setAssignee(e.target.value); setPage(1); setLoading(true); }} aria-label='Filter by assignee' className='!w-auto mt-0'>
          <option value=''>Anyone</option>{members.map((m) => <option key={m.user_id} value={m.user_id}>{m.profile?.display_name || m.profile?.email || 'Member'}</option>)}
        </Select>
        <Select value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); setLoading(true); }} aria-label='Sort tickets' className='!w-auto mt-0'>
          <option value='newest'>Newest first</option><option value='oldest'>Oldest first</option>
        </Select>
      </div>
      <div className='flex flex-wrap gap-1.5' role='group' aria-label='Filter by status'>
        {STATUSES.map((s) => (
          <button key={s || 'all'} onClick={() => { setStatus(s); setPage(1); setLoading(true); }} aria-pressed={status === s}
            className={`px-3 py-1.5 rounded-full text-xs font-bold capitalize ${status === s ? 'bg-slate-950 text-white' : 'bg-white ring-1 ring-slate-200 text-slate-600 hover:bg-slate-50'}`}>
            {s ? STATUS_LABEL[s] : 'All statuses'}
          </button>
        ))}
      </div>

      <div className='grid lg:grid-cols-[minmax(0,1fr)_420px] gap-5 items-start'>
        <div className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm overflow-hidden'>
          {loading ? (
            <div className='p-4 space-y-3' aria-busy='true'>{[0, 1, 2, 3].map((i) => <div key={i} className='h-16 bg-slate-50 rounded-2xl animate-pulse' />)}</div>
          ) : error ? (
            <ErrorState message={error} onRetry={() => { setLoading(true); setError(''); load(); }} />
          ) : items.length === 0 ? (
            <p className='px-5 py-12 text-center text-sm text-slate-500'>
              {q || status || priority || assignee ? 'No tickets match these filters.' : 'No tickets yet. Create one manually, or escalate a conversation in the Playground and it lands here.'}
            </p>
          ) : (
            <ul className='divide-y divide-slate-50'>
              {items.map((t) => (
                <li key={t.id}>
                  <button onClick={() => { setSel(t); setNoteDraft(''); setNoteError(''); }} aria-current={sel?.id === t.id ? 'true' : undefined} className={`w-full text-left px-4 py-3.5 hover:bg-violet-50/50 ${sel?.id === t.id ? 'bg-violet-50' : ''}`}>
                    <span className='flex items-center gap-2'>
                      <span className='font-semibold text-sm truncate flex-1'>{t.title}</span>
                      {t.priority && t.priority !== 'normal' && <Badge tone={t.priority === 'urgent' ? 'rose' : t.priority === 'high' ? 'amber' : 'slate'}>{t.priority}</Badge>}
                      <Badge tone={STATUS_TONE[t.status] || 'slate'}>{STATUS_LABEL[t.status] || t.status}</Badge>
                    </span>
                    <span className='block text-xs text-slate-400 truncate mt-1'>
                      {memberName(t.assigned_to)} · created {t.created_at ? fmtDate(t.created_at) : '—'}
                      {t.conversation_id ? ' · linked conversation' : ''}
                      {Array.isArray(t.internal_notes) && t.internal_notes.length ? ` · ${t.internal_notes.length} note${t.internal_notes.length === 1 ? '' : 's'}` : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className='p-3 border-t border-slate-100'><Pagination page={page} pageSize={PAGE_SIZE} total={total} onPage={(p) => { setPage(p); setLoading(true); }} /></div>
        </div>
        {detail}
      </div>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title='Create ticket'>
        <form onSubmit={create} className='space-y-4'>
          <Field label='Title' required error={formError && !form.title.trim() ? 'Title is required' : undefined}>
            <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder='e.g. Damaged item — replacement requested' maxLength={300} />
          </Field>
          <Field label='Description'>
            <Textarea rows={4} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder='What happened, what the customer needs…' maxLength={5000} />
          </Field>
          <div className='grid grid-cols-3 gap-2'>
            <Field label='Status'>
              <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className='capitalize'>
                {STATUSES.filter(Boolean).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
              </Select>
            </Field>
            <Field label='Priority'>
              <Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} className='capitalize'>
                {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
              </Select>
            </Field>
            <Field label='Assignee'>
              <Select value={form.assigned_to} onChange={(e) => setForm({ ...form, assigned_to: e.target.value })}>
                <option value=''>Unassigned</option>
                {members.map((m) => <option key={m.user_id} value={m.user_id}>{m.profile?.display_name || m.profile?.email || 'Member'}</option>)}
              </Select>
            </Field>
          </div>
          <Field label='Linked conversation ID (optional)' hint='Paste a conversation UUID to link this ticket, or leave empty.' error={form.conversation_id && !UUID_RE.test(form.conversation_id.trim()) ? 'Must be a valid UUID' : undefined}>
            <Input value={form.conversation_id} onChange={(e) => setForm({ ...form, conversation_id: e.target.value })} placeholder='xxxxxxxx-xxxx-…' className='font-mono text-xs' />
          </Field>
          {formError && form.title.trim() && <p role='alert' className='text-xs font-semibold text-rose-700 bg-rose-50 ring-1 ring-rose-200 rounded-xl px-3 py-2'>{formError}</p>}
          <div className='flex justify-end gap-2 pt-1'>
            <Button type='button' variant='secondary' onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type='submit' loading={busy}>Create ticket</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={remove}
        title='Delete this ticket?'
        body={<>“{sel?.title}” will be permanently deleted, including its internal notes. This cannot be undone.</>}
        confirmLabel='Delete ticket'
        danger
        busy={busy}
      />
    </div>
  );
}
