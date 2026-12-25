import { useEffect, useState } from 'react';
import { apiFetch, asArray } from '../lib/api';
import { fmtDate } from '../lib/helpers';

const STATUSES = ['open', 'in_progress', 'resolved', 'closed'];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];

export default function Tickets() {
  const [tickets, setTickets] = useState<any[]>([]);
  const [members, setMembers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [noteDraft, setNoteDraft] = useState<Record<string, string>>({});

  const load = () => {
    Promise.all([
      apiFetch('/api/tickets').then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d?.error?.message || 'Failed to load tickets'); return asArray(d); }),
      apiFetch('/api/workspaces?action=members').then((r) => r.json()).then(asArray).catch(() => []),
    ]).then(([t, m]) => { setTickets(t); setMembers(m); }).catch((e) => setError(e.message)).finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);

  const update = async (id: string, payload: any) => {
    const r = await apiFetch('/api/tickets', { method: 'PUT', body: JSON.stringify({ id, ...payload }) });
    if (!r.ok) { const d = await r.json().catch(() => ({})); setError(d?.error?.message || 'Update failed'); return; }
    load();
  };

  if (loading) return <div className='p-8'><div className='h-64 bg-white rounded-3xl animate-pulse' /></div>;
  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1200px] mx-auto space-y-6'>
      <div><h1 className='font-display text-3xl font-bold'>Tickets</h1><p className='text-slate-500 mt-1'>Human support queue. Escalated chats create tickets automatically with the conversation attached.</p></div>
      {error && <div role='alert' className='bg-rose-50 ring-1 ring-rose-200 text-rose-700 rounded-2xl px-4 py-3 text-sm'>{error}</div>}
      {tickets.length === 0 && !error && <div className='bg-white rounded-3xl ring-1 ring-slate-100 p-10 text-center text-slate-500'>No tickets yet. When a customer asks for a human or the AI cannot ground an answer, a ticket appears here.</div>}
      <div className='space-y-4'>
        {tickets.map((t) => (
          <div key={t.id} className='bg-white rounded-3xl ring-1 ring-slate-100 p-5'>
            <div className='flex flex-wrap gap-3 items-start justify-between'>
              <div className='min-w-0 flex-1'>
                <div className='font-display font-bold'>{t.title}</div>
                <div className='text-xs text-slate-400 mt-0.5'>{fmtDate(t.created_at)} · {t.priority}{t.conversation_id ? ' · linked conversation' : ''}{t.resolved_at ? ` · resolved ${fmtDate(t.resolved_at)}` : ''}</div>
                {t.description && <p className='text-sm text-slate-600 mt-2 line-clamp-3'>{t.description}</p>}
              </div>
              <span className={`px-2 py-1 rounded-full text-[11px] font-bold capitalize ${t.status === 'resolved' || t.status === 'closed' ? 'bg-emerald-50 text-emerald-700' : t.status === 'in_progress' ? 'bg-amber-50 text-amber-700' : 'bg-sky-50 text-sky-700'}`}>{t.status.replace('_', ' ')}</span>
            </div>
            <div className='flex flex-wrap gap-2 mt-4'>
              <select aria-label='Ticket status' value={t.status} onChange={(e) => update(t.id, { status: e.target.value })} className='ring-1 ring-slate-200 rounded-xl px-2 py-2 text-sm'>{STATUSES.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</select>
              <select aria-label='Ticket priority' value={t.priority} onChange={(e) => update(t.id, { priority: e.target.value })} className='ring-1 ring-slate-200 rounded-xl px-2 py-2 text-sm'>{PRIORITIES.map((s) => <option key={s}>{s}</option>)}</select>
              <select aria-label='Assignee' value={t.assigned_to || ''} onChange={(e) => update(t.id, { assigned_to: e.target.value || '' })} className='ring-1 ring-slate-200 rounded-xl px-2 py-2 text-sm'><option value=''>Unassigned</option>{members.map((m: any) => <option key={m.user_id} value={m.user_id}>{m.profile?.display_name || m.profile?.email || 'Member'}</option>)}</select>
            </div>
            {Array.isArray(t.internal_notes) && t.internal_notes.length > 0 && (
              <div className='mt-4 space-y-1'>{t.internal_notes.map((n: any, i: number) => <div key={i} className='bg-slate-50 rounded-xl px-3 py-2 text-sm'><span className='text-slate-400 text-xs'>{fmtDate(n.at)} · </span>{n.note}</div>)}</div>
            )}
            <form className='flex gap-2 mt-3' onSubmit={(e) => { e.preventDefault(); const note = (noteDraft[t.id] || '').trim(); if (!note) return; update(t.id, { internal_note: note }); setNoteDraft({ ...noteDraft, [t.id]: '' }); }}>
              <input value={noteDraft[t.id] || ''} onChange={(e) => setNoteDraft({ ...noteDraft, [t.id]: e.target.value })} placeholder='Add an internal note (customers cannot see this)…' className='flex-1 ring-1 ring-slate-200 rounded-xl px-3 py-2 text-sm' aria-label='Internal note' />
              <button className='bg-slate-950 text-white px-3 py-2 rounded-xl text-sm font-bold'>Add note</button>
            </form>
          </div>
        ))}
      </div>
    </div>
  );
}
