import { describe, it, expect } from 'vitest';
import { createHmac } from 'node:crypto';
import { verifyStripeSignature, entitlementViolations, PLANS, getPlan } from '../api/_lib/billing.js';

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
