import { useEffect, useState } from 'react';
import { BarChart3, Download, TrendingUp, TriangleAlert } from 'lucide-react';
import { apiJson } from '../lib/api';
import { Button, EmptyState, ErrorState, Select, Skeleton } from './ui';
import { toast } from '../lib/toast';
import { useRouterGo } from '../lib/nav';
import { statusStyle } from '../lib/helpers';

const STATUS_LABEL: Record<string, string> = { open: 'Open', ai_resolved: 'AI-resolved', escalated: 'Escalated', in_progress: 'In progress', resolved: 'Resolved', closed: 'Closed' };

export default function Analytics() {
  const go = useRouterGo();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [days, setDays] = useState(30);

  const load = () => {
    apiJson<any>(`/api/stats?days=${days}`).then(setData).catch((e) => setError(e?.message || 'Could not load analytics'));
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [days]);

  if (error && !data) return <ErrorState message={`Analytics unavailable: ${error}`} onRetry={() => { setData(null); setError(''); load(); }} />;
  if (!data) return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1400px] mx-auto space-y-4' aria-busy='true'>
      <Skeleton className='h-10 w-56' />
      <div className='grid grid-cols-2 lg:grid-cols-4 gap-4'>{[0, 1, 2, 3].map((i) => <Skeleton key={i} className='h-28' />)}</div>
      <Skeleton className='h-80' />
    </div>
  );

  const series: any[] = Array.isArray(data.days) ? data.days : [];
  const maxSeries = Math.max(1, ...series.map((d) => d.conversations || 0));
  const byStatus: [string, number][] = (Object.entries(data.by_status || {}) as [string, number][]).filter(([, v]) => Number(v) > 0).sort((a, b) => Number(b[1]) - Number(a[1]));
  const maxStatus = Math.max(1, ...byStatus.map(([, v]) => Number(v)));
  const channels: [string, number][] = (Object.entries(data.channels || {}) as [string, number][]).sort((a, b) => Number(b[1]) - Number(a[1]));
  const maxChannel = Math.max(1, ...channels.map(([, v]) => Number(v)));
  const usage = data.usage || {};

  const exportCsv = () => {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = ['date,conversations,escalated', ...series.map((d) => [d.date, d.conversations, d.escalated].map(esc).join(','))];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `resolveai-analytics-${days}d.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast(`Exported ${series.length} days of daily conversation/escalation counts (CSV)`);
  };

  const kpi = (label: string, value: React.ReactNode, sub: string, tip: string) => (
    <div className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-4 sm:p-5' title={tip}>
      <div className='text-xs font-bold uppercase tracking-wide text-slate-400'>{label}</div>
      <div className='font-display text-2xl sm:text-3xl font-bold mt-1'>{value}</div>
      <div className='text-xs text-slate-500 mt-1'>{sub}</div>
    </div>
  );

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1400px] mx-auto space-y-6'>
      <div className='flex flex-wrap items-end justify-between gap-3'>
        <div>
          <h1 className='font-display text-2xl sm:text-3xl font-bold flex items-center gap-2'><BarChart3 className='text-violet-600' /> Analytics</h1>
          <p className='text-slate-500 mt-1'>Real workspace metrics from the stats API. Period figures cover the selected window; status totals are all-time and labelled as such.</p>
        </div>
        <div className='flex items-center gap-2'>
          <label className='flex items-center gap-2 text-sm font-semibold text-slate-600'>Period
            <Select aria-label='Analytics period' value={days} onChange={(e) => { setData(null); setDays(Number(e.target.value)); }} className='!w-auto mt-0'>
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </Select>
          </label>
          <Button variant='secondary' onClick={exportCsv} disabled={!series.length}><Download size={15} /> Export CSV</Button>
        </div>
      </div>

      <div className='grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4'>
        {kpi('AI messages', usage.ai_messages_period ?? '—', `in last ${days} days`, 'AI messages generated in the selected period (usage events)')}
        {kpi('Escalations', usage.escalations_period ?? '—', `in last ${days} days`, 'Escalation events recorded in the selected period')}
        {kpi('Avg first response', data.avg_first_response_seconds == null ? '—' : data.avg_first_response_seconds < 60 ? `${data.avg_first_response_seconds}s` : `${Math.round(data.avg_first_response_seconds / 60)}m`, 'period sample', 'Average time from first customer message to first AI/agent reply in the period')}
        {kpi('Avg groundedness', data.avg_groundedness_n > 0 ? `${Math.round(Number(data.avg_groundedness) * 100)}%` : '—', data.avg_groundedness_n > 0 ? `from ${data.avg_groundedness_n} AI answers` : 'no scored AI answers yet', 'Average retrieval-groundedness heuristic across scored AI answers in the period. Not an accuracy probability.')}
        {kpi('Prompt tokens', Number(usage.prompt_tokens || 0).toLocaleString(), 'in last 30 days window', 'Prompt tokens consumed by AI calls in the period')}
        {kpi('Completion tokens', Number(usage.completion_tokens || 0).toLocaleString(), 'in last 30 days window', 'Completion tokens produced by AI calls in the period')}
        {kpi('Est. provider cost', `$${Number(usage.estimated_cost_usd || 0).toFixed(4)}`, 'in last 30 days window', 'Estimated provider cost from usage events in the period')}
        {kpi('Resolution rate', data.total_conversations ? `${data.resolution_rate}%` : '—', 'all time (AI-resolved + resolved)', 'Share of all conversations ever resolved')}
      </div>

      <section className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5' aria-labelledby='an-trend'>
        <h2 id='an-trend' className='font-display font-bold'>Daily volume</h2>
        <p className='text-xs text-slate-400 mt-0.5'>New conversations per day (violet) and escalations that day (rose), last {days} days</p>
        {series.length === 0 ? <p className='text-sm text-slate-500 mt-6'>No data in this period yet.</p> : (
          <>
            <div className='flex items-end gap-1 h-48 mt-5 overflow-x-auto no-scrollbar' role='img' aria-label={`Bar chart: new conversations per day over the last ${days} days (peak ${maxSeries}). A data table follows for screen readers.`}>
              {series.map((d) => (
                <div key={d.date} className='flex-1 min-w-[14px] h-full flex items-end justify-center gap-px' title={`${d.label}: ${d.conversations} conversations, ${d.escalated} escalated`}>
                  <div className='w-2 rounded-t bg-gradient-to-t from-violet-600 to-fuchsia-400' style={{ height: `${Math.max(d.conversations ? 3 : 0, (d.conversations / maxSeries) * 100)}%` }} />
                  {d.escalated > 0 && <div className='w-1.5 rounded-t bg-rose-500' style={{ height: `${Math.max(3, (d.escalated / maxSeries) * 100)}%` }} />}
                </div>
              ))}
            </div>
            <div className='flex justify-between text-[10px] text-slate-400 mt-1'><span>{series[0]?.label}</span><span>{series[series.length - 1]?.label}</span></div>
            <details className='mt-3'>
              <summary className='text-xs font-bold text-violet-700 cursor-pointer'>Daily data as a table</summary>
              <div className='overflow-x-auto mt-2 max-h-56 overflow-y-auto'>
                <table className='w-full text-xs'><thead><tr className='text-left text-slate-400'><th className='py-1 pr-3'>Date</th><th className='pr-3'>Conversations</th><th>Escalated</th></tr></thead>
                  <tbody>{series.map((d) => <tr key={d.date} className='border-t border-slate-100'><td className='py-1 pr-3'>{d.label} ({d.date})</td><td className='pr-3'>{d.conversations}</td><td>{d.escalated}</td></tr>)}</tbody>
                </table>
              </div>
            </details>
          </>
        )}
      </section>

      <div className='grid lg:grid-cols-3 gap-5 items-start'>
        <section className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5' aria-labelledby='an-status'>
          <h2 id='an-status' className='font-display font-bold'>Conversation status</h2>
          <p className='text-xs text-slate-400 mt-0.5'>All-time counts by current status ({data.total_conversations ?? 0} total)</p>
          {byStatus.length === 0 ? <p className='text-sm text-slate-500 mt-3'>No conversations yet.</p> : byStatus.map(([s, v]) => (
            <div key={s} className='mt-3' title={`${STATUS_LABEL[s] || s}: ${v}`}>
              <div className='flex justify-between text-xs'><span className='font-semibold'>{STATUS_LABEL[s] || s}</span><span className='text-slate-400'>{v}</span></div>
              <div className='h-2 bg-slate-100 rounded-full mt-1 overflow-hidden'><div className={`h-full rounded-full ${s === 'escalated' ? 'bg-rose-500' : s === 'ai_resolved' || s === 'resolved' ? 'bg-emerald-500' : 'bg-violet-500'}`} style={{ width: `${(Number(v) / maxStatus) * 100}%` }} /></div>
            </div>
          ))}
        </section>

        <section className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5' aria-labelledby='an-channel'>
          <h2 id='an-channel' className='font-display font-bold'>Channels</h2>
          <p className='text-xs text-slate-400 mt-0.5'>Conversations by channel in the selected period</p>
          {channels.length === 0 ? <p className='text-sm text-slate-500 mt-3'>No channel data in this period.</p> : channels.map(([name, v]) => (
            <div key={name} className='mt-3' title={`${name}: ${v}`}>
              <div className='flex justify-between text-xs'><span className='font-semibold capitalize'>{name}</span><span className='text-slate-400'>{v}</span></div>
              <div className='h-2 bg-slate-100 rounded-full mt-1 overflow-hidden'><div className='h-full bg-sky-500 rounded-full' style={{ width: `${(Number(v) / maxChannel) * 100}%` }} /></div>
            </div>
          ))}
          <p className='text-[11px] text-slate-400 mt-4'>Per-agent performance is not computed by the current stats API, so no agent filter or ranking is shown here rather than faked (see Phase 03 ledger).</p>
        </section>

        <section className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5' aria-labelledby='an-esc'>
          <h2 id='an-esc' className='font-display font-bold flex items-center gap-2'><TriangleAlert size={16} className='text-rose-500' /> Recent escalations</h2>
          <p className='text-xs text-slate-400 mt-0.5'>Escalated conversations needing a human — click to open in the Inbox</p>
          {(data.escalations || []).length === 0 ? <p className='text-sm text-slate-500 mt-3'>No escalations recorded. {data.unanswered_hint || ''}</p> : (
            <ul className='mt-2 divide-y divide-slate-50'>
              {(data.escalations || []).slice(0, 8).map((c: any) => (
                <li key={c.id}>
                  <button onClick={() => go('inbox', { conv: c.id })} className='w-full text-left py-2.5 hover:bg-slate-50 rounded-lg px-1' title='Open in Inbox'>
                    <span className='flex items-center gap-2'>
                      <span className='text-sm font-semibold truncate flex-1'>{c.subject || 'Escalated conversation'}</span>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ring-1 capitalize ${statusStyle(c.status || 'escalated')}`}>{(c.status || 'escalated').replace('_', ' ')}</span>
                    </span>
                    <span className='block text-xs text-slate-400 truncate mt-0.5'>{c.customer_name || ''} · {c.updated_at ? new Date(c.updated_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button onClick={() => go('inbox')} className='mt-3 text-sm font-bold text-violet-700 hover:underline flex items-center gap-1'><TrendingUp size={13} /> Open the full inbox</button>
        </section>
      </div>

      {(data.csat_n ?? 0) === 0 && (
        <EmptyState icon={<BarChart3 size={36} />} title='CSAT not collected yet' description='Satisfaction ratings appear here once visitors rate conversations (widget ⭐ flow). No ratings exist for this workspace yet, so no score is shown.' />
      )}
    </div>
  );
}
