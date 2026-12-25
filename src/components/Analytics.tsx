import { useEffect, useState } from 'react';
import { fmtDate, statusStyle } from '../lib/helpers';
import { apiFetch } from '../lib/api';

export default function Analytics() {
  const [s, setS] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    apiFetch('/api/stats?days=30').then(async (r) => {
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d?.error?.message || 'Failed to load analytics');
      setS(d);
    }).catch((e) => setError(e.message));
  }, []);
  if (error) return <div className='p-8'><div className='bg-rose-50 ring-1 ring-rose-200 text-rose-700 rounded-2xl p-4 text-sm'>Analytics unavailable: {error}</div></div>;
  if (!s) return <div className='p-8'><div className='h-64 bg-white rounded-3xl animate-pulse' /></div>;

  const chan = Object.entries(s.channels || {});
  const maxC = Math.max(1, ...chan.map((x: any) => x[1] as number));
  const top = s.top_knowledge || [];
  const maxV = Math.max(1, ...top.map((k: any) => k.views || 0));
  const cards: [string, string][] = [
    ['Resolution rate', `${s.resolution_rate}%`],
    ['Avg groundedness', s.avg_groundedness == null ? '— (no scored answers yet)' : `${Math.round(s.avg_groundedness * 100)}% (n=${s.avg_groundedness_n})`],
    ['CSAT', s.csat == null ? '— (no ratings yet)' : `${s.csat} / 5 (n=${s.csat_n})`],
    ['Staff handoffs (period)', String(s.usage?.escalations_period ?? s.escalated)],
  ];

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1400px] mx-auto space-y-6'>
      <div className='flex flex-wrap justify-between gap-3'>
        <div><h1 className='font-display text-3xl font-bold'>Analytics</h1><p className='text-slate-500 mt-1'>Computed live from this workspace's conversations, messages and usage events. Groundedness is a retrieval-overlap signal, not a confidence probability.</p></div>
        <a href='/api/stats?format=csv' className='h-fit bg-white ring-1 ring-slate-200 px-4 py-2.5 rounded-xl text-sm font-bold' onClick={async (e) => { e.preventDefault(); const r = await apiFetch('/api/stats?format=csv'); const blob = await r.blob(); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'resolveai-analytics.csv'; a.click(); }}>Export CSV</a>
      </div>

      <div className='grid grid-cols-2 lg:grid-cols-4 gap-4'>{cards.map(([l, v]) => <div key={l} className='bg-white rounded-3xl p-5 ring-1 ring-slate-100'><div className='text-2xl lg:text-3xl font-display font-bold'>{v}</div><div className='text-sm text-slate-500 mt-1'>{l}</div></div>)}</div>

      <div className='grid grid-cols-2 lg:grid-cols-4 gap-4'>
        {[['AI messages (period)', String(s.usage?.ai_messages_period ?? 0)], ['Prompt tokens', String(s.usage?.prompt_tokens ?? 0)], ['Completion tokens', String(s.usage?.completion_tokens ?? 0)], ['Est. AI cost (USD)', `$${Number(s.usage?.estimated_cost_usd || 0).toFixed(4)}`]].map(([l, v]) => <div key={l} className='bg-white rounded-3xl p-5 ring-1 ring-slate-100'><div className='text-xl lg:text-2xl font-display font-bold'>{v}</div><div className='text-sm text-slate-500 mt-1'>{l}</div></div>)}
      </div>
      <p className='text-xs text-slate-400'>Avg first response: {s.avg_first_response_seconds == null ? 'no completed exchanges yet' : `${s.avg_first_response_seconds}s`} · Open tickets: {s.open_tickets} · By status: {Object.entries(s.by_status || {}).map(([k, v]) => `${k} ${v}`).join(' · ') || 'none yet'}</p>

      <div className='grid lg:grid-cols-2 gap-5'>
        <div className='bg-white rounded-3xl ring-1 ring-slate-100 p-5'><h3 className='font-display font-bold'>Conversations by channel</h3><div className='space-y-4 mt-5'>{chan.length === 0 && <p className='text-slate-400 text-sm'>No conversations yet.</p>}{chan.map(([k, v]: any) => <div key={k}><div className='flex justify-between text-sm'><span className='font-semibold'>{k}</span><b>{v}</b></div><div className='h-3 bg-slate-100 rounded-full mt-1'><div className='h-full bg-gradient-to-r from-violet-600 to-fuchsia-400 rounded-full' style={{ width: `${(v / maxC) * 100}%` }} /></div></div>)}</div></div>
        <div className='bg-white rounded-3xl ring-1 ring-slate-100 p-5'><h3 className='font-display font-bold'>Most-used knowledge</h3><p className='text-xs text-slate-500'>Sources cited in AI answers — keep these polished.</p><div className='space-y-4 mt-5'>{top.length === 0 && <p className='text-slate-400 text-sm'>No sources yet.</p>}{top.map((k: any) => <div key={k.id}><div className='flex justify-between text-sm'><span className='font-semibold truncate mr-3'>{k.title}</span><b>{k.views}</b></div><div className='h-3 bg-slate-100 rounded-full mt-1'><div className='h-full bg-gradient-to-r from-emerald-500 to-emerald-400 rounded-full' style={{ width: `${((k.views || 0) / maxV) * 100}%` }} /></div></div>)}</div></div>
      </div>

      <div className='bg-white rounded-3xl ring-1 ring-slate-100 overflow-hidden'>
        <div className='p-5 font-display font-bold'>Recent escalations</div>
        <div className='divide-y'>{(s.escalations || []).length === 0 && <p className='p-5 text-slate-400 text-sm'>None — nothing has needed a human.</p>}
          {(s.escalations || []).map((c: any) => <div key={c.id} className='px-5 py-3 flex items-center gap-3 text-sm'><span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ring-1 ${statusStyle(c.status)}`}>{c.status}</span><span className='font-semibold truncate flex-1'>{c.subject}</span><span className='text-slate-400'>{fmtDate(c.updated_at)}</span></div>)}
        </div>
      </div>
      <p className='text-xs text-slate-400'>Metric definitions: docs/API_REFERENCE.md#analytics. Resolution rate = (ai_resolved + resolved) / total conversations. Groundedness = share of answer content words present in retrieved chunks (heuristic signal, threshold-gated).</p>
    </div>
  );
}
