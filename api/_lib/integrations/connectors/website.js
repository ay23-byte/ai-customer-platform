import { defineConnector } from '../registry.js';

// Website widget connector descriptor (TASK 05.7). The implementation spans
// api/widget.js (scoped public config), api/widget-chat.js (chat) and
// public/widget.js (embed). Connection test = the widget configuration
// exists and resolves for this workspace.
export default defineConnector({
  type: 'website',
  name: 'Website widget',
  category: 'communication',
  description: 'Embeddable JavaScript chat widget with scoped public key, domain allowlist and streaming responses.',
  implemented: true,
  capabilities: ['chat-widget', 'streaming', 'human-escalation', 'domain-allowlist', 'branding'],
  requiredScopes: [],
  configFields: ['public_key', 'allowed_domains', 'primary_color', 'welcome_message', 'suggested_questions', 'launcher_position', 'enabled'],
  docs: 'docs/WIDGET_INSTALLATION_GUIDE.md',
  async testConnection({ db, workspaceId }) {
    const { data } = await db.from('widget_configurations').select('id, enabled').eq('workspace_id', workspaceId).maybeSingle();
    if (!data) return { ok: false, detail: 'No widget configuration exists for this workspace yet.' };
    return { ok: true, detail: data.enabled === false ? 'Widget configured but disabled by operator.' : 'Widget configuration resolves.' };
  },
});
