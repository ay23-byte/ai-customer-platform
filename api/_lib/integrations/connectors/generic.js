import { defineConnector } from '../registry.js';
import { verifyWebhookSignature } from '../delivery.js';
import { normalizeExternalMessage } from '../omnichannel.js';
import { unsupportedError } from '../inbound.js';

// Generic signed inbound connector (TASK 05.6): any system that can HMAC
// sign with the shared secret can push normalized omnichannel messages.
// Payload: { events: [{ id, type, message?: {channel,
// externalConversationId, externalMessageId, senderType, text, ...} }] }
export default defineConnector({
  type: 'generic',
  name: 'Generic inbound webhook',
  category: 'communication',
  description: 'Signed inbound events from custom systems, normalized into the unified omnichannel inbox.',
  implemented: true,
  capabilities: ['signed-inbound', 'omnichannel-ingest', 'dedupe'],
  requiredScopes: [],
  configFields: ['secret'],
  credentialFields: ['secret'],
  docs: 'docs/INTEGRATIONS_ARCHITECTURE.md',
  verifyIncoming({ rawBody, headers, credentials }) {
    const secret = credentials?.secret;
    if (!secret) return false;
    return verifyWebhookSignature(secret, headers?.['x-resolveai-signature'] || headers?.['X-ResolveAI-Signature'], rawBody);
  },
  handleIncoming({ body }) {
    if (!body || !Array.isArray(body.events)) throw unsupportedError('payload must contain an events array');
    return {
      events: body.events.map((evt) => {
        const base = { externalEventId: evt?.id || evt?.external_event_id, eventType: evt?.type || null };
        if (!base.externalEventId) throw unsupportedError('event id required');
        if (evt?.message) {
          return { ...base, message: normalizeExternalMessage(evt.message) };
        }
        return { ...base, unsupported: true };
      }),
    };
  },
  async testConnection({ credentials }) {
    if (!credentials?.secret) return { ok: false, detail: 'Set credentials.secret (the shared HMAC signing secret) first.' };
    return { ok: true, detail: 'Generic inbound secret present; signatures verified against it.' };
  },
});
