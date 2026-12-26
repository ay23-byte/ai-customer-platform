import { sendJson, sendError, readBody, clientIp } from './_lib/http.js';
import { enforceRateLimit } from './_lib/ratelimit.js';
import { serviceDb } from './_lib/db.js';
import { verifyStripeSignature, PLANS } from './_lib/billing.js';
import { notConfigured } from './_lib/http.js';

/**
 * Stripe webhook receiver — the ONLY path that mutates billing state.
 * - Signature verified with STRIPE_WEBHOOK_SECRET (HMAC, 5-min tolerance)
 * - Idempotent: processed_webhook_events PK(provider,event_id)
 * - Never trust a frontend "paid" claim.
 * POST raw event JSON with header `Stripe-Signature`.
 */
export const config = { api: { bodyParser: false } };

async function upsertSubscriptionFromStripe(db, stripeSub) {
  const workspaceId = stripeSub.metadata?.workspace_id;
  if (!workspaceId) return;
  const priceId = stripeSub.items?.data?.[0]?.price?.id;
  const planKey = Object.entries(PLANS).find(([, p]) => process.env[`STRIPE_PRICE_${p.key.toUpperCase()}`] === priceId)?.[0] || stripeSub.metadata?.plan || 'trial';
  const plan = PLANS[planKey] || PLANS.trial;
  const statusMap = { trialing: 'trialing', active: 'active', past_due: 'past_due', canceled: 'canceled', unpaid: 'unpaid', incomplete: 'incomplete' };
  await db.from('subscriptions').upsert({
    workspace_id: workspaceId, provider: 'stripe',
    provider_customer_id: stripeSub.customer, provider_subscription_id: stripeSub.id,
    plan_name: planKey, status: statusMap[stripeSub.status] || stripeSub.status,
    monthly_fee: plan.priceUsd, included_messages: plan.includedMessages,
    current_period_start: stripeSub.current_period_start ? new Date(stripeSub.current_period_start * 1000).toISOString() : new Date().toISOString(),
    current_period_end: stripeSub.current_period_end ? new Date(stripeSub.current_period_end * 1000).toISOString() : null,
    trial_end: stripeSub.trial_end ? new Date(stripeSub.trial_end * 1000).toISOString() : null,
    cancel_at_period_end: Boolean(stripeSub.cancel_at_period_end),
    updated_at: new Date().toISOString(),
  }, { onConflict: 'workspace_id' });
}

async function upsertInvoice(db, invoice) {
  const workspaceId = invoice.metadata?.workspace_id || invoice.subscription_details?.metadata?.workspace_id;
  let ws = workspaceId;
  if (!ws && invoice.subscription) {
    const { data } = await db.from('subscriptions').select('workspace_id').eq('provider_subscription_id', invoice.subscription).maybeSingle();
    ws = data?.workspace_id;
  }
  if (!ws) return;
  const statusMap = { paid: 'paid', open: 'open', draft: 'draft', uncollectible: 'uncollectible', void: 'void' };
  await db.from('invoices').upsert({
    workspace_id: ws, provider_invoice_id: invoice.id,
    invoice_number: invoice.number || invoice.id,
    description: invoice.lines?.data?.[0]?.description || 'Subscription',
    amount: (invoice.amount_paid ?? invoice.total ?? 0) / 100,
    currency: (invoice.currency || 'usd').toUpperCase(),
    status: statusMap[invoice.status] || invoice.status,
    due_date: invoice.due_date ? new Date(invoice.due_date * 1000).toISOString().slice(0, 10) : null,
    paid_at: invoice.status_transitions?.paid_at ? new Date(invoice.status_transitions.paid_at * 1000).toISOString() : null,
    hosted_url: invoice.hosted_invoice_url || null,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'provider_invoice_id' });
}

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'POST only' } });
    // Bound signature-verification attempts per source IP (Stripe retries
    // are few and far below this ceiling).
    await enforceRateLimit(req, res, `stripe-webhook:${clientIp(req)}`, { limit: 300, windowMs: 60_000 });
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) throw notConfigured('billing webhook (STRIPE_WEBHOOK_SECRET)');
    const raw = await readBody(req, { raw: true, limitBytes: 1_000_000 });
    const sig = req.headers['stripe-signature'];
    if (!verifyStripeSignature(raw, sig, secret)) {
      return sendJson(res, 400, { error: { code: 'invalid_signature', message: 'Webhook signature verification failed' } });
    }
    let event;
    try { event = typeof raw === 'string' ? JSON.parse(raw) : Buffer.isBuffer(raw) ? JSON.parse(raw.toString('utf8')) : raw; }
    catch { return sendJson(res, 400, { error: { code: 'bad_request', message: 'Invalid JSON event' } }); }

    const db = serviceDb();
    const { error: idemErr } = await db.from('processed_webhook_events').insert({ provider: 'stripe', event_id: event.id, event_type: event.type });
    if (idemErr) {
      // Unique violation => duplicate delivery; acknowledge without reprocessing.
      if (/duplicate|unique/i.test(idemErr.message)) return sendJson(res, 200, { received: true, duplicate: true });
      throw idemErr;
    }

    const obj = event.data?.object || {};
    switch (event.type) {
      case 'checkout.session.completed': {
        if (obj.subscription) {
          const { default: billing } = await import('./_lib/billing.js');
          void billing;
          // Fetch the subscription object via Stripe API to get plan/period truth.
          if (process.env.STRIPE_SECRET_KEY) {
            const r = await fetch(`https://api.stripe.com/v1/subscriptions/${obj.subscription}`, { headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}` } });
            if (r.ok) await upsertSubscriptionFromStripe(db, await r.json());
          }
          if (!obj.metadata?.workspace_id && obj.client_reference_id) obj.metadata = { ...(obj.metadata || {}), workspace_id: obj.client_reference_id };
        }
        break;
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
      case 'customer.subscription.resumed':
        await upsertSubscriptionFromStripe(db, obj);
        break;
      case 'invoice.paid':
      case 'invoice.payment_failed':
      case 'invoice.finalized':
      case 'charge.refunded':
        await upsertInvoice(db, obj);
        break;
      default:
        break; // acknowledged, ignored
    }
    return sendJson(res, 200, { received: true });
  } catch (e) { sendError(res, e); }
}
