import { useEffect, useState } from 'react';
import { KeyRound, Webhook, Plus, Trash2, Send } from 'lucide-react';
import { apiFetch, apiJson } from '../lib/api';

export default function Integrations() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [keyName, setKeyName] = useState('');
  const [hookUrl, setHookUrl] = useState('');

  const load = () => apiFetch('/api/integrations').then(async (r) => {
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d?.error?.message || 'Failed to load integrations');
    setData(d);
  }).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const act = async (fn: () => Promise<any>, ok: string) => {
    setError(''); setNotice('');
    try { const r = await fn(); setNotice(typeof r === 'string' ? r : ok); load(); }
    catch (e: any) { setError(e?.message || 'Action failed'); }
  };

  if (error && !data) return <div className='p-8'><div role='alert' className='bg-rose-50 ring-1 ring-rose-200 text-rose-700 rounded-2xl p-4 text-sm'>Integrations unavailable: {error}</div></div>;
  if (!data) return <div className='p-8'><div className='h-64 bg-white rounded-3xl animate-pulse' /></div>;

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1200px] mx-auto space-y-6'>
      <div><h1 className='font-display text-3xl font-bold'>Integrations</h1><p className='text-slate-500 mt-1'>Only adapters with real credentials and verification are marked ready. Everything else says exactly what is missing.</p></div>
      {notice && <div role='status' className='bg-amber-50 ring-1 ring-amber-200 text-amber-900 rounded-2xl px-4 py-3 text-sm break-words'>{notice}</div>}
      {error && <div role='alert' className='bg-rose-50 ring-1 ring-rose-200 text-rose-700 rounded-2xl px-4 py-3 text-sm'>{error}</div>}

      <div className='grid md:grid-cols-2 lg:grid-cols-3 gap-4'>
        {(data.catalog || []).map((c: any) => (
          <div key={c.type} className='bg-white rounded-3xl ring-1 ring-slate-100 p-5'>
            <div className='flex justify-between items-center'><span className='font-display font-bold'>{c.name}</span><span className={`text-[11px] font-bold px-2 py-1 rounded-full ${c.status === 'ready' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>{c.status === 'ready' ? '● Ready' : 'Not configured'}</span></div>
            <p className='text-sm text-slate-500 mt-2'>{c.note}</p>
          </div>
        ))}
      </div>

      <div className='grid lg:grid-cols-2 gap-5 items-start'>
        <div className='bg-white rounded-3xl ring-1 ring-slate-100 p-5'>
          <h3 className='font-display font-bold flex gap-2 items-center'><KeyRound size={18} /> REST API keys</h3>
          <p className='text-xs text-slate-400 mt-1'>Keys are shown once and stored only as SHA-256 hashes. Use them as <code>Authorization: Bearer rw_live_…</code> against your deployment (see docs/API_REFERENCE.md).</p>
          <form className='flex gap-2 mt-4' onSubmit={(e) => { e.preventDefault(); act(async () => { const r = await apiJson('/api/integrations', { method: 'POST', body: { action: 'create_api_key', name: keyName } }); setKeyName(''); return `API key created — copy it now: ${r.api_key}`; }, ''); }}>
            <input required value={keyName} onChange={(e) => setKeyName(e.target.value)} placeholder='Key name (e.g. production backend)' className='flex-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5 text-sm' aria-label='API key name' />
            <button className='bg-violet-600 text-white px-3 py-2.5 rounded-xl text-sm font-bold flex gap-1 items-center'><Plus size={15} /> Create</button>
          </form>
          <div className='divide-y mt-3'>
            {(data.api_keys || []).map((k: any) => (
              <div key={k.id} className='py-2.5 flex items-center gap-3 text-sm'><span className='font-mono text-xs'>{k.prefix}…</span><span className='flex-1 truncate'>{k.name}</span><span className='text-xs text-slate-400'>{k.revoked_at ? 'revoked' : 'active'}</span>{!k.revoked_at && <button aria-label='Revoke key' onClick={() => act(() => apiJson('/api/integrations', { method: 'POST', body: { action: 'revoke_api_key', id: k.id } }), 'Key revoked')} className='text-rose-600 ring-1 ring-rose-200 rounded-lg px-2 py-1'><Trash2 size={14} /></button>}</div>
            ))}
            {(data.api_keys || []).length === 0 && <p className='py-3 text-slate-400 text-sm'>No API keys yet.</p>}
          </div>
        </div>

        <div className='bg-white rounded-3xl ring-1 ring-slate-100 p-5'>
          <h3 className='font-display font-bold flex gap-2 items-center'><Webhook size={18} /> Outbound webhooks</h3>
          <p className='text-xs text-slate-400 mt-1'>Signed POST deliveries (HMAC-SHA256 in <code>X-ResolveAI-Signature</code>). Only public https URLs are accepted.</p>
          <form className='flex gap-2 mt-4' onSubmit={(e) => { e.preventDefault(); act(async () => { const r = await apiJson('/api/integrations', { method: 'POST', body: { action: 'create_webhook', url: hookUrl } }); setHookUrl(''); return `Webhook created. Signing secret (store now, shown once): ${r.signing_secret}`; }, ''); }}>
            <input required type='url' value={hookUrl} onChange={(e) => setHookUrl(e.target.value)} placeholder='https://your-server.example/hooks/resolveai' className='flex-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5 text-sm' aria-label='Webhook URL' />
            <button className='bg-violet-600 text-white px-3 py-2.5 rounded-xl text-sm font-bold flex gap-1 items-center'><Plus size={15} /> Add</button>
          </form>
          <div className='divide-y mt-3'>
            {(data.webhook_endpoints || []).map((h: any) => (
              <div key={h.id} className='py-2.5 flex items-center gap-2 text-sm'><span className='flex-1 truncate text-xs font-mono'>{h.url}</span>
                <button aria-label='Send test ping' onClick={() => act(async () => { const r = await apiJson('/api/integrations', { method: 'POST', body: { action: 'test_webhook', id: h.id } }); return r.delivered ? `Ping delivered (HTTP ${r.http_status})` : `Ping reached endpoint with HTTP ${r.http_status}`; }, '')} className='ring-1 ring-slate-200 rounded-lg px-2 py-1 flex gap-1 items-center text-xs font-bold'><Send size={12} /> Ping</button>
                <button aria-label='Delete webhook' onClick={() => act(() => apiJson('/api/integrations', { method: 'POST', body: { action: 'delete_webhook', id: h.id } }), 'Webhook deleted')} className='text-rose-600 ring-1 ring-rose-200 rounded-lg px-2 py-1'><Trash2 size={14} /></button>
              </div>
            ))}
            {(data.webhook_endpoints || []).length === 0 && <p className='py-3 text-slate-400 text-sm'>No webhook endpoints yet.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
