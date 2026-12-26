import { useEffect, useMemo, useState } from 'react';
import { Check, Code2, Copy, Monitor, RefreshCw, Smartphone } from 'lucide-react';
import { apiJson } from '../lib/api';
import { Button, ConfirmDialog, ErrorState, Field, Input, Select, Skeleton, Textarea, Toggle } from './ui';
import { toast, toastError } from '../lib/toast';
import { validateWidgetConfig } from '../lib/widget';

const DEFAULTS = {
  bot_name: 'Support',
  welcome_message: 'Hi! How can I help you today?',
  primary_color: '#7c3aed',
  theme: 'auto',
  logo_url: '',
  show_sources: true,
  launcher_position: 'bottom-right',
  enabled: true,
};
const HEX_RE = /^#[0-9a-f]{6}$/i;

export default function WidgetSettings() {
  const [cfg, setCfg] = useState<any>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [domainsText, setDomainsText] = useState('');
  const [questionsText, setQuestionsText] = useState('');
  const [frame, setFrame] = useState<'desktop' | 'mobile'>('desktop');
  const [prefersDark] = useState(() => { try { return window.matchMedia('(prefers-color-scheme: dark)').matches; } catch { return false; } });

  useEffect(() => {
    apiJson<any>('/api/widget-config')
      .then((d) => {
        setCfg(d);
        setDomainsText((d.allowed_domains || []).join('\n'));
        setQuestionsText((d.suggested_questions || []).join('\n'));
      })
      .catch((e) => setError(e?.message || 'Failed to load widget config'));
  }, []);

  const validationErrors = useMemo(
    () => (cfg ? validateWidgetConfig(cfg, domainsText, questionsText) : []),
    [cfg, domainsText, questionsText],
  );

  const snippet = cfg?.install_snippet || (cfg ? `<script src="/widget.js" data-resolveai-key="${cfg.public_key}" async></script>` : '');

  const applyConfig = (d: any) => {
    setCfg(d);
    setDomainsText((d.allowed_domains || []).join('\n'));
    setQuestionsText((d.suggested_questions || []).join('\n'));
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (validationErrors.length) { toast(validationErrors[0], 'error'); return; }
    setSaving(true);
    try {
      const updated = await apiJson<any>('/api/widget-config', {
        method: 'PUT',
        body: {
          bot_name: cfg.bot_name, welcome_message: cfg.welcome_message, primary_color: cfg.primary_color,
          logo_url: cfg.logo_url || '', theme: cfg.theme, show_sources: cfg.show_sources !== false,
          launcher_position: cfg.launcher_position || 'bottom-right', enabled: cfg.enabled !== false,
          allowed_domains: domainsText.split('\n').map((s) => s.trim()).filter(Boolean),
          suggested_questions: questionsText.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 6),
        },
      });
      applyConfig(updated);
      toast('Widget settings saved — the embed picks them up on next load');
    } catch (err) { toastError(err, 'Save failed'); }
    finally { setSaving(false); }
  };

  const resetDefaults = async () => {
    setSaving(true);
    try {
      const updated = await apiJson<any>('/api/widget-config', { method: 'PUT', body: { ...DEFAULTS, allowed_domains: [], suggested_questions: [] } });
      applyConfig(updated);
      toast('Widget settings reset to defaults');
    } catch (err) { toastError(err, 'Reset failed'); }
    finally { setSaving(false); }
  };

  const rotate = async () => {
    setRotating(true);
    try {
      const updated = await apiJson<any>('/api/widget-config', { method: 'POST', body: {} });
      applyConfig(updated);
      setConfirmRotate(false);
      toast('Public key rotated — update the snippet on your site');
    } catch (err) { toastError(err, 'Key rotation failed'); }
    finally { setRotating(false); }
  };

  const copy = async () => {
    try { await navigator.clipboard.writeText(snippet); }
    catch {
      const ta = document.createElement('textarea');
      ta.value = snippet; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
      if (!ok) { toast('Copy failed — select the snippet text manually.', 'error'); return; }
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (error && !cfg) return <ErrorState message={`Widget settings unavailable: ${error}`} onRetry={() => window.location.reload()} />;
  if (!cfg) return <div className='p-4 sm:p-6 lg:p-8 max-w-[1100px] mx-auto space-y-4' aria-busy='true'><Skeleton className='h-96' /></div>;

  const primary = HEX_RE.test(cfg.primary_color || '') ? cfg.primary_color : '#7c3aed';
  const dark = cfg.theme === 'dark' || (cfg.theme === 'auto' && prefersDark);
  const leftSide = cfg.launcher_position === 'bottom-left';
  const questions = questionsText.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 6);

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1200px] mx-auto space-y-6'>
      <div>
        <h1 className='font-display text-2xl sm:text-3xl font-bold'>Widget customization</h1>
        <p className='text-slate-500 mt-1'>Embed this chatbot on your own website. The public key is a scoped widget identifier — it grants no admin access. Changes apply to the live embed (public/widget.js) on next page load.</p>
      </div>

      <form onSubmit={save} className='grid lg:grid-cols-[1fr_360px] gap-5 items-start'>
        <div className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-6 space-y-4'>
          <Field label='Bot name'>
            <Input value={cfg.bot_name || ''} onChange={(e) => setCfg({ ...cfg, bot_name: e.target.value })} maxLength={120} />
          </Field>
          <Field label='Welcome message'>
            <Textarea rows={2} value={cfg.welcome_message || ''} onChange={(e) => setCfg({ ...cfg, welcome_message: e.target.value })} maxLength={2000} />
          </Field>
          <div className='grid sm:grid-cols-2 gap-3'>
            <Field label='Primary color' error={cfg.primary_color && !HEX_RE.test(cfg.primary_color) ? 'Use a hex value like #7c3aed' : undefined}>
              <div className='flex gap-2 mt-1'>
                <input type='color' value={primary} onChange={(e) => setCfg({ ...cfg, primary_color: e.target.value })} className='w-12 h-10 ring-1 ring-slate-200 rounded-lg shrink-0' aria-label='Primary color picker' />
                <Input value={cfg.primary_color || ''} onChange={(e) => setCfg({ ...cfg, primary_color: e.target.value })} className='!mt-0' aria-label='Primary color hex value' />
              </div>
            </Field>
            <Field label='Theme'>
              <Select value={cfg.theme || 'auto'} onChange={(e) => setCfg({ ...cfg, theme: e.target.value })}>
                <option value='auto'>Auto (follow visitor OS)</option><option value='light'>Light</option><option value='dark'>Dark</option>
              </Select>
            </Field>
          </div>
          <Field label='Logo URL (optional, https)' hint='Shown as the avatar in the widget header on visitor sites.' error={cfg.logo_url && !/^https:\/\//i.test(cfg.logo_url) ? 'Must start with https://' : undefined}>
            <Input value={cfg.logo_url || ''} onChange={(e) => setCfg({ ...cfg, logo_url: e.target.value })} placeholder='https://…/logo.png' maxLength={2000} />
          </Field>
          <div className='grid sm:grid-cols-2 gap-3'>
            <Field label='Launcher position'>
              <Select value={cfg.launcher_position || 'bottom-right'} onChange={(e) => setCfg({ ...cfg, launcher_position: e.target.value })}>
                <option value='bottom-right'>Bottom-right</option>
                <option value='bottom-left'>Bottom-left</option>
              </Select>
            </Field>
            <div className='flex items-center justify-between gap-3 rounded-2xl ring-1 ring-slate-200 px-4 py-3 mt-5'>
              <span className='text-sm font-bold'>Widget enabled</span>
              <Toggle checked={cfg.enabled !== false} onChange={(v) => setCfg({ ...cfg, enabled: v })} label='Widget enabled' />
            </div>
          </div>
          <p className='text-xs text-slate-400 -mt-2'>When disabled, the embed renders nothing at all — use it as a kill-switch without removing the snippet.</p>
          <Field label='Suggested questions (one per line, max 6)'>
            <Textarea rows={3} value={questionsText} onChange={(e) => setQuestionsText(e.target.value)} placeholder={'What are your opening hours?\nHow do returns work?'} />
          </Field>
          <Field label='Allowed domains (one per line)' hint='Leave empty to allow any site (rate-limited). Restricting domains is strongly recommended.'>
            <Textarea rows={3} value={domainsText} onChange={(e) => setDomainsText(e.target.value)} placeholder={'yourshop.com\nhelp.yourbusiness.com'} />
          </Field>
          <div className='flex items-center justify-between gap-3 rounded-2xl ring-1 ring-slate-200 px-4 py-3'>
            <span className='text-sm font-bold'>Show source titles in answers</span>
            <Toggle checked={cfg.show_sources !== false} onChange={(v) => setCfg({ ...cfg, show_sources: v })} label='Show source titles in answers' />
          </div>
          {validationErrors.length > 0 && (
            <div role='alert' className='bg-rose-50 ring-1 ring-rose-200 text-rose-800 rounded-2xl px-4 py-3 text-sm space-y-1'>
              {validationErrors.map((e) => <p key={e}>{e}</p>)}
            </div>
          )}
          <div className='flex flex-wrap gap-2 pt-1'>
            <Button type='submit' variant='dark' loading={saving} disabled={validationErrors.length > 0}>Save widget settings</Button>
            <Button type='button' variant='secondary' onClick={() => void resetDefaults()} disabled={saving}>Reset to defaults</Button>
            <Button type='button' variant='secondary' onClick={() => setConfirmRotate(true)} disabled={saving}><RefreshCw size={15} /> Rotate key</Button>
          </div>
        </div>

        <div className='space-y-4 lg:sticky lg:top-24'>
          <div className='bg-slate-950 text-white rounded-3xl p-5'>
            <span className='text-xs font-bold bg-white/10 px-2 py-1 rounded-full inline-flex gap-1 items-center'><Code2 size={13} /> INSTALL SNIPPET</span>
            <pre className='mt-3 text-[11px] leading-relaxed whitespace-pre-wrap break-all text-emerald-200 bg-white/5 rounded-xl p-3'>{snippet}</pre>
            <Button type='button' variant='secondary' className='mt-3 w-full' onClick={() => void copy()}>{copied ? <><Check size={15} /> Copied</> : <><Copy size={15} /> Copy snippet</>}</Button>
            <p className='text-xs text-white/50 mt-3'>Paste this before <code>&lt;/body&gt;</code> on your site. The widget loads config from <code>/api/widget</code> and chats via <code>/api/widget-chat</code> using only this public key.</p>
            <p className='text-xs text-white/50 mt-2 break-all'>Public key: <span className='text-white/80'>{cfg.public_key}</span></p>
            <ol className='text-xs text-white/60 mt-3 space-y-1 list-decimal list-inside'>
              <li>Save your settings above.</li>
              <li>Paste the snippet on your site (before <code>&lt;/body&gt;</code>).</li>
              <li>Open your site and click the chat bubble — test a question from your knowledge base.</li>
            </ol>
          </div>

          <div className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5'>
            <div className='flex items-center justify-between'>
              <h3 className='font-display font-bold'>Live preview</h3>
              <div className='flex gap-1' role='group' aria-label='Preview size'>
                <button type='button' onClick={() => setFrame('desktop')} aria-pressed={frame === 'desktop'} className={`p-2 rounded-lg ${frame === 'desktop' ? 'bg-violet-600 text-white' : 'ring-1 ring-slate-200 text-slate-500'}`} aria-label='Desktop preview'><Monitor size={15} /></button>
                <button type='button' onClick={() => setFrame('mobile')} aria-pressed={frame === 'mobile'} className={`p-2 rounded-lg ${frame === 'mobile' ? 'bg-violet-600 text-white' : 'ring-1 ring-slate-200 text-slate-500'}`} aria-label='Mobile preview'><Smartphone size={15} /></button>
              </div>
            </div>
            <p className='text-xs text-slate-400 mt-1'>Mirrors public/widget.js behavior (position, color, theme, questions, enabled). The preview does not send messages — use the Playground for live answers.</p>
            <div className={`mt-3 relative rounded-2xl ring-1 ring-slate-200 bg-slate-100 overflow-hidden ${frame === 'mobile' ? 'h-[420px] max-w-[320px] mx-auto' : 'h-[460px]'}`}>
              {cfg.enabled === false ? (
                <div className='absolute inset-0 grid place-items-center p-6 text-center'>
                  <p className='text-sm font-semibold text-slate-500'>Widget is disabled — the embed renders nothing on visitor sites.</p>
                </div>
              ) : (
                <>
                  <div className='absolute inset-x-3 top-3 space-y-2 opacity-40' aria-hidden='true'>
                    <div className='h-3 w-2/3 bg-slate-300 rounded' /><div className='h-3 w-1/2 bg-slate-300 rounded' /><div className='h-3 w-3/4 bg-slate-300 rounded' />
                  </div>
                  <div className={`absolute ${leftSide ? 'left-3 items-start' : 'right-3 items-end'} bottom-3 flex flex-col gap-2 w-[min(320px,calc(100%-24px))]`}>
                    <div className={`w-full rounded-[20px] overflow-hidden shadow-2xl ring-1 ${dark ? 'ring-white/10' : 'ring-slate-200'} ${dark ? 'bg-[#111827] text-slate-50' : 'bg-white text-slate-900'}`}>
                      <div className='px-4 py-3 flex items-center gap-2.5' style={{ background: primary }}>
                        {cfg.logo_url ? <img src={cfg.logo_url} alt='' className='w-8 h-8 rounded-full object-cover bg-white' onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} /> : null}
                        <div className='min-w-0'>
                          <div className='font-bold text-sm text-white truncate'>{cfg.bot_name || 'Support'}</div>
                          <div className='text-[11px] text-white/85'>Typically replies instantly</div>
                        </div>
                      </div>
                      <div className='p-3 space-y-2 max-h-[220px] overflow-hidden'>
                        <div className={`text-sm rounded-2xl rounded-bl-md px-3 py-2.5 ${dark ? 'bg-[#1f2937]' : 'bg-slate-50 ring-1 ring-slate-200'}`}>{cfg.welcome_message || 'Hi! How can I help you today?'}</div>
                        {questions.length > 0 && (
                          <div className='flex flex-wrap gap-1.5'>
                            {questions.map((q) => <span key={q} className='text-[11px] font-semibold rounded-full px-2.5 py-1.5 ring-1' style={{ color: primary, borderColor: primary }}>{q}</span>)}
                          </div>
                        )}
                      </div>
                      <div className={`px-3 py-2.5 border-t flex gap-2 ${dark ? 'border-white/10' : 'border-slate-200'}`}>
                        <span className={`flex-1 text-xs px-3 py-2 rounded-xl ring-1 ${dark ? 'ring-white/15 text-white/40' : 'ring-slate-200 text-slate-400'}`}>Type your message…</span>
                        <span className='text-xs font-bold text-white px-3 py-2 rounded-xl' style={{ background: primary }}>Send</span>
                      </div>
                    </div>
                    <div className={`w-12 h-12 rounded-full grid place-items-center text-white text-lg shadow-xl ${leftSide ? 'self-start' : 'self-end'}`} style={{ background: primary }} aria-hidden='true'>💬</div>
                  </div>
                </>
              )}
            </div>
            <p className='text-[11px] text-slate-400 mt-2'>Theme “auto” follows the visitor’s OS (this preview uses your browser preference: {prefersDark ? 'dark' : 'light'}).</p>
          </div>
        </div>
      </form>

      <ConfirmDialog
        open={confirmRotate}
        onClose={() => setConfirmRotate(false)}
        onConfirm={rotate}
        title='Rotate the public key?'
        body='Existing embeds keep using the old key and will stop working until you paste the new snippet on your site. The old key stops being accepted immediately.'
        confirmLabel='Rotate key'
        danger
        busy={rotating}
      />
    </div>
  );
}
