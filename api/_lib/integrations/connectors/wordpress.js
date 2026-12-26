import { defineConnector } from '../registry.js';
import { fetchJson, basicAuth, stripHtml, originOf, upsertKnowledgeFromExternal } from './shared.js';

// WordPress connector (TASK 05.10): two halves —
// 1) this connector syncs published posts into the knowledge base via the
//    WP REST API (Application Passwords, Basic auth);
// 2) the embeddable plugin in integrations/wordpress/ puts the chat widget
//    on WP sites with one public key (no WP credentials involved).
function baseOf(config = {}, credentials = {}) {
  return originOf(config.site_url || credentials.site_url || '');
}

function postText(p) {
  const title = p.title?.rendered ? stripHtml(p.title.rendered) : '';
  const body = stripHtml(p.content?.rendered || '');
  return [title, body].filter(Boolean).join('\n\n');
}

export default defineConnector({
  type: 'wordpress',
  name: 'WordPress',
  category: 'content',
  description: 'WordPress integration: posts synced into the knowledge base via REST API, plus the ResolveAI widget plugin for embedding chat on WordPress sites.',
  implemented: true,
  capabilities: ['post-sync', 'knowledge-import', 'widget-plugin', 'connection-test'],
  requiredScopes: ['Application Password (read)'],
  configFields: ['site_url'],
  credentialFields: ['username', 'app_password'],
  docs: 'docs/WIDGET_INSTALLATION_GUIDE.md',

  async testConnection({ connection, credentials, fetchImpl = fetch }) {
    const base = baseOf(connection?.config || {}, credentials || {});
    if (!base) return { ok: false, detail: 'Set config.site_url to your WordPress origin (https://…).' };
    if (!credentials?.username || !credentials?.app_password) return { ok: false, detail: 'Set credentials.username and credentials.app_password (WP Application Password).' };
    const r = await fetchJson(fetchImpl, `${base}/wp-json/wp/v2/users/me`, {
      headers: { Authorization: basicAuth(credentials.username, credentials.app_password) },
    });
    if (r.ok) return { ok: true, detail: `Authenticated as WordPress user ${r.json?.name || r.json?.slug || '(verified)'}.` };
    return { ok: false, detail: `WordPress /users/me responded ${r.status} — check the Application Password and REST API availability.` };
  },

  async syncPage({ connection, credentials, cursor, fetchImpl = fetch }) {
    const base = baseOf(connection?.config || {}, credentials || {});
    if (!base) throw new Error('WordPress site_url is not configured');
    if (!credentials?.username || !credentials?.app_password) throw new Error('WordPress credentials are not configured');
    const page = Number(cursor?.page || 1);
    const r = await fetchJson(fetchImpl, `${base}/wp-json/wp/v2/posts?per_page=50&page=${page}&_fields=id,title,content,link,modified`, {
      headers: { Authorization: basicAuth(credentials.username, credentials.app_password) },
    });
    if (!r.ok) throw new Error(`WordPress posts request failed (${r.status})`);
    const items = Array.isArray(r.json) ? r.json : [];
    return { items, nextCursor: items.length === 50 ? { page: page + 1 } : null };
  },

  async applyItem({ db, workspaceId, item }) {
    return upsertKnowledgeFromExternal(db, {
      workspaceId, connector: 'wordpress', externalId: item.id,
      title: stripHtml(item.title?.rendered || '') || 'WordPress post',
      text: postText(item),
      sourceUrl: item.link || '',
      category: 'Blog',
      meta: { wordpress_post_id: item.id, modified: item.modified || null },
    });
  },
});
