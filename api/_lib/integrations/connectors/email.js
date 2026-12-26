import { defineConnector } from '../registry.js';
import { queueEmail, processEmailQueue, resolveTransport } from '../email.js';

// Email connector (TASK 05.8): wraps the template queue behind the
// connector contract. The shipped transport is `mock` — it records mail
// instead of sending it. A live provider transport can be registered by
// an operator with verified credentials; until then the dashboard status
// stays honestly unverified and test mail is clearly labelled as mock.
export default defineConnector({
  type: 'email',
  name: 'Email',
  category: 'communication',
  description: 'Templated transactional email with a durable delivery queue, bounded retries and per-message status. Mock transport until a live provider is verified.',
  implemented: true,
  capabilities: ['templates', 'delivery-queue', 'retries', 'mock-transport'],
  requiredScopes: [],
  configFields: ['from_name', 'transport'],
  credentialFields: [],
  docs: 'docs/INTEGRATIONS_ARCHITECTURE.md',
  async testConnection({ credentials }) {
    let transport;
    try { transport = resolveTransport(credentials?.transport || null); }
    catch (e) { return { ok: false, detail: e.message }; }
    const r = await transport.testConnection();
    return {
      ok: r.ok === true,
      detail: transport.name === 'mock'
        ? 'Mock transport reachable — messages are recorded, not delivered. Configure a verified provider transport to send real mail.'
        : r.detail,
    };
  },
  async notify({ db, workspaceId, credentials, template = 'test_email', to, vars = {}, dedupeKey }) {
    const transport = resolveTransport(credentials?.transport || null);
    const queued = await queueEmail(db, { workspaceId, template, to, vars, dedupeKey });
    await processEmailQueue(db, { transport, limit: 10 });
    return { ok: !queued.deduped, detail: queued.deduped ? 'duplicate suppressed' : `queued via ${transport.name} transport`, transport: transport.name };
  },
});
