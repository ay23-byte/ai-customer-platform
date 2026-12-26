import { useEffect, useState } from 'react';
import { CheckCircle2, Code2, Globe, KeyRound, Plus, Send, ShieldAlert, Trash2, Webhook } from 'lucide-react';
import { apiJson } from '../lib/api';
import { Badge, Button, ConfirmDialog, ErrorState, Input, Skeleton } from './ui';
import { toast } from '../lib/toast';

/** TASK 03.15 grouping. The API is authoritative for each item's status;
 * the UI only buckets it — a config form alone never proves an integration. */
const GROUPS: { key: string; title: string; blurb: string; match: (s: string) => boolean }[] = [
  { key: 'verified', title: 'Available & verified', blurb: 'Implemented, exercised by automated tests, and usable today.', match: (s) => ['verified', 'ready'].includes(s) },
  { key: 'unverified', title: 'Configured but unverified', blurb: 'Credentials/configuration exist, but no successful verification has been recorded yet.', match: (s) => ['configured', 'configured_unverified', 'unverified'].includes(s) },
  { key: 'not_configured', title: 'Not configured', blurb: 'The capability exists in principle but this workspace/deployment has not configured it.', match: (s) => s === 'not_configured' },
  { key: 'not_implemented', title: 'Not implemented', blurb: 'No adapter ships in this release. Connectors are planned for Phase 05 — nothing here pretends otherwise.', match: (s) => s === 'not_implemented' },
];

export default function Integrations() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [secret, setSecret] = useState<{ label: string; value: string } | null>(null);
  const [keyName, setKeyName] = useState('');
  const [hookUrl, setHookUrl] = useState('');
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState<{ title: string; body: string; label: string; run: () => Promise<void> } | null>(null);

  const load = () => {
    apiJson<any>('/api/integrations')
      .then(setData)
      .catch((e) => setError(e?.message || 'Failed to load integrations'));
  };
  useEffect(() => { load(); }, []);

  const act = async (key: string, fn: () => Promise<string>, ok = '') => {
    setBusy(key); setError(''); setNotice('');
    try { const msg = await fn(); if (msg) setNotice(msg); else if (ok) setNotice(ok); load(); }
    catch (e: any) { setError(e?.message || 'Action failed'); }
    finally { setBusy(''); }
  };

  if (error && !data) return <ErrorState message={`Integrations unavailable: ${error}`} onRetry={load} />;
  if (!data) return <div className='p-4 sm:p-6 lg:p-8 max-w-[1200px] mx-auto' aria-busy='true'><Skeleton className='h-96' /></div>;

  const catalog: any[] = data.catalog || [];
  const grouped = GROUPS.map((g) => ({ ...g, items: catalog.filter((c) => g.match(String(c.status || ''))) }));

  const copySecret = async () => {
    if (!secret) return;
    try { await navigator.clipboard.writeText(secret.value); toast('Copied to clipboard'); }
    catch { toast('Copy failed — select the text above manually.', 'error'); }
  };

  const catalogCard = (c: any) => (
    <div key={c.type} className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5'>
      <div className='flex justify-between items-center gap-2'>
        <span className='font-display font-bold'>{c.name}</span>
        <Badge tone={c.status === 'verified' || c.status === 'ready' ? 'emerald' : c.status === 'not_implemented' ? 'slate' : 'amber'}>
          {c.status === 'verified' || c.status === 'ready' ? '● Verified' : c.status === 'not_implemented' ? 'Not implemented' : c.status === 'not_configured' ? 'Not configured' : 'Unverified'}
        </Badge>
      </div>
      <p className='text-sm text-slate-500 mt-2'>{c.note}</p>
    </div>
  );

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1200px] mx-auto space-y-6'>
      <div>
        <h1 className='font-display text-2xl sm:text-3xl font-bold'>Integrations</h1>
        <p className='text-slate-500 mt-1'>Accurate states only: verified adapters are marked as such; everything else says exactly what is missing. Full connectors (Shopify, Slack, WhatsApp…) are a Phase 05 deliverable.</p>
      </div>

      {secret && (
        <div role='alert' className='bg-amber-50 ring-1 ring-amber-300 text-amber-900 rounded-2xl px-4 py-3.5 text-sm space-y-2'>
          <p className='font-bold flex items-center gap-2'><ShieldAlert size={15} /> {secret.label} — shown once, copy it now:</p>
          <p className='flex flex-wrap items-center gap-2'>
            <code className='bg-white/70 ring-1 ring-amber-200 rounded-lg px-2.5 py-1.5 text-xs break-all select-all flex-1 min-w-[200px]'>{secret.value}</code>
            <Button variant='secondary' size='sm' onClick={() => void copySecret()}><Code2 size={13} /> Copy</Button>
            <button onClick={() => setSecret(null)} className='text-xs font-bold hover:underline'>I saved it — dismiss</button>
          </p>
          <p className='text-xs'>After dismissal this value cannot be retrieved again (only its hash/prefix is stored).</p>
        </div>
      )}
      {notice && <div role='status' className='bg-emerald-50 ring-1 ring-emerald-200 text-emerald-900 rounded-2xl px-4 py-3 text-sm break-words flex gap-2'><CheckCircle2 size={16} className='shrink-0 mt-0.5' />{notice}</div>}
      {error && <div role='alert' className='bg-rose-50 ring-1 ring-rose-200 text-rose-700 rounded-2xl px-4 py-3 text-sm'>{error}</div>}

      {grouped.filter((g) => g.items.length).map((g) => (
        <section key={g.key} aria-labelledby={`int-${g.key}`}>
          <h2 id={`int-${g.key}`} className='font-display font-bold text-lg'>{g.title}</h2>
          <p className='text-xs text-slate-400 mt-0.5'>{g.blurb}</p>
          <div className='grid md:grid-cols-2 lg:grid-cols-3 gap-4 mt-3'>
            {g.items.map(catalogCard)}
          </div>
        </section>
      ))}

      <div className='grid lg:grid-cols-2 gap-5 items-start'>
        <section className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5' aria-labelledby='int-keys'>
          <h3 id='int-keys' className='font-display font-bold flex gap-2 items-center'><KeyRound size={18} /> REST API keys</h3>
          <p className='text-xs text-slate-400 mt-1'>Keys are shown once and stored only as SHA-256 hashes. Use them as <code>Authorization: Bearer rw_live_…</code> against your deployment (see docs/API_REFERENCE.md).</p>
          <form className='flex gap-2 mt-4' onSubmit={(e) => { e.preventDefault(); void act('key', async () => { const r = await apiJson<any>('/api/integrations', { method: 'POST', body: { action: 'create_api_key', name: keyName } }); setKeyName(''); setSecret({ label: 'API key created', value: r.api_key }); return ''; }); }}>
            <Input required value={keyName} onChange={(e) => setKeyName(e.target.value)} placeholder='Key name (e.g. production backend)' aria-label='API key name' className='!mt-0 flex-1' />
            <Button type='submit' loading={busy === 'key'}><Plus size={15} /> Create</Button>
          </form>
          <div className='divide-y mt-3'>
            {(data.api_keys || []).map((k: any) => (
              <div key={k.id} className='py-2.5 flex items-center gap-3 text-sm'>
                <span className='font-mono text-xs'>{k.prefix}…</span>
                <span className='flex-1 truncate'>{k.name}</span>
                <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${k.revoked_at ? 'bg-rose-50 text-rose-600' : 'bg-emerald-50 text-emerald-700'}`}>{k.revoked_at ? 'revoked' : 'active'}</span>
                {!k.revoked_at && (
                  <Button variant='dangerOutline' size='sm' aria-label={`Revoke key ${k.name}`} className='px-2'
                    onClick={() => setConfirm({ title: 'Revoke this API key?', body: `“${k.name}” (${k.prefix}…) will stop working immediately.`, label: 'Revoke key', run: async () => { await act('revoke', async () => { await apiJson('/api/integrations', { method: 'POST', body: { action: 'revoke_api_key', id: k.id } }); return 'Key revoked'; }); } })}><Trash2 size={14} /></Button>
                )}
              </div>
            ))}
            {(data.api_keys || []).length === 0 && <p className='py-3 text-slate-400 text-sm'>No API keys yet.</p>}
          </div>
        </section>

        <section className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5' aria-labelledby='int-hooks'>
          <h3 id='int-hooks' className='font-display font-bold flex gap-2 items-center'><Webhook size={18} /> Outbound webhooks</h3>
          <p className='text-xs text-slate-400 mt-1'>Signed POST deliveries (HMAC-SHA256 in <code>X-ResolveAI-Signature</code>). Only public https URLs are accepted. A ping reports the real HTTP status from your endpoint — it is not faked.</p>
          <form className='flex gap-2 mt-4' onSubmit={(e) => { e.preventDefault(); void act('hook', async () => { const r = await apiJson<any>('/api/integrations', { method: 'POST', body: { action: 'create_webhook', url: hookUrl } }); setHookUrl(''); setSecret({ label: 'Webhook created — signing secret', value: r.signing_secret }); return ''; }); }}>
            <Input required type='url' value={hookUrl} onChange={(e) => setHookUrl(e.target.value)} placeholder='https://your-server.example/hooks/resolveai' aria-label='Webhook URL' className='!mt-0 flex-1' />
            <Button type='submit' loading={busy === 'hook'}><Plus size={15} /> Add</Button>
          </form>
          <div className='divide-y mt-3'>
            {(data.webhook_endpoints || []).map((h: any) => (
              <div key={h.id} className='py-2.5 flex items-center gap-2 text-sm flex-wrap'>
                <span className='flex-1 truncate text-xs font-mono min-w-[160px]' title={h.url}>{h.url}</span>
                <Button variant='secondary' size='sm' loading={busy === `ping-${h.id}`}
                  onClick={() => void act(`ping-${h.id}`, async () => { const r = await apiJson<any>('/api/integrations', { method: 'POST', body: { action: 'test_webhook', id: h.id } }); return r.delivered ? `Ping delivered (HTTP ${r.http_status})` : `Ping reached endpoint with HTTP ${r.http_status} (not a 2xx success)`; })}>
                  <Send size={12} /> Ping</Button>
                <Button variant='dangerOutline' size='sm' className='px-2' aria-label='Delete webhook'
                  onClick={() => setConfirm({ title: 'Delete this webhook?', body: 'Event deliveries to this URL will stop immediately.', label: 'Delete webhook', run: async () => { await act('del', async () => { await apiJson('/api/integrations', { method: 'POST', body: { action: 'delete_webhook', id: h.id } }); return 'Webhook deleted'; }); } })}><Trash2 size={14} /></Button>
              </div>
            ))}
            {(data.webhook_endpoints || []).length === 0 && <p className='py-3 text-slate-400 text-sm'>No webhook endpoints yet.</p>}
          </div>
        </section>
      </div>

      <p className='text-xs text-slate-400 flex items-center gap-1.5'><Globe size={12} /> Website widget and REST API access work today with the controls above; email requires operator SMTP configuration and is reported honestly in the catalog.</p>

      <ConfirmDialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        onConfirm={async () => { const c = confirm; setConfirm(null); if (c) await c.run(); }}
        title={confirm?.title || ''}
        body={confirm?.body || ''}
        confirmLabel={confirm?.label || 'Confirm'}
        danger
      />
    </div>
  );
}
