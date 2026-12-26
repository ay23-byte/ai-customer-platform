import { nextAttemptAt, nextAttemptStatus } from './retry.js';
import { logAiEvent } from '../ai/observability.js';

// Provider-independent email (TASK 05.8): templates + durable delivery
// ledger + bounded retries behind a transport interface. The shipped
// transport is `mock` (records messages, never touches the network) —
// live provider verification is BLOCKED on operator credentials and is
// recorded as such; swapping in a real SPP/SMTP transport changes only
// resolveTransport(), never callers.

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function interpolate(template, vars, { html = false } = {}) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, k) => {
    const v = vars?.[k] ?? '';
    return html ? escapeHtml(v) : String(v);
  });
}

// Each template: subject/text/html with {{var}} slots. HTML always escapes.
export const EMAIL_TEMPLATES = {
  test_email: {
    subject: 'ResolveAI test email',
    text: 'This is a test email from your ResolveAI workspace integration. Delivery pipeline OK.',
    html: '<p>This is a test email from your ResolveAI workspace integration. Delivery pipeline OK.</p>',
  },
  ticket_created: {
    subject: 'Ticket created: {{title}}',
    text: 'A support ticket was created.\n\n{{title}}\n\n{{description}}\n\nReference: {{ticket_id}}',
    html: '<p>A support ticket was created.</p><p><strong>{{title}}</strong></p><p>{{description}}</p><p>Reference: {{ticket_id}}</p>',
  },
  ticket_updated: {
    subject: 'Ticket update: {{title}}',
    text: 'Your ticket "{{title}}" was updated.\n\nStatus: {{status}}\n\nReference: {{ticket_id}}',
    html: '<p>Your ticket <strong>{{title}}</strong> was updated.</p><p>Status: {{status}}</p><p>Reference: {{ticket_id}}</p>',
  },
  escalation_notice: {
    subject: 'Conversation escalated to human support',
    text: 'A customer conversation was escalated for human follow-up.\n\nSubject: {{subject}}\nConversation: {{conversation_id}}',
    html: '<p>A customer conversation was escalated for human follow-up.</p><p>Subject: {{subject}}</p><p>Conversation: {{conversation_id}}</p>',
  },
  weekly_summary: {
    subject: 'Your ResolveAI weekly summary',
    text: 'Conversations this week: {{conversations_total}}\nResolved: {{conversations_resolved}}\nOpen tickets: {{tickets_open}}',
    html: '<p>Conversations this week: {{conversations_total}}<br>Resolved: {{conversations_resolved}}<br>Open tickets: {{tickets_open}}</p>',
  },
};

export function renderTemplate(template, vars = {}) {
  const def = EMAIL_TEMPLATES[template];
  if (!def) throw new Error(`unknown email template: ${template}`);
  return {
    subject: interpolate(def.subject, vars),
    text: interpolate(def.text, vars),
    html: interpolate(def.html, vars, { html: true }),
  };
}

/** Mock transport: records every message in memory; used in dev/tests and
 * until a live provider is verified. Never sends real mail. */
export function createMockTransport() {
  const sent = [];
  return {
    name: 'mock',
    sent,
    async send({ to, subject, text, html }) {
      const id = `mock-${sent.length + 1}`;
      sent.push({ id, to, subject, text, html, at: new Date().toISOString() });
      return { id };
    },
    async testConnection() { return { ok: true, detail: 'Mock transport reachable (no real mail is sent).' }; },
  };
}

export function resolveTransport(name = null, env = process.env) {
  const chosen = (name || env.EMAIL_TRANSPORT || 'mock').toLowerCase();
  if (chosen === 'mock') return createMockTransport();
  // Live transports are added only with verified provider credentials;
  // fail loudly instead of silently dropping mail.
  const err = new Error(`email transport "${chosen}" is not configured on this server`);
  err.code = 'transport_not_configured';
  throw err;
}

const sanitizeError = (e) => String(e?.message || e || 'send failed').replace(/\s+/g, ' ').slice(0, 300);

/** Queue an email (idempotent on workspace+dedupe_key). */
export async function queueEmail(db, { workspaceId, template, to, vars = {}, dedupeKey }) {
  const rendered = renderTemplate(template, vars);
  const key = dedupeKey || `${template}:${to}:${rendered.subject}`;
  const { data, error } = await db.from('email_deliveries').insert({
    workspace_id: workspaceId, template, recipient: to, subject: rendered.subject,
    body_text: rendered.text.slice(0, 20000), body_html: rendered.html.slice(0, 20000),
    dedupe_key: key, status: 'queued',
  }).select().maybeSingle();
  if (error) {
    if (error.code === '23505' || /duplicate|unique/i.test(error.message || '')) return { ok: true, deduped: true, delivery: null, rendered };
    throw error;
  }
  return { ok: true, deduped: false, delivery: data, rendered };
}

/** Attempt due queued/failed email deliveries with bounded retries. */
export async function processEmailQueue(db, { transport, limit = 20, now = Date.now() } = {}) {
  const { data: rows, error } = await db.from('email_deliveries')
    .select('*')
    .in('status', ['queued', 'failed'])
    .lte('next_attempt_at', new Date(now).toISOString())
    .order('next_attempt_at', { ascending: true })
    .limit(limit);
  if (error) throw error;
  const counts = { attempted: 0, sent: 0, failed: 0, dead: 0 };
  for (const row of rows || []) {
    counts.attempted++;
    const attempts = (row.attempts || 0) + 1;
    try {
      // Bodies were rendered (and escaped) at queue time and stored in the
      // ledger; fall back to a minimal re-render for legacy rows.
      const rendered = (row.body_text || row.body_html)
        ? { text: row.body_text || '', html: row.body_html || '' }
        : (EMAIL_TEMPLATES[row.template] ? renderTemplate(row.template, {}) : { text: '', html: '' });
      const result = await transport.send({
        to: row.recipient, subject: row.subject || rendered.subject, text: rendered.text, html: rendered.html,
      });
      await db.from('email_deliveries').update({
        status: 'sent', attempts, error: null, transport: transport.name || 'mock',
        sent_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }).eq('id', row.id);
      counts.sent++;
      void result;
    } catch (e) {
      const status = nextAttemptStatus(attempts) === 'dead' ? 'dead' : 'failed';
      await db.from('email_deliveries').update({
        status, attempts, error: sanitizeError(e),
        ...(status === 'failed' ? { next_attempt_at: nextAttemptAt(attempts, { now }) } : {}),
        updated_at: new Date().toISOString(),
      }).eq('id', row.id);
      if (status === 'dead') counts.dead++; else counts.failed++;
      logAiEvent('email_delivery_failed', { delivery_id: row.id, template: row.template, detail: sanitizeError(e) });
    }
  }
  return counts;
}
