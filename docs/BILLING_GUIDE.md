# ResolveAI — Billing Guide

Provider: **Stripe** (hosted Checkout + Customer Portal + webhooks).
Chosen because it is available to the merchant in most target jurisdictions,
supports subscriptions/trials/hosted invoices, and needs no custom card widget.
Razorpay/Paddle/Lemon Squeezy remain viable alternates; the internal seam is
`api/_lib/billing.js` + `api/billing-webhook.js` (provider-specific parts:
`stripeForm`, signature format, event names).

## Safety rules (implemented)

- The browser can only *start* checkout or open the portal
  (`POST /api/billing {action, plan|portal}`, owner only).
- Subscription/invoice state changes **only** in `api/billing-webhook.js`
  after HMAC signature verification (5-minute tolerance) and idempotency
  dedupe (`processed_webhook_events` PK).
- `PUT/DELETE /api/billing` return `410` — there is no "mark paid" path.
- Unconfigured billing (no `STRIPE_SECRET_KEY` / no price id) returns an
  explicit `503 billing_not_configured` instead of simulating payment.
- When billing is unconfigured, **Billing & usage** shows a clear
  "Payments not enabled" status and disables checkout / billing-portal
  actions, while plan pricing, usage tracking and limits stay visible.
  Workspace-facing messages avoid environment-variable names; operator
  configuration details remain in this guide and server env only.

## Setup (sandbox first)

1. Create Stripe products/prices matching the plan catalogue:
   Starter $19/mo, Professional $49/mo, Business $99/mo (provisional — see
   COST_ANALYSIS before enabling live pricing).
2. Set env: `STRIPE_SECRET_KEY` (`sk_test_…` for sandbox),
   `STRIPE_PRICE_STARTER/PROFESSIONAL/BUSINESS` (or `STRIPE_PRICE_IDS` JSON),
   `STRIPE_WEBHOOK_SECRET` from a webhook endpoint pointing at
   `https://<deployment>/api/billing-webhook` with events:
   `checkout.session.completed`, `customer.subscription.created`,
   `customer.subscription.updated`, `customer.subscription.deleted`,
   `customer.subscription.resumed`, `invoice.paid`, `invoice.payment_failed`,
   `invoice.finalized`, `charge.refunded`.
3. Local webhook testing: Stripe CLI `stripe listen --forward-to localhost:5173/api/billing-webhook`
   (the Vite dev adapter mounts the same handler).
4. Verify: subscribe in sandbox → webhook 200 → `subscriptions` row updates
   (plan/status/period) → Billing page shows the plan and invoices appear
   after `invoice.paid`. Duplicate deliveries return `{duplicate:true}`.

## Plans and entitlements (server-enforced)

| Plan | $/mo | AI messages | Agents | Seats | Storage |
|---|---|---|---|---|---|
| Free Trial | 0 | 100 | 1 | 2 | 25 MB |
| Starter | 19 | 500 | 1 | 3 | 100 MB |
| Professional | 49 | 3,000 | 5 | 10 | 500 MB |
| Business | 99 | 10,000 | 10 | 25 | 2 GB |

Catalogue source: `PLANS` in `api/_lib/billing.js`. Enforcement:
- Message allowance: counted from `usage_events` in the current period;
  `runChatTurn` rejects with `402 usage_limit_exceeded` *before* calling the
  AI provider. Overage policy today: hard stop + upgrade prompt (no silent
  overage charges; revisit after unit-economics validation).
- Agent/seat caps enforced on creation (`402 plan_limit_exceeded`).
- Inactive subscriptions (`canceled`, `unpaid`, …) block AI usage with
  `402 subscription_inactive`; `past_due` is allowed through briefly while
  Stripe retries (dunning handled by Stripe + portal).

## Trials, upgrades, cancellation, refunds

- Trial: new workspaces start on `trial`/`trialing` (100 messages) without a
  card. Stripe subscription trials map `trial_end` when a card-backed trial
  is configured on the Price.
- Upgrade/downgrade/cancel/payment-method: via the Stripe Billing Portal
  (dashboard: "Manage subscription…"), reflected back through webhooks.
- Refunds: executed in Stripe; `charge.refunded`/`invoice.*` events sync
  invoice status. Refund policy for customers: see `docs/legal/REFUND_POLICY.md` (draft).

## Reconciliation checklist (monthly)

1. Stripe Dashboard → Payments/Subscriptions export vs `invoices` table.
2. `subscriptions.status` drift: any `past_due > 7d` or webhook gaps
   (`processed_webhook_events` audit vs Stripe event log).
3. Tax/VAT: Stripe Tax or manual configuration per jurisdiction — **not yet
   configured; required before live sales** (see COMMERCIAL_READINESS).
