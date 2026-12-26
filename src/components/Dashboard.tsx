import { useEffect, useState } from 'react';
import { ArrowRight, BookOpen, Bot, CheckCircle2, Circle, Code2, Inbox, Layers, MessagesSquare, PlayCircle, Star, Ticket, Timer, TrendingUp, TriangleAlert } from 'lucide-react';
import { apiJson } from '../lib/api';
import { ErrorState, Select, Skeleton } from './ui';
import { toastError } from '../lib/toast';
import { statusStyle } from '../lib/helpers';
import type { Go } from '../App';

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

export default function Dashboard({ go, workspaceName, userLabel }: { go: Go; workspaceName?: string; userLabel?: string }) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [days, setDays] = useState(30);

  const load = () => {
    apiJson<any>(`/api/stats?days=${days}`)
      .then(setData)
      .catch((e) => { setError(e?.message || 'Could not load dashboard'); toastError(e); });
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [days]);

  if (error && !data) return <ErrorState message={`Dashboard unavailable: ${error}`} onRetry={() => { setData(null); setError(''); load(); }} />;
  if (!data) return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1400px] mx-auto space-y-4' aria-busy='true'>
      <Skeleton className='h-10 w-64' />
      <div className='grid grid-cols-2 lg:grid-cols-4 gap-4'>{[0, 1, 2, 3].map((i) => <Skeleton key={i} className='h-28' />)}</div>
      <Skeleton className='h-72' />
    </div>
  );

  const series: any[] = Array.isArray(data.days) ? data.days : [];
  const maxSeries = Math.max(1, ...series.map((d) => d.conversations || 0));
  const channels: [string, number][] = (Object.entries(data.channels || {}) as [string, number][]).sort((a, b) => Number(b[1]) - Number(a[1]));
  const maxChannel = Math.max(1, ...channels.map(([, v]) => Number(v)));
  const firstName = (userLabel || '').split('@')[0].split(/[.\s_]+/).filter(Boolean)[0] || '';

  const kpi = (label: string, value: React.ReactNode, sub: string, icon: React.ReactNode, tip: string) => (
    <div className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-4 sm:p-5' title={tip}>
      <div className='flex items-start justify-between'><span className='text-xs font-bold uppercase tracking-wide text-slate-400'>{label}</span><span className='text-violet-600' aria-hidden='true'>{icon}</span></div>
      <div className='font-display text-2xl sm:text-3xl font-bold mt-1'>{value}</div>
      <div className='text-xs text-slate-500 mt-1'>{sub}</div>
    </div>
  );

  const checklist = [
    { done: (data.knowledge_count || 0) > 0, label: 'Add your first knowledge source', view: 'knowledge', cta: 'Open Knowledge Base' },
    { done: (data.total_conversations || 0) > 0, label: 'Receive a first conversation (widget or playground)', view: 'playground', cta: 'Test in Playground' },
    { done: (data.ai_resolved || 0) > 0, label: 'Let the AI resolve a conversation', view: 'playground', cta: 'Ask a test question' },
    { done: false, label: 'Embed the widget on your website', view: 'widget', cta: 'Get the install snippet' },
  ];

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1400px] mx-auto space-y-6'>
      <div className='flex flex-wrap items-end justify-between gap-3'>
        <div>
          <h1 className='font-display text-2xl sm:text-3xl font-bold'>{greeting()}{firstName ? `, ${firstName}` : ''}</h1>
          <p className='text-slate-500 mt-1'>{workspaceName ? `${workspaceName} · ` : ''}Here is how your support is performing. Totals are all-time; the trend and usage cover the selected period.</p>
        </div>
        <label className='flex items-center gap-2 text-sm font-semibold text-slate-600'>
          Period
          <Select aria-label='Dashboard period' value={days} onChange={(e) => { setData(null); setDays(Number(e.target.value)); }} className='!w-auto mt-0'>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </Select>
        </label>
      </div>

      <div className='grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4'>
        {kpi('Conversations', data.total_conversations ?? '—', 'all time', <MessagesSquare size={18} />, 'Total conversations in this workspace (all time)')}
        {kpi('AI-resolved', data.ai_resolved ?? '—', data.total_conversations ? `${Math.round(((data.ai_resolved || 0) / data.total_conversations) * 100)}% of all conversations` : 'no conversations yet', <Bot size={18} />, 'Conversations resolved by the AI without human takeover (all time)')}
        {kpi('Escalated', data.escalated ?? '—', 'need human attention', <TriangleAlert size={18} />, 'Conversations the AI escalated to staff (all time). Open the Inbox to work them.')}
        {kpi('Open tickets', data.open_tickets ?? '—', 'open or in progress', <Ticket size={18} />, 'Tickets currently open or in progress')}
        {kpi('Avg first response', data.avg_first_response_seconds == null ? '—' : data.avg_first_response_seconds < 60 ? `${data.avg_first_response_seconds}s` : `${Math.round(data.avg_first_response_seconds / 60)}m`, data.avg_first_response_seconds == null ? 'no measurable response yet' : `in selected period`, <Timer size={18} />, 'Average time from first customer message to first AI or agent reply, sampled from conversations in the period')}
        {kpi('Resolution rate', data.total_conversations ? `${data.resolution_rate}%` : '—', 'AI-resolved + resolved, all time', <TrendingUp size={18} />, 'Share of all conversations resolved (by AI or staff)')}
        {kpi('CSAT', data.csat_n > 0 ? `${data.csat}/5` : '—', data.csat_n > 0 ? `from ${data.csat_n} ratings` : 'no ratings collected yet', <Star size={18} />, 'Customer satisfaction average — shown only when visitors actually rate conversations')}
        {kpi('Knowledge sources', `${data.active_knowledge ?? 0}/${data.knowledge_count ?? 0}`, `${data.total_chunks ?? 0} chunks indexed`, <BookOpen size={18} />, 'Active / total knowledge sources and total indexed chunks')}
      </div>

      <div className='grid lg:grid-cols-[1fr_340px] gap-5 items-start'>
        <section className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5' aria-labelledby='dash-trend'>
          <h2 id='dash-trend' className='font-display font-bold'>Conversation volume</h2>
          <p className='text-xs text-slate-400 mt-0.5'>New conversations per day (violet) and escalations that day (rose)</p>
          {series.length === 0 ? <p className='text-sm text-slate-500 mt-6'>No conversation data for this period yet.</p> : (
            <>
              <div className='flex items-end gap-1 h-44 mt-5 overflow-x-auto no-scrollbar' role='img' aria-label={`Bar chart of new conversations per day over the last ${days} days. Peak ${maxSeries} on a single day. A data table follows.`}>
                {series.map((d) => (
                  <div key={d.date} className='flex-1 min-w-[14px] flex flex-col items-center justify-end h-full group' title={`${d.label}: ${d.conversations} conversations, ${d.escalated} escalated`}>
                    <div className='w-full flex items-end justify-center gap-px h-full'>
                      <div className='w-2 rounded-t bg-gradient-to-t from-violet-600 to-fuchsia-400' style={{ height: `${Math.max(d.conversations ? 3 : 0, (d.conversations / maxSeries) * 100)}%` }} />
                      {d.escalated > 0 && <div className='w-1.5 rounded-t bg-rose-500' style={{ height: `${Math.max(3, (d.escalated / maxSeries) * 100)}%` }} />}
                    </div>
                  </div>
                ))}
              </div>
              <div className='flex justify-between text-[10px] text-slate-400 mt-1'><span>{series[0]?.label}</span><span>{series[series.length - 1]?.label}</span></div>
              <details className='mt-3'>
                <summary className='text-xs font-bold text-violet-700 cursor-pointer'>Chart data as a table</summary>
                <div className='overflow-x-auto mt-2 max-h-48 overflow-y-auto'>
                  <table className='w-full text-xs'><thead><tr className='text-left text-slate-400'><th className='py-1 pr-3'>Date</th><th className='pr-3'>Conversations</th><th>Escalated</th></tr></thead>
                    <tbody>{series.map((d) => <tr key={d.date} className='border-t border-slate-100'><td className='py-1 pr-3'>{d.label}</td><td className='pr-3'>{d.conversations}</td><td>{d.escalated}</td></tr>)}</tbody>
                  </table>
                </div>
              </details>
            </>
          )}
          <div className='grid sm:grid-cols-2 gap-5 mt-6'>
            <div>
              <h3 className='font-bold text-sm flex items-center gap-2'><Layers size={15} className='text-violet-600' /> Channels (period)</h3>
              {channels.length === 0 ? <p className='text-sm text-slate-500 mt-2'>No channel data in this period.</p> : channels.map(([name, v]) => (
                <div key={name} className='mt-2.5' title={`${name}: ${v} conversations`}>
                  <div className='flex justify-between text-xs'><span className='font-semibold capitalize'>{name}</span><span className='text-slate-400'>{v}</span></div>
                  <div className='h-2 bg-slate-100 rounded-full mt-1 overflow-hidden'><div className='h-full bg-violet-500 rounded-full' style={{ width: `${(Number(v) / maxChannel) * 100}%` }} /></div>
                </div>
              ))}
            </div>
            <div>
              <h3 className='font-bold text-sm flex items-center gap-2'><BookOpen size={15} className='text-emerald-600' /> Most-used knowledge</h3>
              {(data.top_knowledge || []).length === 0 ? <p className='text-sm text-slate-500 mt-2'>The AI has not cited any source in this period yet.</p> : (data.top_knowledge || []).map((k: any) => (
                <button key={k.id} onClick={() => go('knowledge', { kb: k.id })} className='w-full flex justify-between gap-2 text-left mt-2.5 text-sm hover:bg-slate-50 rounded-lg px-1 py-0.5' title='Open this source in the Knowledge Base'>
                  <span className='truncate font-medium'>{k.title}</span><span className='text-xs text-slate-400 shrink-0'>{k.views || 0} uses</span>
                </button>
              ))}
            </div>
          </div>
        </section>

        <div className='space-y-5'>
          <section className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5' aria-labelledby='dash-recent'>
            <h2 id='dash-recent' className='font-display font-bold flex items-center justify-between'>Recent conversations
              <button onClick={() => go('inbox')} className='text-xs font-bold text-violet-700 hover:underline flex items-center gap-1'>Open inbox <ArrowRight size={12} /></button>
            </h2>
            {(data.recent || []).length === 0 ? <p className='text-sm text-slate-500 mt-3'>No conversations yet. Test your agent in the Playground or embed the widget.</p> : (
              <ul className='mt-2 divide-y divide-slate-50'>
                {(data.recent || []).slice(0, 6).map((c: any) => (
                  <li key={c.id}>
                    <button onClick={() => go('inbox', { conv: c.id })} className='w-full text-left py-2.5 hover:bg-slate-50 rounded-lg px-1' title='Open in Inbox'>
                      <span className='flex items-center gap-2'><span className='text-sm font-semibold truncate flex-1'>{c.subject || 'Conversation'}</span>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ring-1 capitalize ${statusStyle(c.status || '')}`}>{(c.status || '').replace('_', ' ')}</span></span>
                      <span className='block text-xs text-slate-400 truncate mt-0.5'>{c.customer_name || ''} · {c.channel || ''} · {c.updated_at ? new Date(c.updated_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : ''}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5' aria-labelledby='dash-start'>
            <h2 id='dash-start' className='font-display font-bold'>Getting started</h2>
            <ul className='mt-3 space-y-3'>
              {checklist.map((c) => (
                <li key={c.label} className='flex items-start gap-2.5'>
                  {c.done ? <CheckCircle2 size={18} className='text-emerald-500 shrink-0 mt-0.5' /> : <Circle size={18} className='text-slate-300 shrink-0 mt-0.5' />}
                  <div className='min-w-0 flex-1'>
                    <p className={`text-sm font-semibold ${c.done ? 'text-slate-400 line-through' : 'text-slate-800'}`}>{c.label}</p>
                    {!c.done && <button onClick={() => go(c.view)} className='text-xs font-bold text-violet-700 hover:underline mt-0.5'>{c.cta} →</button>}
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section className='bg-gradient-to-br from-violet-600 to-fuchsia-600 rounded-3xl text-white p-5 shadow-lg shadow-violet-600/20' aria-labelledby='dash-quick'>
            <h2 id='dash-quick' className='font-display font-bold flex items-center gap-2'><PlayCircle size={18} /> Quick actions</h2>
            <div className='grid grid-cols-2 gap-2 mt-3'>
              <button onClick={() => go('inbox')} className='bg-white/15 hover:bg-white/25 rounded-xl px-3 py-2.5 text-sm font-bold flex items-center gap-2'><Inbox size={15} /> Inbox</button>
              <button onClick={() => go('knowledge')} className='bg-white/15 hover:bg-white/25 rounded-xl px-3 py-2.5 text-sm font-bold flex items-center gap-2'><BookOpen size={15} /> Add knowledge</button>
              <button onClick={() => go('playground')} className='bg-white/15 hover:bg-white/25 rounded-xl px-3 py-2.5 text-sm font-bold flex items-center gap-2'><Bot size={15} /> Test AI</button>
              <button onClick={() => go('widget')} className='bg-white/15 hover:bg-white/25 rounded-xl px-3 py-2.5 text-sm font-bold flex items-center gap-2'><Code2 size={15} /> Widget</button>
            </div>
            <p className='text-xs text-white/70 mt-3'>AI messages in period: {data.usage?.ai_messages_period ?? 0} · est. provider cost: ${Number(data.usage?.estimated_cost_usd || 0).toFixed(4)}</p>
          </section>
        </div>
      </div>
    </div>
  );
}
