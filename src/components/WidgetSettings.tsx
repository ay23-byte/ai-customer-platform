import { useEffect, useState } from 'react';
import { Copy, Check, RefreshCw, Code2 } from 'lucide-react';
import { apiFetch, apiJson } from '../lib/api';

export default function WidgetSettings() {
  const [cfg, setCfg] = useState<any>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [domainsText, setDomainsText] = useState('');
  const [questionsText, setQuestionsText] = useState('');

  useEffect(() => {
    apiFetch('/api/widget-config').then(async (r) => {
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d?.error?.message || 'Failed to load widget config');
      setCfg(d);
      setDomainsText((d.allowed_domains || []).join('\n'));
      setQuestionsText((d.suggested_questions || []).join('\n'));
    }).catch((e) => setError(e.message));
  }, []);

  if (error) return <div className='p-8'><div role='alert' className='bg-rose-50 ring-1 ring-rose-200 text-rose-700 rounded-2xl p-4 text-sm'>Widget settings unavailable: {error}</div></div>;
  if (!cfg) return <div className='p-8'><div className='h-64 bg-white rounded-3xl animate-pulse' /></div>;

  const snippet = cfg.install_snippet || `<script src="/widget.js" data-resolveai-key="${cfg.public_key}" async></script>`;
  const save = async (e: any) => {
    e.preventDefault();
    try {
      const updated = await apiJson('/api/widget-config', {
        method: 'PUT',
        body: {
          bot_name: cfg.bot_name, welcome_message: cfg.welcome_message, primary_color: cfg.primary_color,
          logo_url: cfg.logo_url || '', theme: cfg.theme, show_sources: cfg.show_sources,
          allowed_domains: domainsText.split('\n').map((s) => s.trim()).filter(Boolean),
          suggested_questions: questionsText.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 6),
        },
      });
      setCfg(updated); setSaved(true); setTimeout(() => setSaved(false), 2500);
    } catch (err: any) { setError(err?.message || 'Save failed'); }
  };
  const rotate = async () => {
    if (!confirm('Rotate the public key? Existing embeds must be updated with the new snippet.')) return;
    const updated = await apiJson('/api/widget-config', { method: 'POST', body: {} });
    setCfg(updated);
  };
  const copy = async () => { await navigator.clipboard.writeText(snippet); setCopied(true); setTimeout(() => setCopied(false), 2000); };

  const inputCls = 'w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5 text-sm';

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1100px] mx-auto space-y-6'>
      <div><h1 className='font-display text-3xl font-bold'>Widget customization</h1><p className='text-slate-500 mt-1'>Embed this chatbot on your own website. The public key below is a scoped widget identifier — it grants no admin access.</p></div>

      <form onSubmit={save} className='grid lg:grid-cols-[1fr_340px] gap-5 items-start'>
        <div className='bg-white rounded-3xl ring-1 ring-slate-100 p-6 space-y-4'>
          <label className='block'><span className='text-xs font-bold'>Bot name</span><input value={cfg.bot_name || ''} onChange={(e) => setCfg({ ...cfg, bot_name: e.target.value })} className={inputCls} /></label>
          <label className='block'><span className='text-xs font-bold'>Welcome message</span><textarea rows={2} value={cfg.welcome_message || ''} onChange={(e) => setCfg({ ...cfg, welcome_message: e.target.value })} className={inputCls} /></label>
          <div className='grid sm:grid-cols-2 gap-3'>
            <label className='block'><span className='text-xs font-bold'>Primary color</span><div className='flex gap-2 mt-1'><input type='color' value={/^#[0-9a-f]{6}$/i.test(cfg.primary_color || '') ? cfg.primary_color : '#7c3aed'} onChange={(e) => setCfg({ ...cfg, primary_color: e.target.value })} className='w-12 h-10 ring-1 ring-slate-200 rounded-lg' aria-label='Primary color picker' /><input value={cfg.primary_color || ''} onChange={(e) => setCfg({ ...cfg, primary_color: e.target.value })} className='flex-1 ring-1 ring-slate-200 rounded-xl px-3 py-2 text-sm' /></div></label>
            <label className='block'><span className='text-xs font-bold'>Theme</span><select value={cfg.theme || 'auto'} onChange={(e) => setCfg({ ...cfg, theme: e.target.value })} className={inputCls}><option value='auto'>Auto (follow visitor OS)</option><option value='light'>Light</option><option value='dark'>Dark</option></select></label>
          </div>
          <label className='block'><span className='text-xs font-bold'>Logo URL (optional, https)</span><input value={cfg.logo_url || ''} onChange={(e) => setCfg({ ...cfg, logo_url: e.target.value })} placeholder='https://…/logo.png' className={inputCls} /></label>
          <label className='block'><span className='text-xs font-bold'>Suggested questions (one per line, max 6)</span><textarea rows={3} value={questionsText} onChange={(e) => setQuestionsText(e.target.value)} placeholder={'What are your opening hours?\nHow do returns work?'} className={inputCls} /></label>
          <label className='block'><span className='text-xs font-bold'>Allowed domains (one per line)</span><textarea rows={3} value={domainsText} onChange={(e) => setDomainsText(e.target.value)} placeholder={'yourshop.com\nhelp.yourbusiness.com'} className={inputCls} /><span className='text-xs text-slate-400'>Leave empty to allow any site (rate-limited). Restricting domains is strongly recommended.</span></label>
          <label className='flex items-center gap-2 text-sm font-semibold'><input type='checkbox' checked={cfg.show_sources !== false} onChange={(e) => setCfg({ ...cfg, show_sources: e.target.checked })} className='accent-violet-600 w-4 h-4' /> Show source titles in answers</label>
          <div className='flex gap-2'>
            <button className='bg-slate-950 text-white px-5 py-2.5 rounded-xl font-bold text-sm'>{saved ? 'Saved ✓' : 'Save widget settings'}</button>
            <button type='button' onClick={rotate} className='bg-white ring-1 ring-slate-200 px-4 py-2.5 rounded-xl font-bold text-sm flex gap-2 items-center'><RefreshCw size={15} /> Rotate key</button>
          </div>
        </div>

        <div className='space-y-4'>
          <div className='bg-slate-950 text-white rounded-3xl p-5'>
            <div className='flex justify-between items-center'><span className='text-xs font-bold bg-white/10 px-2 py-1 rounded-full flex gap-1 items-center'><Code2 size={13} /> INSTALL SNIPPET</span></div>
            <pre className='mt-3 text-[11px] leading-relaxed whitespace-pre-wrap break-all text-emerald-200 bg-white/5 rounded-xl p-3'>{snippet}</pre>
            <button type='button' onClick={copy} className='mt-3 w-full bg-white text-slate-950 font-bold py-2 rounded-lg text-sm flex gap-2 items-center justify-center'>{copied ? <><Check size={15} /> Copied</> : <><Copy size={15} /> Copy snippet</>}</button>
            <p className='text-xs text-white/50 mt-3'>Paste this before <code>&lt;/body&gt;</code> on your site. The widget loads config from <code>/api/widget</code> and chats via <code>/api/widget-chat</code> using only this public key.</p>
            <p className='text-xs text-white/50 mt-2'>Public key: <span className='break-all text-white/80'>{cfg.public_key}</span></p>
          </div>
          <div className='bg-white rounded-3xl ring-1 ring-slate-100 p-5 text-sm text-slate-600'>
            <h3 className='font-display font-bold text-slate-900'>Live preview</h3>
            <p className='mt-2'>Open the chat bubble in the bottom-right of this page is not available in the dashboard — use the Playground for authenticated testing, or embed the snippet on a staging page of your site to preview the real widget.</p>
          </div>
        </div>
      </form>
    </div>
  );
}
