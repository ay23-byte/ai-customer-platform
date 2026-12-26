import { handleCors, sendJson, sendError, readBody, badRequest, HttpError } from './_lib/http.js';
import { requireWorkspace } from './_lib/auth.js';
import { serviceDb } from './_lib/db.js';
import { PLANS, createCheckoutSession, createPortalSession } from './_lib/billing.js';
import { messagesUsedInPeriod } from './_lib/usage.js';
import { appUrl, isBillingConfigured, isOriginAllowed, looksPlaceholder, stripePriceIds } from './_lib/env.js';
import { logAudit } from './_lib/audit.js';

/**
 * Billing API. Payment state changes ONLY from verified Stripe webhook
 * events (see api/billing-webhook.js). There is deliberately NO endpoint
 * that marks an invoice paid or changes a plan based on a browser request.
 * POST {action:'checkout', plan} -> hosted Stripe Checkout URL
 * POST {action:'portal'}        -> Stripe billing portal URL
 */
/** Base URL for Stripe success/cancel/return links. APP_URL (operator
 * config) always wins. Host-header-derived origins are only used when the
 * origin is allowlisted — never reflect an arbitrary Host into payment
 * redirect URLs. Returns null when neither is available. */
export function billingBaseUrl(req) {
  const configured = appUrl();
  if (configured) return configured;
  const host = req.headers.host;
  if (!host) return null;
  const proto = (req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim() || 'https';
  const origin = `${proto}://${host}`;
  return isOriginAllowed(origin) ? origin : null;
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    if (req.method === 'GET') {
      const ctx = await requireWorkspace(req, { permission: 'billing:read' });
      const db = serviceDb();
      const [{ data: subscription }, { data: invoices }, { count: agentCount }, { count: seatCount }] = await Promise.all([
        db.from('subscriptions').select('*').eq('workspace_id', ctx.workspaceId).maybeSingle(),
        db.from('invoices').select('*').eq('workspace_id', ctx.workspaceId).order('created_at', { ascending: false }).limit(50),
        db.from('agents').select('id', { count: 'exact', head: true }).eq('workspace_id', ctx.workspaceId),
        db.from('workspace_members').select('user_id', { count: 'exact', head: true }).eq('workspace_id', ctx.workspaceId),
      ]);
      const used = subscription ? await messagesUsedInPeriod(db, ctx.workspaceId, subscription) : 0;
      const plan = PLANS[subscription?.plan_name || 'trial'] || PLANS.trial;
      const priceIds = stripePriceIds();
      return sendJson(res, 200, {
        subscription: subscription || { plan_name: 'trial', status: 'trialing' },
        invoices: invoices || [],
        plans: Object.values(PLANS).map((p) => ({ ...p, price_configured: p.key === 'trial' ? true : Boolean(priceIds[p.key] && !looksPlaceholder(priceIds[p.key])) })),
        billing_configured: isBillingConfigured(),
        usage: { ai_messages_used: used, included_messages: plan.includedMessages, remaining: Math.max(0, plan.includedMessages - used), agents: agentCount || 0, max_agents: plan.maxAgents, seats: seatCount || 0, max_seats: plan.maxSeats },
      });
    }

    if (req.method === 'POST') {
      const ctx = await requireWorkspace(req, { permission: 'billing:manage' });
      const body = await readBody(req);
      const base = billingBaseUrl(req);
      if (!base) throw new HttpError(503, 'billing_not_configured', 'We could not prepare the payment page because this site address is not set up yet. Please contact support.');
      if (body.action === 'portal') {
        const { data: sub } = await serviceDb().from('subscriptions').select('provider_customer_id').eq('workspace_id', ctx.workspaceId).maybeSingle();
        const session = await createPortalSession({ customerId: sub?.provider_customer_id, returnUrl: `${base}/?view=billing` });
        await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'billing.portal_opened' });
        return sendJson(res, 200, { url: session.url });
      }
      if (body.action === 'checkout') {
        const planKey = String(body.plan || '');
        if (!PLANS[planKey] || planKey === 'trial') throw badRequest('plan must be one of: starter, professional, business');
        const { data: workspace } = await serviceDb().from('workspaces').select('*').eq('id', ctx.workspaceId).single();
        const session = await createCheckoutSession({
          workspaceId: ctx.workspaceId, workspace, planKey,
          successUrl: `${base}/?view=billing&checkout=success`,
          cancelUrl: `${base}/?view=billing&checkout=cancelled`,
          customerEmail: ctx.user.email,
        });
        await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'billing.checkout_started', metadata: { plan: planKey } });
        return sendJson(res, 200, { url: session.url, session_id: session.id });
      }
      throw badRequest('Unknown action — use checkout or portal');
    }

    if (req.method === 'PUT' || req.method === 'DELETE') {
      return sendJson(res, 410, { error: { code: 'gone', message: 'Plans and invoice status cannot be changed from the browser. Use hosted checkout; subscription state is updated by verified payment-provider webhooks.' } });
    }
    return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Method not allowed' } });
  } catch (e) { sendError(res, e); }
}
