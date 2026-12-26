import { useEffect, useState } from 'react';
import { CheckCircle2, Code2, Globe, KeyRound, Mail, Plus, RefreshCw, RotateCw, Send, ShieldAlert, Trash2, Webhook } from 'lucide-react';
import { apiJson } from '../lib/api';
import { Badge, Button, ConfirmDialog, ErrorState, Field, Input, Modal, Skeleton, Toggle, type BadgeTone } from './ui';
import { toast } from '../lib/toast';

/**
 * Phase 05 integrations dashboard. Every status comes from the server's
 * computed catalog (per-workspace connection records) — the UI buckets and
 * acts, it never upgrades a status on its own. Credentials are write-only:
 * they are encrypted server-side and never read back into the page.
 */

const STATUS_META: Record<string, { tone: BadgeTone; label: string; group: string }> = {
  connected_verified: { tone: 'emerald', label: '● Connected (verified)', group: 'live' },
  synchronizing: { tone: 'sky', label: '● Synchronizing', group: 'live' },
  configured_unverified: { tone: 'amber', label: '● Configured — unverified', group: 'attention' },
  degraded: { tone: 'rose', label: '● Degraded', group: 'attention' },
  failed: { tone: 'rose', label: '● Failed', group: 'attention' },
  disconnected: { tone: 'slate', label: '● Disconnected', group: 'attention' },
  not_configured: { tone: 'slate', label: '● Not configured', group: 'setup' },
  not_implemented: { tone: 'slate', label: '● Not implemented', group: 'unimplemented' },
};

const GROUPS = [
  { key: 'live', title: 'Live & verified', blurb: 'A successful connection test is on record for this workspace.' },
  { key: 'attention', title: 'Needs attention', blurb: 'Configured but unverified, degraded, failed, or disconnected — details on each card.' },
  { key: 'setup', title: 'Not set up yet', blurb: 'Implemented connectors waiting for this workspace\u2019s configuration.' },
  { key: 'unimplemented', title: 'Not implemented', blurb: 'No adapter ships for these yet. Nothing here pretends otherwise.' },
];

const CONNECTOR_TYPES = ['website', 'generic', 'email', 'slack', 'shopify', 'woocommerce', 'wordpress', 'whatsapp'];

type ConnForm = { type: string; name: string; config: Record<string, string>; credentials: Record<string, string>; hasCreds: boolean };

export default function Integrations() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [secret, setSecret] = useState<{ label: string; value: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState<{ title: string; body: string; label: string; run: () => Promise<void> } | null>(null);
  const [connForm, setConnForm] = useState<ConnForm | null>(null);
  // API key form
  const [keyName, setKeyName] = useState('');
  const [keyScopes, setKeyScopes] = useState<string[] | null>(null); // null = all selected (server default)
  const [keyExpiry, setKeyExpiry] = useState('');
  // Webhook form + deliveries
  const [hookUrl, setHookUrl] = useState('');
  const [hookEvents, setHookEvents] = useState<string[]>(['conversation.escalated', 'ticket.created']);
  const [deliveries, setDeliveries] = useState<Record<string, any[] | null>>({});
  // Email form
  const [testEmail, setTestEmail] = useState('');

  const [nowMs, setNowMs] = useState(0);
  const load = () => {
    apiJson<any>('/api/integrations')
      .then((d) => { setData(d); setNowMs(Date.now()); })
      .catch((e) => setError(e?.message || 'Failed to load integrations'));
  };
  useEffect(() => { load(); }, []);

  const act = async (key: string, fn: () => Promise<string>, reload = true) => {
    setBusy(key); setError(''); setNotice('');
    try { const msg = await fn(); if (msg) setNotice(msg); if (reload) load(); }
    catch (e: any) { setError(e?.message || 'Action failed'); }
    finally { setBusy(''); }
  };

  if (error && !data) return <ErrorState message={`Integrations unavailable: ${error}`} onRetry={load} />;
  if (!data) return <div className='p-4 sm:p-6 lg:p-8 max-w-[1240px] mx-auto' aria-busy='true'><Skeleton className='h-96' /></div>;

  const catalog: any[] = data.catalog || [];
  const connections: any[] = data.connections || [];
  const availableScopes: string[] = data.available_scopes || [];
  const availableEvents: string[] = data.available_events || [];
  const grouped = GROUPS.map((g) => ({ ...g, items: catalog.filter((c) => (STATUS_META[String(c.status)]?.group || 'setup') === g.key) }));

  const copySecret = async () => {
    if (!secret) return;
    try { await navigator.clipboard.writeText(secret.value); toast('Copied to clipboard'); }
    catch { toast('Copy failed — select the text above manually.', 'error'); }
  };

  const openConfigure = (c: any) => {
    const existing = connections.find((x) => x.connector === c.type);
    const config: Record<string, string> = {};
    for (const f of c.config_fields || []) config[f] = existing?.config?.[f] != null ? String(existing.config[f]) : '';
    const credentials: Record<string, string> = {};
    for (const f of c.credential_fields || []) credentials[f] = '';
    setConnForm({ type: c.type, name: c.name, config, credentials, hasCreds: Boolean(existing?.credentials_configured) });
  };

  const saveConfigure = () => {
    if (!connForm) return;
    void act('conn-save', async () => {
      const credentials: Record<string, string> = {};
      for (const [k, v] of Object.entries(connForm.credentials)) if (v.trim()) credentials[k] = v.trim();
      await apiJson('/api/integrations', {
        method: 'POST',
        body: { action: 'upsert_connection', connector: connForm.type, config: connForm.config, credentials },
      });
      setConnForm(null);
      return `${connForm.name} saved as configured (unverified). Run “Test connection” to verify it.`;
    });
  };

  const loadDeliveries = async (endpointId: string) => {
    setDeliveries((d) => ({ ...d, [endpointId]: null }));
    try {
      const r = await apiJson<any>('/api/integrations', { method: 'POST', body: { action: 'list_deliveries', endpoint_id: endpointId, limit: 15 } });
      setDeliveries((d) => ({ ...d, [endpointId]: r.deliveries || [] }));
    } catch (e: any) {
      setError(e?.message || 'Failed to load deliveries');
      setDeliveries((d) => ({ ...d, [endpointId]: [] }));
    }
  };

  const catalogCard = (c: any) => {
    const meta = STATUS_META[String(c.status)] || STATUS_META.not_configured;
    const isConnector = CONNECTOR_TYPES.includes(c.type);
    const canSync = (c.capabilities || []).some((x: string) => x.includes('sync'));
    return (
      <div key={c.type} className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5 flex flex-col'>
        <div className='flex justify-between items-center gap-2'>
          <span className='font-display font-bold'>{c.name}</span>
          <Badge tone={meta.tone}>{meta.label}</Badge>
        </div>
        <p className='text-sm text-slate-500 mt-2 flex-1'>{c.description || c.note}</p>
        {(c.capabilities || []).length > 0 && (
          <div className='flex flex-wrap gap-1 mt-3'>
            {(c.capabilities as string[]).map((cap) => (
              <span key={cap} className='text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-50 ring-1 ring-slate-200 text-slate-500'>{cap}</span>
            ))}
          </div>
        )}
        {c.last_error && <p className='text-xs text-rose-600 mt-2 break-words'>Last error: {c.last_error}</p>}
        {c.last_test_at && (
          <p className='text-[11px] text-slate-400 mt-1'>
            Last test {new Date(c.last_test_at).toLocaleString()} — {c.last_test_ok ? 'passed' : 'did not pass'}
          </p>
        )}
        {isConnector && c.status !== 'not_implemented' && (
          <div className='flex flex-wrap gap-1.5 mt-3'>
            <Button variant='secondary' size='sm' onClick={() => openConfigure(c)}>Configure</Button>
            {c.configured && (
              <>
                <Button variant='secondary' size='sm' loading={busy === `test-${c.type}`}
                  onClick={() => void act(`test-${c.type}`, async () => {
                    const r = await apiJson<any>('/api/integrations', { method: 'POST', body: { action: 'test_connection', connector: c.type } });
                    return r.ok ? `${c.name}: ${r.detail || 'connection verified'}` : `${c.name} test failed: ${r.detail || 'see card for details'}`;
                  })}>Test connection</Button>
                {canSync && (
                  <Button variant='secondary' size='sm' loading={busy === `sync-${c.type}`}
                    onClick={() => void act(`sync-${c.type}`, async () => {
                      const r = await apiJson<any>('/api/integrations', { method: 'POST', body: { action: 'sync_now', connector: c.type } });
                      if (!r.ok) return `${c.name} sync did not complete (${r.reason || 'failed'}).`;
                      const n = r.counts || {};
                      return `${c.name} sync complete: ${n.created || 0} created, ${n.updated || 0} updated, ${n.skipped || 0} unchanged${n.failed ? `, ${n.failed} failed` : ''}.`;
                    })}><RefreshCw size={12} /> Sync now</Button>
                )}
                <Button variant='dangerOutline' size='sm'
                  onClick={() => setConfirm({
                    title: `Disconnect ${c.name}?`, body: 'Stored credentials are deleted and inbound events stop being accepted. Configuration is kept.', label: 'Disconnect',
                    run: async () => { await act('disc', async () => { await apiJson('/api/integrations', { method: 'POST', body: { action: 'disconnect_connection', connector: c.type } }); return `${c.name} disconnected.`; }); },
                  })}>Disconnect</Button>
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  const selectedScopes = keyScopes ?? availableScopes;

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1240px] mx-auto space-y-6'>
      <div>
        <h1 className='font-display text-2xl sm:text-3xl font-bold'>Integrations</h1>
        <p className='text-slate-500 mt-1'>
          Statuses are computed per workspace from real connection tests and delivery records — a stored credential alone never counts as connected.
          REST API: <a className='underline' href='/api/openapi' target='_blank' rel='noreferrer'>OpenAPI spec</a> at <code>/api/openapi</code>.
        </p>
      </div>

      {data.encryption_configured === false && (
        <div role='alert' className='bg-amber-50 ring-1 ring-amber-300 text-amber-900 rounded-2xl px-4 py-3.5 text-sm flex gap-2'>
          <ShieldAlert size={16} className='shrink-0 mt-0.5' />
          <span><strong>Server encryption key not set.</strong> Webhook signing secrets and connector credentials are stored AES-256-GCM encrypted and creation fails closed until the operator sets <code>INTEGRATION_ENCRYPTION_KEY</code> (32 random bytes, base64 or hex). Existing legacy webhook secrets keep working until rotated.</span>
        </div>
      )}

      {secret && (
        <div role='alert' className='bg-amber-50 ring-1 ring-amber-300 text-amber-900 rounded-2xl px-4 py-3.5 text-sm space-y-2'>
          <p className='font-bold flex items-center gap-2'><ShieldAlert size={15} /> {secret.label} — shown once, copy it now:</p>
          <p className='flex flex-wrap items-center gap-2'>
            <code className='bg-white/70 ring-1 ring-amber-200 rounded-lg px-2.5 py-1.5 text-xs break-all select-all flex-1 min-w-[200px]'>{secret.value}</code>
            <Button variant='secondary' size='sm' onClick={() => void copySecret()}><Code2 size={13} /> Copy</Button>
            <button onClick={() => setSecret(null)} className='text-xs font-bold hover:underline'>I saved it — dismiss</button>
          </p>
          <p className='text-xs'>After dismissal this value cannot be retrieved again (only its hash or encrypted form is stored).</p>
        </div>
      )}
      {notice && <div role='status' className='bg-emerald-50 ring-1 ring-emerald-200 text-emerald-900 rounded-2xl px-4 py-3 text-sm break-words flex gap-2'><CheckCircle2 size={16} className='shrink-0 mt-0.5' />{notice}</div>}
      {error && <div role='alert' className='bg-rose-50 ring-1 ring-rose-200 text-rose-700 rounded-2xl px-4 py-3 text-sm'>{error}</div>}

      {grouped.filter((g) => g.items.length).map((g) => (
        <section key={g.key} aria-labelledby={`int-${g.key}`}>
          <h2 id={`int-${g.key}`} className='font-display font-bold text-lg'>{g.title}</h2>
          <p className='text-xs text-slate-400 mt-0.5'>{g.blurb}</p>
          <div className='grid md:grid-cols-2 lg:grid-cols-3 gap-4 mt-3'>{g.items.map(catalogCard)}</div>
        </section>
      ))}

      <div className='grid lg:grid-cols-2 gap-5 items-start'>
        <section className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5' aria-labelledby='int-keys'>
          <h3 id='int-keys' className='font-display font-bold flex gap-2 items-center'><KeyRound size={18} /> REST API keys</h3>
          <p className='text-xs text-slate-400 mt-1'>
            Scoped, expirable keys hashed with SHA-256 at rest. No key can administer the workspace. Use <code>Authorization: Bearer rw_live_…</code> against <code>/api/v1/…</code>.
          </p>
          <form className='mt-4 space-y-3' onSubmit={(e) => {
            e.preventDefault();
            void act('key', async () => {
              const body: any = { action: 'create_api_key', name: keyName, scopes: selectedScopes };
              if (keyExpiry) body.expires_at = new Date(Date.now() + Number(keyExpiry)).toISOString();
              const r = await apiJson<any>('/api/integrations', { method: 'POST', body });
              setKeyName(''); setSecret({ label: 'API key created', value: r.api_key });
              return '';
            });
          }}>
            <div className='flex gap-2'>
              <Input required value={keyName} onChange={(e) => setKeyName(e.target.value)} placeholder='Key name (e.g. production backend)' aria-label='API key name' className='!mt-0 flex-1' />
              <Button type='submit' loading={busy === 'key'}><Plus size={15} /> Create</Button>
            </div>
            <div className='flex flex-wrap gap-1.5' role='group' aria-label='Key scopes'>
              {availableScopes.map((s) => {
                const on = selectedScopes.includes(s);
                return (
                  <button key={s} type='button' onClick={() => setKeyScopes(selectedScopes.includes(s) ? selectedScopes.filter((x) => x !== s) : [...selectedScopes, s])}
                    className={`text-[11px] font-semibold px-2 py-1 rounded-full ring-1 ${on ? 'bg-violet-50 ring-violet-300 text-violet-700' : 'bg-white ring-slate-200 text-slate-400'}`}
                    aria-pressed={on}>{s}</button>
                );
              })}
            </div>
            <label className='text-xs text-slate-500 flex items-center gap-2'>
              Expires
              <select value={keyExpiry} onChange={(e) => setKeyExpiry(e.target.value)} className='bg-white ring-1 ring-slate-200 rounded-lg px-2 py-1.5 text-sm' aria-label='Key expiry'>
                <option value=''>Never</option>
                <option value={30 * 864e5}>In 30 days</option>
                <option value={90 * 864e5}>In 90 days</option>
                <option value={365 * 864e5}>In 1 year</option>
              </select>
              <span className='text-slate-400'>Revoked or expired keys are rejected on every request.</span>
            </label>
          </form>
          <div className='divide-y mt-3'>
            {(data.api_keys || []).map((k: any) => {
              const expired = k.expires_at && nowMs > 0 && new Date(k.expires_at).getTime() <= nowMs;
              const state = k.revoked_at ? 'revoked' : expired ? 'expired' : 'active';
              return (
                <div key={k.id} className='py-2.5 flex items-center gap-3 text-sm flex-wrap'>
                  <span className='font-mono text-xs'>{k.prefix}…</span>
                  <span className='flex-1 truncate min-w-[120px]'>{k.name}<span className='block text-[11px] text-slate-400'>{(k.scopes || []).join(', ') || 'no scopes'} · last used {k.last_used_at ? new Date(k.last_used_at).toLocaleString() : 'never'}{k.expires_at ? ` · expires ${new Date(k.expires_at).toLocaleDateString()}` : ''}</span></span>
                  <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${state === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'}`}>{state}</span>
                  {!k.revoked_at && (
                    <Button variant='dangerOutline' size='sm' aria-label={`Revoke key ${k.name}`} className='px-2'
                      onClick={() => setConfirm({ title: 'Revoke this API key?', body: `“${k.name}” (${k.prefix}…) will stop working immediately.`, label: 'Revoke key', run: async () => { await act('revoke', async () => { await apiJson('/api/integrations', { method: 'POST', body: { action: 'revoke_api_key', id: k.id } }); return 'Key revoked — requests with it will now be rejected.'; }); } })}><Trash2 size={14} /></Button>
                  )}
                </div>
              );
            })}
            {(data.api_keys || []).length === 0 && <p className='py-3 text-slate-400 text-sm'>No API keys yet.</p>}
          </div>
        </section>

        <section className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5' aria-labelledby='int-hooks'>
          <h3 id='int-hooks' className='font-display font-bold flex gap-2 items-center'><Webhook size={18} /> Outbound webhooks</h3>
          <p className='text-xs text-slate-400 mt-1'>
            Automatic signed deliveries from the event outbox (<code>X-ResolveAI-Signature: t=…,v1=…</code>), with a delivery ledger, bounded retries and manual retry. Public https URLs only (SSRF-guarded).
          </p>
          <form className='mt-4 space-y-3' onSubmit={(e) => {
            e.preventDefault();
            void act('hook', async () => {
              const r = await apiJson<any>('/api/integrations', { method: 'POST', body: { action: 'create_webhook', url: hookUrl, events: hookEvents } });
              setHookUrl(''); setSecret({ label: 'Webhook created — signing secret', value: r.signing_secret });
              return '';
            });
          }}>
            <div className='flex gap-2'>
              <Input required type='url' value={hookUrl} onChange={(e) => setHookUrl(e.target.value)} placeholder='https://your-server.example/hooks/resolveai' aria-label='Webhook URL' className='!mt-0 flex-1' />
              <Button type='submit' loading={busy === 'hook'}><Plus size={15} /> Add</Button>
            </div>
            <div className='flex flex-wrap gap-1.5' role='group' aria-label='Subscribed events'>
              {availableEvents.map((ev) => {
                const on = hookEvents.includes(ev);
                return (
                  <button key={ev} type='button' onClick={() => setHookEvents(on ? hookEvents.filter((x) => x !== ev) : [...hookEvents, ev])}
                    className={`text-[11px] font-semibold px-2 py-1 rounded-full ring-1 ${on ? 'bg-violet-50 ring-violet-300 text-violet-700' : 'bg-white ring-slate-200 text-slate-400'}`}
                    aria-pressed={on}>{ev}</button>
                );
              })}
            </div>
          </form>
          <div className='divide-y mt-3'>
            {(data.webhook_endpoints || []).map((h: any) => (
              <div key={h.id} className='py-3 text-sm'>
                <div className='flex items-center gap-2 flex-wrap'>
                  <span className='flex-1 truncate text-xs font-mono min-w-[160px]' title={h.url}>{h.url}</span>
                  <Badge tone={h.secret_encrypted ? 'emerald' : 'amber'} title={h.secret_encrypted ? 'Stored encrypted at rest' : 'Legacy plaintext secret — rotate to encrypt'}>
                    {h.secret_encrypted ? 'secret encrypted' : 'legacy secret — rotate'}
                  </Badge>
                  <Toggle checked={h.active} label='active' onChange={async (v) => { await act(`tog-${h.id}`, async () => { await apiJson('/api/integrations', { method: 'POST', body: { action: 'update_webhook', id: h.id, active: v } }); return v ? 'Endpoint resumed.' : 'Endpoint paused — deliveries will queue no longer.'; }); }} />
                </div>
                <p className='text-[11px] text-slate-400 mt-1'>{(h.events || []).join(', ')}</p>
                <div className='flex flex-wrap gap-1.5 mt-2'>
                  <Button variant='secondary' size='sm' loading={busy === `ping-${h.id}`}
                    onClick={() => void act(`ping-${h.id}`, async () => { const r = await apiJson<any>('/api/integrations', { method: 'POST', body: { action: 'test_webhook', id: h.id } }); return r.delivered ? `Ping delivered (HTTP ${r.http_status})` : `Ping attempted: ${r.error || `HTTP ${r.http_status}`} — see deliveries.`; })}><Send size={12} /> Ping</Button>
                  <Button variant='secondary' size='sm' loading={busy === `rot-${h.id}`}
                    onClick={() => setConfirm({
                      title: 'Rotate signing secret?', body: 'The current secret stops verifying immediately. Update your receiver with the new secret shown once.', label: 'Rotate secret',
                      run: async () => { await act(`rot-${h.id}`, async () => { const r = await apiJson<any>('/api/integrations', { method: 'POST', body: { action: 'rotate_webhook_secret', id: h.id } }); setSecret({ label: 'New signing secret', value: r.signing_secret }); return ''; }); },
                    })}><RotateCw size={12} /> Rotate secret</Button>
                  <Button variant='secondary' size='sm' onClick={() => { if (deliveries[h.id]) setDeliveries((d) => ({ ...d, [h.id]: undefined })); else void loadDeliveries(h.id); }}>
                    {deliveries[h.id] ? 'Hide deliveries' : 'Deliveries'}
                  </Button>
                  <Button variant='dangerOutline' size='sm' className='px-2' aria-label='Delete webhook'
                    onClick={() => setConfirm({ title: 'Delete this webhook?', body: 'Event deliveries to this URL will stop immediately and its delivery history is deleted.', label: 'Delete webhook', run: async () => { await act('del', async () => { await apiJson('/api/integrations', { method: 'POST', body: { action: 'delete_webhook', id: h.id } }); return 'Webhook deleted'; }); } })}><Trash2 size={14} /></Button>
                </div>
                {Array.isArray(deliveries[h.id]) && (
                  <div className='mt-2 bg-slate-50 rounded-xl ring-1 ring-slate-200 p-3 space-y-1.5'>
                    {deliveries[h.id]!.length === 0 && <p className='text-xs text-slate-400'>No deliveries yet — events are sent automatically when they occur.</p>}
                    {deliveries[h.id]!.map((d: any) => (
                      <div key={d.id} className='flex items-center gap-2 text-xs flex-wrap'>
                        <span className='font-mono'>{d.event_type}</span>
                        <Badge tone={d.status === 'delivered' ? 'emerald' : d.status === 'dead' ? 'rose' : 'amber'}>{d.status}</Badge>
                        <span className='text-slate-400'>attempts {d.attempts}{d.response_status ? ` · HTTP ${d.response_status}` : ''}{d.error ? ` · ${d.error}` : ''}</span>
                        <span className='flex-1' />
                        {(d.status === 'failed' || d.status === 'dead') && (
                          <Button variant='secondary' size='sm' loading={busy === `retry-${d.id}`}
                            onClick={() => void act(`retry-${d.id}`, async () => { const r = await apiJson<any>('/api/integrations', { method: 'POST', body: { action: 'retry_delivery', id: d.id } }); await loadDeliveries(h.id); return r.status === 'delivered' ? 'Retry delivered.' : `Retry attempted — now ${r.delivery?.status || r.status}.`; }, false)}>Retry now</Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {deliveries[h.id] === null && <p className='text-xs text-slate-400 mt-2'>Loading deliveries…</p>}
              </div>
            ))}
            {(data.webhook_endpoints || []).length === 0 && <p className='py-3 text-slate-400 text-sm'>No webhook endpoints yet.</p>}
          </div>
        </section>

        <section className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5' aria-labelledby='int-email'>
          <h3 id='int-email' className='font-display font-bold flex gap-2 items-center'><Mail size={18} /> Email delivery</h3>
          <p className='text-xs text-slate-400 mt-1'>
            Templated email with a durable queue and bounded retries. Until an operator verifies a live transport, sends use the <strong>mock transport</strong> (recorded, never delivered) — the ledger below says so per message.
          </p>
          <form className='flex gap-2 mt-4' onSubmit={(e) => {
            e.preventDefault();
            void act('email', async () => {
              const r = await apiJson<any>('/api/integrations', { method: 'POST', body: { action: 'test_email', to: testEmail } });
              return r.ok ? `Test email accepted by ${r.transport} transport (${r.status}).` : `Test email queued (${r.status}) via ${r.transport}.`;
            });
          }}>
            <Input required type='email' value={testEmail} onChange={(e) => setTestEmail(e.target.value)} placeholder='ops@your-company.example' aria-label='Test email recipient' className='!mt-0 flex-1' />
            <Button type='submit' loading={busy === 'email'}><Send size={14} /> Send test</Button>
          </form>
          <div className='divide-y mt-3'>
            {(data.email_deliveries || []).map((d: any) => (
              <div key={d.id} className='py-2 flex items-center gap-2 text-xs flex-wrap'>
                <span className='font-mono'>{d.template}</span>
                <span className='truncate text-slate-500'>{d.subject}</span>
                <span className='flex-1' />
                <Badge tone={d.status === 'sent' ? 'emerald' : d.status === 'dead' ? 'rose' : 'amber'}>{d.status}</Badge>
                <span className='text-slate-400'>{d.transport || '—'} · attempts {d.attempts}</span>
              </div>
            ))}
            {(data.email_deliveries || []).length === 0 && <p className='py-3 text-slate-400 text-sm'>No email deliveries yet.</p>}
          </div>
        </section>

        <section className='bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm p-5' aria-labelledby='int-sync'>
          <h3 id='int-sync' className='font-display font-bold flex gap-2 items-center'><RefreshCw size={18} /> Recent sync runs</h3>
          <p className='text-xs text-slate-400 mt-1'>Catalog syncs write versioned knowledge records. A failed run never deletes previously synced content; only a completed run advances the resume cursor.</p>
          <div className='divide-y mt-3'>
            {(data.sync_runs || []).map((r: any) => (
              <div key={r.id} className='py-2 flex items-center gap-2 text-xs flex-wrap'>
                <span className='font-mono capitalize'>{r.connector}</span>
                <Badge tone={r.status === 'complete' ? 'emerald' : r.status === 'running' ? 'sky' : 'rose'}>{r.status}</Badge>
                <span className='text-slate-500'>seen {r.records_seen} · +{r.records_created} ~{r.records_updated} −{r.records_deleted}</span>
                <span className='flex-1' />
                <span className='text-slate-400'>{new Date(r.started_at).toLocaleString()}</span>
                {r.error && <span className='w-full text-rose-600 break-words'>{r.error}</span>}
              </div>
            ))}
            {(data.sync_runs || []).length === 0 && <p className='py-3 text-slate-400 text-sm'>No sync runs yet — use “Sync now” on a commerce/content connector.</p>}
          </div>
          <p className='text-[11px] text-slate-400 mt-3 flex items-center gap-1.5'><Globe size={12} /> Inbound channels (Slack, WhatsApp, generic signed webhooks) land in the same inbox as the website widget — see the unified inbox.</p>
        </section>
      </div>

      <Modal open={!!connForm} onClose={() => setConnForm(null)} title={connForm ? `Configure ${connForm.name}` : 'Configure'}>
        {connForm && (
          <div className='space-y-4'>
            <p className='text-xs text-slate-500'>
              Configuration is saved immediately; credentials are encrypted at rest and never shown again. Saving does <strong>not</strong> verify the connection — use “Test connection” after saving.
            </p>
            {(Object.keys(connForm.config).length > 0) && (
              <div className='space-y-3'>
                <h4 className='font-bold text-sm'>Configuration</h4>
                {Object.keys(connForm.config).map((f) => (
                  <Field key={f} label={f} htmlFor={`cfg-${f}`}>
                    <Input id={`cfg-${f}`} value={connForm.config[f]} onChange={(e) => setConnForm({ ...connForm, config: { ...connForm.config, [f]: e.target.value } })} />
                  </Field>
                ))}
              </div>
            )}
            {(Object.keys(connForm.credentials).length > 0) && (
              <div className='space-y-3'>
                <h4 className='font-bold text-sm'>Credentials {connForm.hasCreds && <span className='text-slate-400 font-normal'>(already saved — leave blank to keep)</span>}</h4>
                {Object.keys(connForm.credentials).map((f) => (
                  <Field key={f} label={f} htmlFor={`cred-${f}`}>
                    <Input id={`cred-${f}`} type='password' autoComplete='off' value={connForm.credentials[f]} onChange={(e) => setConnForm({ ...connForm, credentials: { ...connForm.credentials, [f]: e.target.value } })} placeholder={connForm.hasCreds ? '•••••••• saved' : ''} />
                  </Field>
                ))}
              </div>
            )}
            <div className='flex justify-end gap-2 pt-1'>
              <Button variant='secondary' onClick={() => setConnForm(null)}>Cancel</Button>
              <Button loading={busy === 'conn-save'} onClick={saveConfigure}>Save configuration</Button>
            </div>
          </div>
        )}
      </Modal>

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
