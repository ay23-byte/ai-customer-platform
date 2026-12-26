import { defineConnector } from '../registry.js';
import { fetchJson, stripHtml, upsertKnowledgeFromExternal } from './shared.js';

// Shopify read/support connector (TASK 05.9): Admin API product catalog is
// synced into the knowledge base (product help content for the AI agent).
// Read-only: no order mutations, no writes back to Shopify. Live use
// requires a custom-app access token from the store (operator-blocked).
const DEFAULT_VERSION = '2024-10';

function shopifyHost(config = {}, credentials = {}) {
  const raw = String(config.store_domain || credentials.store_domain || credentials.shop || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!raw) return null;
  const host = raw.includes('.') ? raw : `${raw}.myshopify.com`;
  return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(host) ? host : null;
}

function apiBase(config, credentials) {
  const host = shopifyHost(config, credentials);
  if (!host) return null;
  const version = String(config.api_version || credentials.api_version || DEFAULT_VERSION);
  return `https://${host}/admin/api/${version}`;
}

function productText(p) {
  const lines = [];
  if (p.title) lines.push(String(p.title));
  const meta = [p.vendor, p.product_type].filter(Boolean).join(' · ');
  if (meta) lines.push(meta);
  const body = stripHtml(p.body_html);
  if (body) lines.push(body);
  const variants = Array.isArray(p.variants) ? p.variants.slice(0, 20) : [];
  for (const v of variants) {
    const parts = [v.title && v.title !== 'Default Title' ? v.title : null, v.sku ? `SKU ${v.sku}` : null, v.price ? `$${v.price}` : null]
      .filter(Boolean).join(' — ');
    if (parts) lines.push(parts);
  }
  if (p.tags) lines.push(`Tags: ${String(p.tags)}`);
  return lines.join('\n\n');
}

export default defineConnector({
  type: 'shopify',
  name: 'Shopify',
  category: 'commerce',
  description: 'Read-only Shopify connector: product catalog synced into the knowledge base for support answers. Requires a custom-app Admin API token.',
  implemented: true,
  capabilities: ['product-sync', 'knowledge-import', 'connection-test'],
  requiredScopes: ['read_products'],
  configFields: ['store_domain', 'api_version'],
  credentialFields: ['access_token'],
  docs: 'docs/INTEGRATIONS_ARCHITECTURE.md',

  async testConnection({ connection, credentials, fetchImpl = fetch }) {
    const base = apiBase(connection?.config || {}, credentials || {});
    if (!base) return { ok: false, detail: 'Set config.store_domain to your *.myshopify.com domain.' };
    if (!credentials?.access_token) return { ok: false, detail: 'Set credentials.access_token (custom-app Admin API token).' };
    const r = await fetchJson(fetchImpl, `${base}/shop.json`, { headers: { 'X-Shopify-Access-Token': credentials.access_token } });
    if (r.ok) return { ok: true, detail: `Connected to Shopify store ${r.json?.shop?.name || '(verified)'}.` };
    return { ok: false, detail: `Shopify shop.json responded ${r.status} — check the token and store domain.` };
  },

  async syncPage({ connection, credentials, cursor, fetchImpl = fetch }) {
    const base = apiBase(connection?.config || {}, credentials || {});
    if (!base) throw new Error('Shopify store_domain is not configured');
    if (!credentials?.access_token) throw new Error('Shopify access_token is not configured');
    const page = Number(cursor?.page || 1);
    const r = await fetchJson(fetchImpl, `${base}/products.json?limit=250&page=${page}`, {
      headers: { 'X-Shopify-Access-Token': credentials.access_token },
    });
    if (!r.ok) throw new Error(`Shopify products request failed (${r.status})`);
    const items = Array.isArray(r.json?.products) ? r.json.products : [];
    return { items, nextCursor: items.length === 250 ? { page: page + 1 } : null };
  },

  async applyItem({ db, workspaceId, item }) {
    return upsertKnowledgeFromExternal(db, {
      workspaceId, connector: 'shopify', externalId: item.id,
      title: item.title || 'Shopify product',
      text: productText(item),
      sourceUrl: item.handle ? undefined : '',
      category: 'Products',
      meta: { shopify_product_id: item.id, handle: item.handle || null, vendor: item.vendor || null },
    });
  },
});
