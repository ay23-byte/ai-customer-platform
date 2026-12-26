import { createHmac } from 'node:crypto';
import { defineConnector } from '../registry.js';
import { safeEqual } from '../credentials.js';
import { validateUrl, assertHostResolvesPublicly } from '../../ingest.js';
import { fetchJson, bearer } from './shared.js';
import { unsupportedError } from '../inbound.js';

// Slack connector (TASK 05.12): signing-secret verified Events API
// ingestion into the omnichannel inbox + outbound notifications via
// chat.postMessage (bot token) or an incoming-webhook URL. All provider
// shapes here follow Slack's documented Events API / Web API contracts;
// live verification needs a Slack app (operator-blocked, recorded).
export default defineConnector({
  type: 'slack',
  name: 'Slack',
  category: 'communication',
  description: 'Slack workspace messages ingested into the inbox (signed Events API) and outbound notifications via bot token or incoming webhook.',
  implemented: true,
  capabilities: ['signed-inbound', 'omnichannel-ingest', 'notifications'],
  requiredScopes: ['channels:history (read, via Events API subscription)', 'chat:write (bot token)'],
  configFields: ['signing_secret', 'bot_token', 'webhook_url', 'default_channel'],
  credentialFields: ['signing_secret', 'bot_token', 'webhook_url'],
  docs: 'docs/INTEGRATIONS_ARCHITECTURE.md',

  verifyIncoming({ rawBody, headers, credentials }) {
    const secret = credentials?.signing_secret;
    const ts = headers?.['x-slack-request-timestamp'];
    const sig = headers?.['x-slack-signature'];
    if (!secret || !ts || !sig) return false;
    const tsNum = Number(ts);
    if (!Number.isFinite(tsNum) || Math.abs(Math.floor(Date.now() / 1000) - tsNum) > 300) return false;
    const expected = `v0=${createHmac('sha256', String(secret)).update(`v0:${ts}:${rawBody}`).digest('hex')}`;
    return safeEqual(sig, expected);
  },

  handleIncoming({ body }) {
    if (!body || typeof body !== 'object') throw unsupportedError('empty Slack payload');
    if (body.type === 'url_verification') return { challenge: body.challenge };
    const evt = body.event;
    if (body.type !== 'event_callback' || !evt) {
      return { events: [{ externalEventId: body.event_id || `${body.type}:${Date.now()}`, eventType: body.type || 'unknown', unsupported: true }] };
    }
    const externalEventId = body.event_id || `slack:${evt.type}:${evt.ts || evt.event_ts || Date.now()}`;
    const isMessage = evt.type === 'message' && !evt.subtype;
    const isMention = evt.type === 'app_mention';
    if ((isMessage || isMention) && evt.channel && evt.text) {
      return {
        events: [{
          externalEventId,
          eventType: evt.type,
          message: {
            channel: 'slack',
            externalConversationId: `slack:${evt.channel}${evt.thread_ts ? `:${evt.thread_ts}` : ''}`,
            externalMessageId: `slack:${evt.channel}:${evt.ts || evt.event_ts}`,
            senderType: evt.bot_id ? 'system' : 'customer',
            senderExternalId: evt.user || evt.bot_id || null,
            text: String(evt.text),
          },
        }],
      };
    }
    // bot_message, message_changed, reactions, joins...: recorded, not ingested (honest v1 scope)
    return { events: [{ externalEventId, eventType: evt.type, unsupported: true }] };
  },

  async testConnection({ credentials, fetchImpl = fetch }) {
    if (credentials?.bot_token) {
      const r = await fetchJson(fetchImpl, 'https://slack.com/api/auth.test', { headers: { Authorization: bearer(credentials.bot_token) } });
      if (r.ok && r.json?.ok) return { ok: true, detail: `Slack bot authorized for workspace ${r.json.team || '(unknown)'}.` };
      return { ok: false, detail: `Slack auth.test failed (${r.status}): ${r.json?.error || 'unknown error'}` };
    }
    if (credentials?.webhook_url) {
      return { ok: true, detail: 'Incoming webhook URL configured (reachability is proven by the first notification, not probed blindly).' };
    }
    return { ok: false, detail: 'Configure bot_token or webhook_url (and signing_secret for inbound events).' };
  },

  async notify({ credentials, fetchImpl = fetch, lookup = undefined, text, channel }) {
    if (!text) return { ok: false, detail: 'text is required' };
    if (credentials?.bot_token) {
      const target = channel || credentials.default_channel;
      if (!target) return { ok: false, detail: 'channel is required for bot-token notifications' };
      const r = await fetchJson(fetchImpl, 'https://slack.com/api/chat.postMessage', {
        method: 'POST',
        headers: { Authorization: bearer(credentials.bot_token) },
        body: { channel: target, text: String(text).slice(0, 4000) },
      });
      if (r.ok && r.json?.ok) return { ok: true, detail: 'Slack message posted.', status: r.status };
      return { ok: false, detail: `Slack chat.postMessage failed (${r.status}): ${r.json?.error || 'unknown error'}`, status: r.status };
    }
    if (credentials?.webhook_url) {
      const url = validateUrl(credentials.webhook_url);
      await assertHostResolvesPublicly(url.hostname, lookup);
      const r = await fetchJson(fetchImpl, url.toString(), { method: 'POST', body: { text: String(text).slice(0, 4000) } });
      if (r.ok) return { ok: true, detail: 'Slack incoming webhook accepted the message.', status: r.status };
      return { ok: false, detail: `Slack webhook responded ${r.status}`, status: r.status };
    }
    return { ok: false, detail: 'No Slack credentials configured (bot_token or webhook_url).' };
  },
});
