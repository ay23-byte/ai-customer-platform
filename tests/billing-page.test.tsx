// @vitest-environment jsdom
/**
 * Billing & usage page states (mocked API layer — no live payments).
 * Covers: unconfigured provider ("Payments not enabled", actions disabled,
 * pricing/usage/limits preserved, no env-var jargon), configured provider
 * (actions enabled, checkout delegated to the API), and failed-payment
 * states (provider error shown friendly-side; past_due/open shown as-is —
 * nothing is ever marked paid by this page).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

const billingState: any = { payload: null, postShouldFail: false, postCalls: [] };

vi.mock('../src/lib/api', () => ({
  apiFetch: vi.fn(() => Promise.resolve({ ok: true, json: async () => billingState.payload })),
  apiJson: vi.fn((_path: string, opts?: any) => {
    billingState.postCalls.push(opts?.body);
    if (billingState.postShouldFail) {
      const e: any = new Error('Invalid API Key');
      e.code = 'billing_provider_error';
      e.status = 502;
      return Promise.reject(e);
    }
    return Promise.resolve({ url: 'https://checkout.example.com/test-session', session_id: 'cs_test' });
  }),
}));

import Billing from '../src/components/Billing';

function payload(overrides: any = {}): any {
  return {
    subscription: { plan_name: 'trial', status: 'trialing' },
    invoices: [],
    billing_configured: false,
    plans: [
      { key: 'trial', name: 'Free Trial', priceUsd: 0, includedMessages: 100, maxAgents: 1, maxSeats: 2, features: ['1 chatbot'], price_configured: true },
      { key: 'starter', name: 'Starter', priceUsd: 19, includedMessages: 500, maxAgents: 1, maxSeats: 3, features: ['Basic analytics'], price_configured: false },
      { key: 'professional', name: 'Professional', priceUsd: 49, includedMessages: 3000, maxAgents: 5, maxSeats: 10, features: ['Custom branding'], price_configured: false },
      { key: 'business', name: 'Business', priceUsd: 99, includedMessages: 10000, maxAgents: 10, maxSeats: 25, features: ['API access'], price_configured: false },
    ],
    usage: { ai_messages_used: 12, included_messages: 100, agents: 1, max_agents: 1, seats: 2, max_seats: 2, remaining: 88 },
    ...overrides,
  };
}

afterEach(() => cleanup());

beforeEach(() => {
  billingState.payload = null;
  billingState.postShouldFail = false;
  billingState.postCalls = [];
  (window.HTMLElement.prototype as any).scrollIntoView = vi.fn();
});

describe('Billing page — payment provider not configured', () => {
  it('shows "Payments not enabled", disables actions, and preserves pricing, usage and limits', async () => {
    billingState.payload = payload();
    render(<Billing />);
    expect(await screen.findByText('Payments not enabled')).toBeTruthy();
    // Pricing preserved
    expect(screen.getByText('$19')).toBeTruthy();
    expect(screen.getByText('$49')).toBeTruthy();
    expect(screen.getByText('$99')).toBeTruthy();
    expect(screen.getByText(/500 AI messages · 1 agent\(s\) · 3 seats/)).toBeTruthy();
    // Usage tracking + plan limits preserved
    expect(screen.getByText(/12 \/ 100 included/)).toBeTruthy();
    expect(screen.getByText(/Agents: 1 \/ 1/)).toBeTruthy();
    expect(screen.getByText(/Seats: 2 \/ 2/)).toBeTruthy();
    expect(screen.getByText(/Remaining messages: 88/)).toBeTruthy();
    // Actions disabled
    const portal = screen.getByRole('button', { name: /Manage subscription in billing portal/ });
    expect(portal).toBeDisabled();
    const subscribe = screen.getAllByRole('button', { name: /Subscribe/ });
    expect(subscribe).toHaveLength(3);
    for (const b of subscribe) expect(b).toBeDisabled();
    // No technical env-var warnings
    expect(document.body.textContent).not.toMatch(/STRIPE_SECRET_KEY|STRIPE_PRICE_/);
    // Clicking (even synthetically) must not reach the payment API
    fireEvent.click(portal);
    fireEvent.click(subscribe[0]);
    await waitFor(() => expect(billingState.postCalls).toHaveLength(0));
  });
});

describe('Billing page — payment provider configured', () => {
  it('enables actions and delegates checkout to the API', async () => {
    const p = payload({ billing_configured: true });
    p.plans = p.plans.map((pl: any) => ({ ...pl, price_configured: true }));
    billingState.payload = p;
    render(<Billing />);
    expect(await screen.findByText('Payments enabled')).toBeTruthy();
    expect(screen.queryByText('Payments not enabled')).toBeNull();
    const portal = screen.getByRole('button', { name: /Manage subscription in billing portal/ });
    expect(portal).not.toBeDisabled();
    const starter = screen.getByRole('button', { name: /Subscribe — \$19\/mo/ });
    expect(starter).not.toBeDisabled();
    fireEvent.click(starter);
    await waitFor(() => expect(billingState.postCalls).toEqual([{ action: 'checkout', plan: 'starter' }]));
  });

  it('disables only the plan whose checkout is unavailable', async () => {
    const p = payload({ billing_configured: true });
    billingState.payload = p; // all paid plans price_configured: false
    render(<Billing />);
    expect(await screen.findByText('Payments enabled')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Manage subscription in billing portal/ })).not.toBeDisabled();
    for (const b of screen.getAllByRole('button', { name: /Subscribe/ })) expect(b).toBeDisabled();
    expect(document.body.textContent).not.toMatch(/STRIPE_PRICE_/);
  });
});

describe('Billing page — failed payment states', () => {
  it('shows a friendly error when the provider rejects checkout, and fabricates no invoice', async () => {
    const p = payload({ billing_configured: true });
    p.plans = p.plans.map((pl: any) => ({ ...pl, price_configured: true }));
    billingState.payload = p;
    billingState.postShouldFail = true;
    render(<Billing />);
    expect(await screen.findByText('Payments enabled')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Subscribe — \$19\/mo/ }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('payment provider could not complete that request');
    expect(alert.textContent).toContain('Nothing was charged');
    expect(alert.textContent).not.toContain('Invalid API Key');
    expect(screen.getByText('No invoices yet.')).toBeTruthy();
    expect(screen.queryByText('paid')).toBeNull();
  });

  it('displays past_due / open payment states exactly as synced (never as paid)', async () => {
    billingState.payload = payload({
      subscription: { plan_name: 'professional', status: 'past_due' },
      usage: { ai_messages_used: 120, included_messages: 3000, agents: 2, max_agents: 5, seats: 3, max_seats: 10, remaining: 2880 },
      invoices: [{
        id: 'inv_1', invoice_number: 'INV-1', description: 'Professional plan', amount: 49,
        currency: 'USD', status: 'open', created_at: '2026-12-20T00:00:00Z', hosted_url: null,
      }],
    });
    render(<Billing />);
    expect(await screen.findByText('Payments not enabled')).toBeTruthy();
    expect(screen.getByText('past_due')).toBeTruthy();
    expect(screen.getByText('INV-1')).toBeTruthy();
    expect(screen.getByText('open')).toBeTruthy();
    expect(screen.queryByText('paid')).toBeNull();
    expect(screen.getByRole('button', { name: 'Current plan' })).toBeDisabled();
  });
});
