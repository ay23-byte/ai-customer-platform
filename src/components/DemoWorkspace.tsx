import { BookOpen, Bot, Flame, MessageSquare, TrendingUp, TriangleAlert } from 'lucide-react';

/**
 * Demonstration workspace (UI mission #11/#12).
 *
 * Synthetic sample data rendered entirely client-side — NO API calls, NO
 * database writes. Every number below is computed from the sample arrays
 * in this file and is labelled as demonstration data everywhere it appears.
 * Real workspaces are completely unaffected by this view.
 */
const SAMPLE_CONVERSATIONS = [
  { customer: 'Sample Visitor 1', subject: 'Refund policy for unused items', channel: 'Chat widget', status: 'ai_resolved' },
  { customer: 'Sample Visitor 2', subject: 'How long does shipping take?', channel: 'Chat widget', status: 'ai_resolved' },
  { customer: 'Sample Visitor 3', subject: 'Resetting my password', channel: 'Chat widget', status: 'ai_resolved' },
  { customer: 'Sample Visitor 4', subject: 'Cancel my enterprise contract (legal)', channel: 'Chat widget', status: 'escalated' },
  { customer: 'Sample Visitor 5', subject: 'Do you support SSO with Okta?', channel: 'Playground', status: 'ai_resolved' },
  { customer: 'Sample Visitor 6', subject: 'Changed my mind about a seat increase', channel: 'Chat widget', status: 'open' },
  { customer: 'Sample Visitor 7', subject: 'API rate limits for integrations', channel: 'API', status: 'escalated' },
  { customer: 'Sample Visitor 8', subject: 'Copy of my invoice for March', channel: 'Chat widget', status: 'ai_resolved' },
];

const SAMPLE_KNOWLEDGE = [
  { title: 'Returns & exchanges policy (sample)', chunks: 12, views: 48 },
  { title: 'Shipping information (sample)', chunks: 6, views: 31 },
  { title: 'Account access guide (sample)', chunks: 9, views: 27 },
  { title: 'Billing FAQ (sample)', chunks: 14, views: 19 },
];

const VOLUME_14D = [3, 5, 4, 6, 8, 5, 7, 9, 6, 8, 10, 7, 9, 11]; // sample conversations/day
const CHANNELS: [string, number][] = [['Chat widget', 62], ['Playground', 24], ['API', 14]]; // sample %

const statusChip: Record<string, string> = {
  ai_resolved: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  escalated: 'bg-rose-50 text-rose-700 ring-rose-200',
  open: 'bg-amber-50 text-amber-700 ring-amber-200',
};

export default function DemoWorkspace({ go, preview = false, standalone = false }: { go: (v: string) => void; preview?: boolean; standalone?: boolean }) {
  const total = SAMPLE_CONVERSATIONS.length;
  const resolved = SAMPLE_CONVERSATIONS.filter((c) => c.status === 'ai_resolved').length;
  const escalated = SAMPLE_CONVERSATIONS.filter((c) => c.status === 'escalated').length;
  const rate = Math.round((resolved / total) * 100);
  const maxVol = Math.max(...VOLUME_14D);
  const maxViews = Math.max(...SAMPLE_KNOWLEDGE.map((k) => k.views));

  const kpis = [
    { label: 'Conversations', value: String(total), sub: 'all channels', icon: MessageSquare, cls: 'bg-violet-100 text-violet-700' },
    { label: 'AI resolution rate', value: `${rate}%`, sub: `${resolved} solved without staff`, icon: TrendingUp, cls: 'bg-emerald-100 text-emerald-700' },
    { label: 'Needs human help', value: String(escalated), sub: 'escalated tickets', icon: TriangleAlert, cls: 'bg-rose-100 text-rose-700' },
    { label: 'Knowledge sources', value: String(SAMPLE_KNOWLEDGE.length), sub: 'sample sources', icon: BookOpen, cls: 'bg-amber-100 text-amber-700' },
  ];

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1400px] mx-auto space-y-6'>
      <div role='status' className='flex flex-wrap items-center gap-3 bg-amber-50 ring-1 ring-amber-300 rounded-2xl px-4 py-3'>
        <Flame className='text-amber-600' size={18} />
        <p className='text-sm text-amber-900 flex-1 min-w-0 basis-52'>
          <b>DEMO WORKSPACE — synthetic sample data for evaluation.</b> Nothing on this page is connected
          to your real workspace, saved, or sent anywhere. Figures are computed from the sample
          dataset in this view only.
        </p>
        {!standalone && <button onClick={() => go('dashboard')} className='bg-slate-950 text-white text-sm font-bold px-4 py-2 rounded-xl'>{preview ? "Back to application" : "Open my real dashboard"}</button>}
      </div>

      <div>
        <p className='text-xs font-bold tracking-[.18em] text-violet-600 uppercase'>Demo · Nimbus Outfitters (sample business)</p>
        <h1 className='font-display text-3xl sm:text-4xl font-bold mt-1'>Good morning, Demo User 👋</h1>
        <p className='text-slate-500 mt-1'>Explore a representative dashboard populated with fictional example data. This is not a live workspace.</p>
      </div>

      <div className='grid sm:grid-cols-2 xl:grid-cols-4 gap-4'>
        {kpis.map((k) => (
          <div key={k.label} className='bg-white rounded-3xl ring-1 ring-slate-100 p-5 shadow-sm flex items-center gap-4'>
            <div className={`w-11 h-11 rounded-2xl grid place-items-center ${k.cls}`}><k.icon size={20} /></div>
            <div><div className='font-display text-2xl font-bold leading-none'>{k.value}</div><div className='text-xs text-slate-500 mt-1'>{k.label}</div><div className='text-[11px] text-slate-400'>{k.sub}</div></div>
          </div>
        ))}
      </div>

      <div className='grid lg:grid-cols-5 gap-4'>
        <div className='lg:col-span-3 bg-white rounded-3xl ring-1 ring-slate-100 p-5 shadow-sm'>
          <h3 className='font-display font-bold'>Conversation volume <span className='text-xs font-normal text-slate-400'>(sample · last 14 days)</span></h3>
          <div className='flex items-end gap-1.5 h-44 mt-6' role='img' aria-label={`Sample conversation volume chart, last day ${VOLUME_14D.at(-1)} conversations`}>
            {VOLUME_14D.map((v, i) => (
              <div key={i} className='flex-1 flex flex-col items-center gap-2'>
                <div className='w-full flex flex-col justify-end h-36'>
                  <div title={`${v} sample conversations`} className='w-full rounded-t-lg bg-gradient-to-t from-violet-600 to-fuchsia-400 min-h-[6px]' style={{ height: `${Math.max(8, (v / maxVol) * 100)}%` }} />
                </div>
                <span className='text-[9px] text-slate-400 hidden sm:block'>D{i + 1}</span>
              </div>
            ))}
          </div>
          <div className='flex gap-4 text-xs text-slate-500 mt-2'><span className='flex items-center gap-1'><span className='w-2 h-2 bg-violet-500 rounded-full' /> Sample conversations</span></div>
        </div>

        <div className='lg:col-span-2 bg-white rounded-3xl ring-1 ring-slate-100 p-5 shadow-sm'>
          <h3 className='font-display font-bold'>By channel <span className='text-xs font-normal text-slate-400'>(sample)</span></h3>
          <div className='space-y-4 mt-5'>
            {CHANNELS.map(([k, v]) => (
              <div key={k}>
                <div className='flex justify-between text-sm'><span className='font-semibold'>{k}</span><b>{v}%</b></div>
                <div className='h-3 bg-slate-100 rounded-full mt-1'><div className='h-full bg-gradient-to-r from-emerald-500 to-emerald-400 rounded-full' style={{ width: `${v}%` }} /></div>
              </div>
            ))}
          </div>
          <h3 className='font-display font-bold mt-7'>Most-used knowledge <span className='text-xs font-normal text-slate-400'>(sample)</span></h3>
          <div className='space-y-3 mt-4'>
            {SAMPLE_KNOWLEDGE.map((k) => (
              <div key={k.title}>
                <div className='flex justify-between text-sm'><span className='font-semibold truncate mr-3'>{k.title}</span><b>{k.views}</b></div>
                <div className='h-2.5 bg-slate-100 rounded-full mt-1'><div className='h-full bg-gradient-to-r from-violet-600 to-fuchsia-400 rounded-full' style={{ width: `${(k.views / maxViews) * 100}%` }} /></div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className='grid lg:grid-cols-5 gap-4'>
        <div className='lg:col-span-3 bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm overflow-hidden'>
          <div className='p-5 font-display font-bold flex items-center gap-2'><Bot size={18} className='text-violet-600' /> Sample conversations</div>
          <div className='divide-y'>
            {SAMPLE_CONVERSATIONS.map((c, i) => (
              <div key={i} className='px-5 py-3.5 flex items-center gap-3'>
                <div className='w-9 h-9 rounded-full bg-violet-100 text-violet-700 grid place-items-center font-bold text-xs' aria-hidden='true'>{c.customer.slice(-1)}</div>
                <div className='flex-1 min-w-0'>
                  <div className='font-semibold text-sm truncate'>{c.subject}</div>
                  <div className='text-xs text-slate-500'>{c.customer} · {c.channel}</div>
                </div>
                <span className={`text-[11px] font-bold px-2 py-1 rounded-full ring-1 ${statusChip[c.status]}`}>{c.status.replace('_', ' ')}</span>
              </div>
            ))}
          </div>
        </div>
        <div className='lg:col-span-2 bg-gradient-to-br from-slate-950 via-violet-950 to-fuchsia-900 text-white rounded-3xl p-5 shadow-xl'>
          <h3 className='font-display font-bold text-lg'>Explore the application</h3>
          <p className='text-white/70 text-sm mt-2'>The live application uses authenticated workspace data. This sample does not invoke the AI provider or create records.</p>
          {!standalone && <button onClick={() => go('dashboard')} className='mt-4 bg-white text-slate-950 font-bold py-2.5 px-4 rounded-xl text-sm'>{preview ? "Back to application" : "Go to my dashboard"}</button>}
          {!standalone && !preview && <button onClick={() => go('playground')} className='mt-2 w-full bg-white/10 ring-1 ring-white/25 text-white font-bold py-2.5 px-4 rounded-xl text-sm'>Try the AI playground</button>}
        </div>
      </div>
    </div>
  );
}
