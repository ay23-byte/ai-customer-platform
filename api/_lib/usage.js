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

/** Atomically reserve one AI-message slot before generation (Phase 04 /
 * TASK 04.17). Uses the reserve_ai_message RPC (per-workspace advisory lock)
 * so concurrent turns cannot overshoot the plan limit. Falls back to the
 * count-based check when the RPC is unavailable (pre-0009 database) — that
 * path keeps the old race window and is logged; apply migration 0009.
 * Returns { eventId|null, used, limit, remaining, plan, reserved }. */
export async function reserveAiMessage(db, workspace, subscription) {
  const plan = getPlan(subscription?.plan_name || 'trial');
  const subActive = ['trialing', 'active', 'past_due'].includes(subscription?.status || 'trialing');
  if (!subActive) throw new HttpError(402, 'subscription_inactive', 'Subscription is not active — renew or choose a plan to continue');
  const since = await periodStartFor(subscription);
  const { data, error } = await db.rpc('reserve_ai_message', {
    p_workspace_id: workspace.id, p_period_start: since, p_limit: plan.includedMessages,
    p_metadata: { source: 'chat-reservation' },
  });
  if (!error && Array.isArray(data) && data.length) {
    return { eventId: data[0].event_id, used: data[0].used, limit: plan.includedMessages, remaining: data[0].remaining, plan, reserved: true };
  }
  if (!error && Array.isArray(data) && !data.length) {
    throw new HttpError(402, 'usage_limit_exceeded', `Monthly AI message limit reached (${plan.includedMessages} on ${plan.name}). Upgrade to continue.`, { plan: plan.key, used: plan.includedMessages, limit: plan.includedMessages });
  }
  console.warn('[usage] reserve_ai_message RPC unavailable, falling back to count-based allowance check (apply migration 0009):', error?.message);
  const a = await assertAiAllowance(db, workspace, subscription);
  return { ...a, reserved: false, eventId: null };
}

/** Settle a reservation with measured/estimated token data after generation.
 * Without a reservation (fallback path) records a fresh ai_message event. */
export async function settleAiReservation(db, { eventId, workspaceId, promptTokens = null, completionTokens = null, estimatedCostUsd = null, metadata = {} }) {
  if (!eventId) {
    return recordUsage(db, { workspaceId, type: 'ai_message', promptTokens, completionTokens, estimatedCostUsd, metadata });
  }
  const { error } = await db.from('usage_events').update({
    prompt_tokens: promptTokens, completion_tokens: completionTokens,
    estimated_cost_usd: estimatedCostUsd,
    metadata: { ...metadata, reserved: true, settled: true },
  }).eq('id', eventId).eq('workspace_id', workspaceId);
  if (error) console.warn('[usage] failed to settle AI reservation', error.message);
}

/** Release a reservation after a failed provider call: the slot converts to
 * an ai_error event (visible in metering, but does not consume allowance). */
export async function releaseAiReservation(db, { eventId, workspaceId, reason = 'provider_error', category = null }) {
  if (!eventId) return;
  const { error } = await db.from('usage_events').update({
    type: 'ai_error',
    metadata: { reserved: true, released: true, reason, category },
  }).eq('id', eventId).eq('workspace_id', workspaceId);
  if (error) console.warn('[usage] failed to release AI reservation', error.message);
}

/** Hard server-side enforcement: reject new AI usage once the plan's
 * included allowance is exhausted (overage policy: block + upgrade prompt;
 * see docs/BILLING_GUIDE.md). Kept as the pre-0009 fallback and for
 * read-only allowance reporting. */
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
