import { useEffect, useState } from 'react';
import { Check, Zap, Receipt, AlertTriangle, CreditCard } from 'lucide-react';
import { money } from '../lib/helpers';
import { apiFetch, apiJson } from '../lib/api';

export default function Billing({ focusInvoiceId }: { focusInvoiceId?: string | null } = {}) {
  const [data, setData] = useState<any>(null);
  const [toast] = useState(() => { const p = new URLSearchParams(window.location.search); return p.get('checkout') === 'success' ? 'Checkout completed — your subscription updates automatically once the payment provider webhook arrives (usually seconds). Refresh in a moment if the plan has not changed yet.' : p.get('checkout') === 'cancelled' ? 'Checkout cancelled — nothing was charged.' : ''; });
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const load = () => apiFetch('/api/billing').then(async (r) => {
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d?.error?.message || 'Could not load billing');
    setData(d);
  }).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);
  useEffect(() => { if (focusInvoiceId && data) document.querySelector(`[data-inv-id="${focusInvoiceId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, [focusInvoiceId, data]);

  const friendlyBillingError = (e: any) => {
    if (e?.code === 'billing_not_configured') return 'Payments are not enabled yet. Online checkout is unavailable, but your current plan and usage limits still apply.';
    if (e?.code === 'billing_provider_error') return 'The payment provider could not complete that request. Nothing was charged — please try again or contact support.';
    if (e?.code === 'billing_no_customer') return 'The billing portal becomes available once a paid subscription has started.';
    return e?.message || 'Billing action failed';
  };

  const act = async (action: string, plan?: string) => {
    // Defense in depth: disabled buttons are the primary gate, but never
    // call the payment provider when billing is unconfigured, and never
    // simulate a purchase locally.
    if (data && !data.billing_configured) {
      setError('Payments are not enabled yet. Online checkout and the billing portal are unavailable right now.');
      return;
    }
    if (action === 'checkout' && data) {
      const selected = (data.plans || []).find((p: any) => p.key === plan);
      if (selected && selected.price_configured === false) {
        setError('This plan is not available for online checkout yet. Please choose another plan or contact support.');
        return;
      }
    }
    setBusy(action); setError('');
    try {
      const r = await apiJson('/api/billing', { method: 'POST', body: { action, plan } });
      if (r.url) window.location.href = r.url;
    } catch (e: any) { setError(friendlyBillingError(e)); }
    finally { setBusy(''); }
  };

  if (error && !data) return <div className='p-8'><div role='alert' className='bg-rose-50 ring-1 ring-rose-200 text-rose-700 rounded-2xl p-4 text-sm flex flex-wrap items-center gap-2'><AlertTriangle size={16} className='shrink-0' /><span className='flex-1'>Billing unavailable: {error}</span><button onClick={() => { setError(''); load(); }} className='bg-white ring-1 ring-rose-300 text-rose-700 font-bold px-3 py-1.5 rounded-lg text-xs'>Retry</button></div></div>;
  if (!data) return <div className='p-8'><div className='h-64 bg-white rounded-3xl animate-pulse' /></div>;

  const sub = data.subscription || {};
  const usage = data.usage || {};
  const pct = Math.min(100, Math.round(((usage.ai_messages_used || 0) / Math.max(1, usage.included_messages || 1)) * 100));
  const paymentsEnabled = Boolean(data.billing_configured);

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1200px] mx-auto space-y-6'>
      <div><h1 className='font-display text-3xl font-bold'>Billing &amp; usage</h1>
        <p className='text-slate-500 mt-1'>Current plan: <b className='capitalize'>{sub.plan_name || 'trial'}</b> · status <b>{sub.status || 'trialing'}</b>. Plan changes happen through hosted checkout; invoice status is updated only by verified payment-provider webhooks — never by this page.</p>
        <p className='mt-3'><span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-bold ring-1 ${paymentsEnabled ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-amber-50 text-amber-800 ring-amber-200'}`}>{paymentsEnabled ? 'Payments enabled' : 'Payments not enabled'}</span></p></div>

      {toast && <div role='status' className='bg-emerald-50 ring-1 ring-emerald-200 text-emerald-800 rounded-2xl px-4 py-3 text-sm'>{toast}</div>}
      {error && <div role='alert' className='bg-rose-50 ring-1 ring-rose-200 text-rose-700 rounded-2xl px-4 py-3 text-sm flex gap-2'><AlertTriangle size={16} />{error}</div>}
      {!paymentsEnabled && <div role='status' className='bg-amber-50 ring-1 ring-amber-200 text-amber-800 rounded-2xl px-4 py-3 text-sm'><b>Online payments are unavailable.</b> Checkout and billing portal actions are disabled right now. Your plan pricing, usage tracking and plan limits remain unchanged, and no purchase is simulated.</div>}

      <div className='bg-white rounded-3xl ring-1 ring-slate-100 p-5'>
        <div className='flex justify-between text-sm'><span className='font-bold flex gap-2 items-center'><Zap size={16} className='text-violet-600' /> AI messages this period</span><span>{usage.ai_messages_used || 0} / {usage.included_messages || 0} included</span></div>
        <div className='h-3 bg-slate-100 rounded-full mt-3 overflow-hidden'><div className={`h-full ${pct >= 90 ? 'bg-rose-500' : 'bg-gradient-to-r from-violet-600 to-fuchsia-400'}`} style={{ width: `${pct}%` }} /></div>
        <div className='flex flex-wrap gap-4 mt-3 text-sm text-slate-500'><span>Agents: {usage.agents} / {usage.max_agents}</span><span>Seats: {usage.seats} / {usage.max_seats}</span><span>Remaining messages: {usage.remaining == null ? '—' : usage.remaining}</span></div>
        <button disabled={!!busy || !paymentsEnabled} title={paymentsEnabled ? undefined : 'Payments not enabled'} onClick={() => act('portal')} className='mt-4 bg-slate-950 text-white px-4 py-2.5 rounded-xl text-sm font-bold flex gap-2 items-center disabled:opacity-50'><CreditCard size={16} /> {busy === 'portal' ? 'Opening…' : 'Manage subscription in billing portal'}</button>
        {!paymentsEnabled && <p className='text-xs text-slate-400 mt-2'>Subscription management will be available here once online payments are turned on.</p>}
      </div>

      <div className='grid md:grid-cols-3 gap-4'>
        {(data.plans || []).filter((p: any) => p.key !== 'trial').map((p: any) => (
          <div key={p.key} className={`bg-white rounded-3xl ring-1 p-5 ${sub.plan_name === p.key ? 'ring-violet-400' : 'ring-slate-100'}`}>
            <div className='font-display font-bold text-lg'>{p.name}</div>
            <div className='mt-2'><span className='text-3xl font-display font-bold'>${p.priceUsd}</span><span className='text-slate-400 text-sm'>/month</span></div>
            <ul className='mt-4 space-y-2 text-sm text-slate-600'>{p.features.map((f: string) => <li key={f} className='flex gap-2'><Check size={15} className='text-emerald-600 mt-0.5 shrink-0' />{f}</li>)}</ul>
            <p className='text-xs text-slate-400 mt-3'>{p.includedMessages.toLocaleString()} AI messages · {p.maxAgents} agent(s) · {p.maxSeats} seats</p>
            <button disabled={!!busy || sub.plan_name === p.key || !paymentsEnabled || !p.price_configured} title={!paymentsEnabled ? 'Payments not enabled' : !p.price_configured ? 'This plan is not available for online checkout yet' : undefined} onClick={() => act('checkout', p.key)} className='mt-4 w-full bg-violet-600 disabled:opacity-40 text-white font-bold py-2.5 rounded-xl text-sm'>
              {sub.plan_name === p.key ? 'Current plan' : busy === 'checkout' ? 'Redirecting to checkout…' : `Subscribe — $${p.priceUsd}/mo`}
            </button>
            {!paymentsEnabled && <p className='text-[11px] text-amber-600 mt-2'>Online checkout is not available yet. Pricing and limits are shown for reference.</p>}
            {paymentsEnabled && !p.price_configured && <p className='text-[11px] text-amber-600 mt-2'>This plan is not available for online checkout yet. Please contact support if you would like to upgrade.</p>}
          </div>
        ))}
      </div>

      <div className='bg-white rounded-3xl ring-1 ring-slate-100 overflow-hidden'>
        <div className='p-5 font-display font-bold flex gap-2 items-center'><Receipt size={18} /> Invoices <span className='text-xs text-slate-400 font-normal'>(read-only — synced from verified payment events)</span></div>
        <div className='overflow-x-auto'><table className='w-full text-sm min-w-[620px]'><thead className='bg-slate-50 text-left text-xs uppercase text-slate-400'><tr><th className='p-4'>Invoice</th><th>Description</th><th>Amount</th><th>Status</th><th>Issued</th></tr></thead>
          <tbody className='divide-y'>{(data.invoices || []).length === 0 && <tr><td colSpan={5} className='p-4 text-slate-400'>No invoices yet.</td></tr>}
            {(data.invoices || []).map((inv: any) => <tr key={inv.id} data-inv-id={inv.id} className={focusInvoiceId === inv.id ? 'bg-violet-50' : ''}><td className='p-4 font-bold'>{inv.invoice_number}{inv.hosted_url && <> · <a className='text-violet-600 hover:underline' href={inv.hosted_url} target='_blank' rel='noreferrer'>provider page</a></>}</td><td>{inv.description}</td><td className='font-bold'>{money(inv.amount)} {inv.currency || ''}</td><td><span className={`px-2 py-1 rounded-full text-[11px] font-bold ${inv.status === 'paid' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{inv.status}</span></td><td>{inv.created_at ? new Date(inv.created_at).toLocaleDateString() : '—'}</td></tr>)}
          </tbody></table></div>
      </div>
    </div>
  );
}
