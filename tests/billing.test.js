import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createHmac } from 'node:crypto';
import { verifyStripeSignature, entitlementViolations, PLANS, getPlan, createCheckoutSession, createPortalSession } from '../api/_lib/billing.js';

function sign(body, secret, t = Math.floor(Date.now() / 1000)) {
  const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  return `t=${t},v1=${v1}`;
}

describe('Stripe webhook signature verification', () => {
  const secret = 'whsec_test_123';
  const body = JSON.stringify({ id: 'evt_1', type: 'invoice.paid' });
  it('accepts a valid signature', () => {
    expect(verifyStripeSignature(body, sign(body, secret), secret)).toBe(true);
  });
  it('rejects a tampered body', () => {
    const tampered = body.replace('paid', 'failed');
    expect(verifyStripeSignature(tampered, sign(body, secret), secret)).toBe(false);
  });
  it('rejects a wrong secret', () => {
    expect(verifyStripeSignature(body, sign(body, secret), 'whsec_other')).toBe(false);
  });
  it('rejects stale timestamps (replay protection)', () => {
    const old = Math.floor(Date.now() / 1000) - 3600;
    expect(verifyStripeSignature(body, sign(body, secret, old), secret)).toBe(false);
  });
  it('rejects missing/garbled headers', () => {
    expect(verifyStripeSignature(body, '', secret)).toBe(false);
    expect(verifyStripeSignature(body, 'garbage', secret)).toBe(false);
    expect(verifyStripeSignature(null, sign(body, secret), secret)).toBe(false);
  });
});

describe('plan entitlements', () => {
  it('trial defaults for unknown plans', () => {
    expect(getPlan('nonsense').key).toBe('trial');
  });
  it('flags agent-limit violations at the cap', () => {
    const v = entitlementViolations({ subscription: { plan_name: 'starter' }, agentCount: 1, seatCount: 0, messagesUsed: 0 });
    expect(v.some((x) => x.includes('Agent limit'))).toBe(true);
  });
  it('flags exhausted message allowance', () => {
    const v = entitlementViolations({ subscription: { plan_name: 'starter' }, agentCount: 0, seatCount: 0, messagesUsed: 500 });
    expect(v.some((x) => x.includes('allowance'))).toBe(true);
  });
  it('no violations for a fresh business plan', () => {
    expect(entitlementViolations({ subscription: { plan_name: 'business' }, agentCount: 2, seatCount: 3, messagesUsed: 10 })).toEqual([]);
  });
  it('provisional prices match the mission catalogue', () => {
    expect(PLANS.starter.priceUsd).toBe(19);
    expect(PLANS.professional.priceUsd).toBe(49);
    expect(PLANS.business.priceUsd).toBe(99);
    expect(PLANS.professional.includedMessages).toBe(3000);
  });
});

describe('billing provider configured states (mock services)', () => {
  const KEYS = ['STRIPE_SECRET_KEY', 'STRIPE_PRICE_IDS', 'STRIPE_PRICE_STARTER', 'STRIPE_PRICE_PROFESSIONAL', 'STRIPE_PRICE_BUSINESS'];
  let saved;
  beforeEach(() => {
    saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
    for (const k of KEYS) delete process.env[k];
  });
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });
  const sessionFetch = (cap) => async (url, opts) => {
    cap.calls += 1; cap.url = url; cap.opts = opts;
    return { ok: true, status: 200, json: async () => ({ id: 'cs_test', url: 'https://checkout.example.com/session' }) };
  };

  it('unconfigured provider: checkout and portal fail 503 billing_not_configured, provider never called', async () => {
    process.env.STRIPE_PRICE_STARTER = 'price_starter'; // price without secret is still unconfigured
    const cap = { calls: 0 };
    const checkoutErr = await createCheckoutSession({
      workspaceId: 'ws-1', planKey: 'starter', successUrl: 'https://app.example.com/ok',
      cancelUrl: 'https://app.example.com/no', fetchImpl: sessionFetch(cap),
    }).catch((e) => e);
    expect(checkoutErr).toMatchObject({ status: 503, code: 'billing_not_configured' });
    expect(checkoutErr.message).not.toMatch(/STRIPE/);
    const portalErr = await createPortalSession({
      customerId: 'cus_1', returnUrl: 'https://app.example.com/?view=billing', fetchImpl: sessionFetch(cap),
    }).catch((e) => e);
    expect(portalErr).toMatchObject({ status: 503, code: 'billing_not_configured' });
    expect(portalErr.message).not.toMatch(/STRIPE/);
    expect(cap.calls).toBe(0);
  });

  it('configured provider: checkout and portal sessions are created via the mock service', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_x';
    process.env.STRIPE_PRICE_STARTER = 'price_starter';
    const cap = { calls: 0 };
    const checkout = await createCheckoutSession({
      workspaceId: 'ws-1', planKey: 'starter', successUrl: 'https://app.example.com/ok',
      cancelUrl: 'https://app.example.com/no', fetchImpl: sessionFetch(cap),
    });
    expect(checkout.url).toBe('https://checkout.example.com/session');
    expect(cap.url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(cap.opts.body.get('line_items[0][price]')).toBe('price_starter');
    const portal = await createPortalSession({
      customerId: 'cus_1', returnUrl: 'https://app.example.com/?view=billing', fetchImpl: sessionFetch(cap),
    });
    expect(portal.url).toBe('https://checkout.example.com/session');
    expect(cap.url).toBe('https://api.stripe.com/v1/billing_portal/sessions');
  });

  it('missing plan price: friendly 503 without leaking configuration names', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_x';
    const err = await createCheckoutSession({
      workspaceId: 'ws-1', planKey: 'starter', successUrl: 's', cancelUrl: 'c', fetchImpl: sessionFetch({ calls: 0 }),
    }).catch((e) => e);
    expect(err).toMatchObject({ status: 503, code: 'billing_not_configured' });
    expect(err.message).toContain('Starter plan is not available yet');
    expect(err.message).not.toMatch(/STRIPE_PRICE/);
  });

  it('failed payment attempt: provider non-ok surfaces 502 and returns no session', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_x';
    process.env.STRIPE_PRICE_STARTER = 'price_starter';
    const declinedFetch = async () => ({ ok: false, status: 402, json: async () => ({ error: { message: 'Your card was declined.' } }) });
    const err = await createCheckoutSession({
      workspaceId: 'ws-1', planKey: 'starter', successUrl: 's', cancelUrl: 'c', fetchImpl: declinedFetch,
    }).catch((e) => e);
    expect(err).toMatchObject({ status: 502, code: 'billing_provider_error' });
    expect(err.url).toBeUndefined();
  });

  it('pricing and entitlements are preserved while payments are unconfigured', () => {
    expect(PLANS.starter.priceUsd).toBe(19);
    expect(PLANS.professional.priceUsd).toBe(49);
    expect(PLANS.business.priceUsd).toBe(99);
    const violations = entitlementViolations({
      subscription: { plan_name: 'trial' }, agentCount: 1, seatCount: 2, messagesUsed: 100,
    });
    expect(violations.join(' ')).toMatch(/Agent limit/);
    expect(violations.join(' ')).toMatch(/Seat limit/);
    expect(violations.join(' ')).toMatch(/AI message allowance/);
  });
});
