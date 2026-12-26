import { createHmac } from 'node:crypto';
import { defineConnector } from '../registry.js';
import { safeEqual } from '../credentials.js';
import { fetchJson, bearer } from './shared.js';
import { unsupportedError } from '../inbound.js';

// WhatsApp Business connector (TASK 05.13) — Meta Cloud API architecture.
// Inbound: signed webhooks (X-Hub-Signature-256) + hub verification
// handshake; messages normalize into the omnichannel inbox.
// Outbound: notify() sends ONLY to numbers with explicit opt-in, and only
// when the caller asserts it (optedIn: true) — there is deliberately no
// broadcast path and no automatic messaging from this codebase.
// Live operation needs Meta app review + a registered sender number
// (operator-blocked; recorded as such, never faked).
const DEFAULT_GRAPH_VERSION = 'v21.0';

function graphBase(credentials = {}) {
  const version = String(credentials.graph_version || DEFAULT_GRAPH_VERSION);
  return `https://graph.facebook.com/${version}`;
}

export default defineConnector({
  type: 'whatsapp',
  name: 'WhatsApp Business',
  category: 'communication',
  description: 'WhatsApp Cloud API: opt-in-only messaging with signed inbound webhooks normalized into the inbox. Requires Meta app approval and a registered sender number.',
  implemented: true,
  capabilities: ['signed-inbound', 'omnichannel-ingest', 'opt-in-messaging', 'hub-verification'],
  requiredScopes: ['whatsapp_business_messaging', 'whatsapp_business_management'],
  configFields: ['phone_number_id', 'verify_token'],
  credentialFields: ['access_token', 'app_secret'],
  docs: 'docs/INTEGRATIONS_ARCHITECTURE.md',

  verifyIncoming({ rawBody, headers, credentials }) {
    const secret = credentials?.app_secret;
    const sig = headers?.['x-hub-signature-256'];
    if (!secret || !sig) return false;
    const expected = `sha256=${createHmac('sha256', String(secret)).update(rawBody).digest('hex')}`;
    return safeEqual(sig, expected);
  },

  // GET hub handshake: Meta sends hub.mode/hub.verify_token/hub.challenge.
  verifySetup({ query = {}, credentials }) {
    const mode = query.get?.('hub.mode') || query['hub.mode'];
    const token = query.get?.('hub.verify_token') || query['hub.verify_token'];
    const challenge = query.get?.('hub.challenge') || query['hub.challenge'];
    if (mode === 'subscribe' && token && credentials?.verify_token && token === credentials.verify_token) {
      return challenge || '';
    }
    return null;
  },

  handleIncoming({ body }) {
    if (!body || !Array.isArray(body.entry)) throw unsupportedError('payload is not a WhatsApp webhook');
    const events = [];
    for (const entry of body.entry) {
      for (const change of entry.changes || []) {
        const value = change.value || {};
        for (const msg of value.messages || []) {
          const text = msg.text?.body;
          if (msg.type !== 'text' || !text) {
            events.push({ externalEventId: `wa:${msg.id}`, eventType: `message.${msg.type || 'unsupported'}`, unsupported: true });
            continue;
          }
          events.push({
            externalEventId: `wa:${msg.id}`,
            eventType: 'message.received',
            message: {
              channel: 'whatsapp',
              externalConversationId: `whatsapp:${msg.from}`,
              externalMessageId: `whatsapp:${msg.id}`,
              senderType: 'customer',
              senderExternalId: msg.from,
              senderName: value.contacts?.[0]?.profile?.name || null,
              text: String(text),
            },
          });
        }
        for (const st of value.statuses || []) {
          // Delivery/read receipts are recorded (deduped) but not ingested v1.
          events.push({
            externalEventId: `wa-status:${st.id}:${st.status}:${st.timestamp}`,
            eventType: 'message.status',
            unsupported: true,
          });
        }
      }
    }
    return { events };
  },

  async testConnection({ credentials, fetchImpl = fetch }) {
    const missing = ['phone_number_id', 'access_token', 'app_secret', 'verify_token'].filter((k) => !credentials?.[k]);
    if (missing.length) return { ok: false, detail: `Missing WhatsApp credentials: ${missing.join(', ')} (live verification also needs Meta app approval).` };
    const r = await fetchJson(fetchImpl, `${graphBase(credentials)}/${encodeURIComponent(credentials.phone_number_id)}`, {
      headers: { Authorization: bearer(credentials.access_token) },
    });
    if (r.ok) return { ok: true, detail: `Meta accepted the token for sender ${r.json?.display_phone_number || r.json?.name || credentials.phone_number_id}.` };
    return { ok: false, detail: `Meta Graph API responded ${r.status} — verify token permissions and app approval state.` };
  },

  async notify({ credentials, fetchImpl = fetch, to, text, optedIn = false }) {
    // Hard compliance gate: no opt-in assertion, no send. Ever.
    if (optedIn !== true) return { ok: false, detail: 'WhatsApp requires explicit user opt-in (optedIn: true) before any message.' };
    if (!to || !text) return { ok: false, detail: 'to and text are required' };
    const digits = String(to).replace(/^\+/, '').replace(/\D/g, '');
    if (!/^\d{8,15}$/.test(digits)) return { ok: false, detail: 'to must be an international-format phone number' };
    if (!credentials?.phone_number_id || !credentials?.access_token) return { ok: false, detail: 'WhatsApp sender credentials are not configured.' };
    const r = await fetchJson(fetchImpl, `${graphBase(credentials)}/${encodeURIComponent(credentials.phone_number_id)}/messages`, {
      method: 'POST',
      headers: { Authorization: bearer(credentials.access_token) },
      body: { messaging_product: 'whatsapp', recipient_type: 'individual', to: digits, type: 'text', text: { body: String(text).slice(0, 4096) } },
    });
    if (r.ok) return { ok: true, detail: 'WhatsApp message accepted by Meta.', status: r.status };
    return { ok: false, detail: `Meta send failed (${r.status}): ${r.json?.error?.message || 'unknown error'}`, status: r.status };
  },
});
