import { createHmac, timingSafeEqual } from 'node:crypto';
import { isBillingConfigured, stripePriceIds } from './env.js';
import { HttpError } from './http.js';

// Provisional plan catalogue (P3-005). Prices/limits are CONFIGURATION, not
// literals scattered in handlers; validate against real unit economics
// (docs/COST_ANALYSIS.md) before enabling production billing.
export const PLANS = {
  trial: {
    key: 'trial', name: 'Free Trial', priceUsd: 0, includedMessages: 100,
    maxAgents: 1, maxSeats: 2, maxStorageMb: 25, features: ['1 chatbot', 'Basic knowledge base', 'Community support'],
  },
  starter: {
    key: 'starter', name: 'Starter', priceUsd: 19, includedMessages: 500,
    maxAgents: 1, maxSeats: 3, maxStorageMb: 100, features: ['1 chatbot', '500 AI messages', 'Basic analytics', 'Email escalation'],
  },
  professional: {
    key: 'professional', name: 'Professional', priceUsd: 49, includedMessages: 3000,
    maxAgents: 5, maxSeats: 10, maxStorageMb: 500, features: ['5 chatbots', '3,000 AI messages', 'Custom branding', 'Multilingual support', 'Advanced analytics'],
  },
  business: {
    key: 'business', name: 'Business', priceUsd: 99, includedMessages: 10000,
    maxAgents: 10, maxSeats: 25, maxStorageMb: 2048, features: ['10 chatbots', '10,000 AI messages', 'Advanced analytics', 'API access', 'Priority support'],
  },
};
export function getPlan(key) { return PLANS[key] || PLANS.trial; }

/** Server-side entitlement check. Returns list of human-readable violations. */
export function entitlementViolations({ subscription, agentCount = 0, seatCount = 0, messagesUsed = 0 }) {
  const plan = getPlan(subscription?.plan_name || 'trial');
  const out = [];
  if (agentCount >= plan.maxAgents) out.push(`Agent limit reached (${plan.maxAgents} on ${plan.name})`);
  if (seatCount >= plan.maxSeats) out.push(`Seat limit reached (${plan.maxSeats} on ${plan.name})`);
  if (messagesUsed >= plan.includedMessages) out.push(`AI message allowance used (${messagesUsed}/${plan.includedMessages} on ${plan.name})`);
  return out;
}
export function messagesRemaining(subscription, messagesUsed = 0) {
  const plan = getPlan(subscription?.plan_name || 'trial');
  return Math.max(0, plan.includedMessages - messagesUsed);
}

// --- Stripe webhook signature verification (no SDK needed) -----------------
// Header: t=<unix>,v1=<hmac hex>[,v1=...]  Signed payload: `${t}.${rawBody}`
export function verifyStripeSignature(rawBody, signatureHeader, secret, { toleranceSeconds = 300, nowSeconds = Math.floor(Date.now() / 1000) } = {}) {
  if (!secret || !signatureHeader || rawBody === undefined || rawBody === null) return false;
  const parts = Object.fromEntries(String(signatureHeader).split(',').map((kv) => {
    const i = kv.indexOf('='); return [kv.slice(0, i), kv.slice(i + 1)];
  }));
  const t = parseInt(parts.t || '', 10);
  if (!Number.isFinite(t) || Math.abs(nowSeconds - t) > toleranceSeconds) return false;
  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody);
  const expected = createHmac('sha256', secret).update(`${t}.${bodyStr}`).digest('hex');
  const candidates = String(signatureHeader).split(',').filter((kv) => kv.startsWith('v1=')).map((kv) => kv.slice(3));
  return candidates.some((c) => {
    try { return c.length === expected.length && timingSafeEqual(Buffer.from(c), Buffer.from(expected)); }
    catch { return false; }
  });
}

async function stripeForm(path, params, fetchImpl = fetch) {
  if (!isBillingConfigured()) throw new HttpError(503, 'billing_not_configured', 'Payments are not enabled yet. Please try again later or contact support.');
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) v.forEach((item, i) => body.set(`${k}[${i}]`, String(item)));
    else if (v !== undefined && v !== null) body.set(k, String(v));
  }
  const res = await fetchImpl(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, 'billing_provider_error', j.error?.message || `Stripe responded ${res.status}`);
  return j;
}

export async function createCheckoutSession({ workspaceId, planKey, successUrl, cancelUrl, customerEmail, fetchImpl }) {
  const priceId = stripePriceIds()[planKey];
  if (!priceId) throw new HttpError(503, 'billing_not_configured', `Online checkout for the ${PLANS[planKey]?.name || planKey} plan is not available yet. Please choose another plan or contact support.`);
  return stripeForm('checkout/sessions', {
    mode: 'subscription', 'line_items[0][price]': priceId, 'line_items[0][quantity]': 1,
    success_url: successUrl, cancel_url: cancelUrl,
    client_reference_id: workspaceId,
    ...(customerEmail ? { customer_email: customerEmail } : {}),
    'metadata[workspace_id]': workspaceId, 'metadata[plan]': planKey,
    'subscription_data[metadata][workspace_id]': workspaceId,
  }, fetchImpl);
}
export async function createPortalSession({ customerId, returnUrl, fetchImpl }) {
  if (!customerId) throw new HttpError(400, 'billing_no_customer', 'The billing portal becomes available once a paid subscription has started.');
  return stripeForm('billing_portal/sessions', { customer: customerId, return_url: returnUrl }, fetchImpl);
}
