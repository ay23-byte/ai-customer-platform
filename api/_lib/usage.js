import { HttpError } from './http.js';
import { getPlan } from './billing.js';

/** Record a usage event (source of truth for metering & cost analytics).
 * Uses the service client: clients must never be able to forge usage. */
export async function recordUsage(db, { workspaceId, type, quantity = 1, agentId = null, conversationId = null, promptTokens = null, completionTokens = null, estimatedCostUsd = null, metadata = {} }) {
  const { error } = await db.from('usage_events').insert({
    workspace_id: workspaceId, type, quantity, agent_id: agentId, conversation_id: conversationId,
    prompt_tokens: promptTokens, completion_tokens: completionTokens,
    estimated_cost_usd: estimatedCostUsd, metadata,
  });
  if (error) console.warn('[usage] failed to record usage event', error.message);
}

export async function periodStartFor(subscription) {
  return subscription?.current_period_start || subscription?.created_at || new Date(0).toISOString();
}

/** Count AI messages used in the current subscription period. */
export async function messagesUsedInPeriod(db, workspaceId, subscription) {
  const since = await periodStartFor(subscription);
  const { count, error } = await db.from('usage_events')
    .select('id', { count: 'exact', head: true })
    .eq('workspace_id', workspaceId).eq('type', 'ai_message').gte('created_at', since);
  if (error) return 0;
  return count || 0;
}

/** Hard server-side enforcement: reject new AI usage once the plan's
 * included allowance is exhausted (overage policy: block + upgrade prompt;
 * see docs/BILLING_GUIDE.md). */
export async function assertAiAllowance(db, workspace, subscription) {
  const plan = getPlan(subscription?.plan_name || 'trial');
  const used = await messagesUsedInPeriod(db, workspace.id, subscription);
  const subActive = ['trialing', 'active', 'past_due'].includes(subscription?.status || 'trialing');
  if (!subActive) throw new HttpError(402, 'subscription_inactive', 'Subscription is not active — renew or choose a plan to continue');
  if (used >= plan.includedMessages) {
    throw new HttpError(402, 'usage_limit_exceeded', `Monthly AI message limit reached (${plan.includedMessages} on ${plan.name}). Upgrade to continue.`, { plan: plan.key, used, limit: plan.includedMessages });
  }
  return { used, limit: plan.includedMessages, remaining: plan.includedMessages - used, plan };
}
