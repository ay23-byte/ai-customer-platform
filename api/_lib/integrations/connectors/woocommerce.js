import { defineConnector } from '../registry.js';
import { fetchJson, basicAuth, stripHtml, originOf, upsertKnowledgeFromExternal } from './shared.js';

// WooCommerce read/support connector (TASK 05.11): product catalog via the
// WooCommerce REST API v3 (Basic-auth API keys) synced into knowledge.
// Read-only. Live use needs store API keys (operator-blocked).
function baseOf(config = {}, credentials = {}) {
  return originOf(config.store_url || credentials.store_url || '');
}

function productText(p) {
  const lines = [];
  if (p.name) lines.push(String(p.name));
  const meta = [p.sku ? `SKU ${p.sku}` : null, p.price ? `$${p.price}` : null, p.stock_status ? `Availability: ${p.stock_status}` : null]
    .filter(Boolean).join(' · ');
  if (meta) lines.push(meta);
  const desc = stripHtml(p.short_description) || stripHtml(p.description);
  if (desc) lines.push(desc);
  if (Array.isArray(p.attributes) && p.attributes.length) {
    for (const a of p.attributes.slice(0, 10)) {
      const opts = Array.isArray(a.options) ? a.options.join(', ') : '';
      if (a.name && opts) lines.push(`${a.name}: ${opts}`);
    }
  }
  return lines.join('\n\n');
}

export default defineConnector({
  type: 'woocommerce',
  name: 'WooCommerce',
  category: 'commerce',
  description: 'Read-only WooCommerce connector: product catalog synced into the knowledge base. Requires WooCommerce REST API keys (read).',
  implemented: true,
  capabilities: ['product-sync', 'knowledge-import', 'connection-test'],
  requiredScopes: ['read (WooCommerce REST API keys)'],
  configFields: ['store_url'],
  credentialFields: ['consumer_key', 'consumer_secret'],
  docs: 'docs/INTEGRATIONS_ARCHITECTURE.md',

  async testConnection({ connection, credentials, fetchImpl = fetch }) {
    const base = baseOf(connection?.config || {}, credentials || {});
    if (!base) return { ok: false, detail: 'Set config.store_url to your store origin (https://…).' };
    if (!credentials?.consumer_key || !credentials?.consumer_secret) return { ok: false, detail: 'Set credentials.consumer_key and credentials.consumer_secret.' };
    const r = await fetchJson(fetchImpl, `${base}/wp-json/wc/v3/products?per_page=1`, {
      headers: { Authorization: basicAuth(credentials.consumer_key, credentials.consumer_secret) },
    });
    if (r.ok) return { ok: true, detail: 'WooCommerce API reachable with the configured keys.' };
    return { ok: false, detail: `WooCommerce API responded ${r.status} — check keys and that the REST API is enabled.` };
  },

  async syncPage({ connection, credentials, cursor, fetchImpl = fetch }) {
    const base = baseOf(connection?.config || {}, credentials || {});
    if (!base) throw new Error('WooCommerce store_url is not configured');
    if (!credentials?.consumer_key || !credentials?.consumer_secret) throw new Error('WooCommerce API keys are not configured');
    const page = Number(cursor?.page || 1);
    const r = await fetchJson(fetchImpl, `${base}/wp-json/wc/v3/products?per_page=50&page=${page}`, {
      headers: { Authorization: basicAuth(credentials.consumer_key, credentials.consumer_secret) },
    });
    if (!r.ok) throw new Error(`WooCommerce products request failed (${r.status})`);
    const items = Array.isArray(r.json) ? r.json : [];
    return { items, nextCursor: items.length === 50 ? { page: page + 1 } : null };
  },

  async applyItem({ db, workspaceId, item }) {
    return upsertKnowledgeFromExternal(db, {
      workspaceId, connector: 'woocommerce', externalId: item.id,
      title: item.name || 'WooCommerce product',
      text: productText(item),
      sourceUrl: item.permalink || '',
      category: 'Products',
      meta: { woocommerce_product_id: item.id, sku: item.sku || null },
    });
  },
});
