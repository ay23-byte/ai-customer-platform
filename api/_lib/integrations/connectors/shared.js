import { htmlToText } from '../../ingest.js';
import { contentHash } from '../../ai/rag.js';
import { indexSourceVersioned } from '../../ai/indexing.js';

// Shared helpers for provider connectors (Phase 05 Batch D). Connectors
// stay thin: authenticated fetch, pagination, and mapping provider records
// into versioned knowledge sources via the Phase 04 indexing path (failed
// re-indexes preserve the previously valid version).

export async function fetchJson(fetchImpl, url, { headers = {}, method = 'GET', body = undefined } = {}) {
  const res = await fetchImpl(url, {
    method,
    headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15_000),
    redirect: 'error',
  });
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  return { status: res.status, ok: res.ok, json, headers: res.headers };
}

export const basicAuth = (user, pass) => `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
export const bearer = (token) => `Bearer ${token}`;

export function stripHtml(html) {
  if (!html) return '';
  return htmlToText(String(html)).replace(/\s+\n/g, '\n').trim();
}

export function originOf(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.origin;
  } catch { return null; }
}

/**
 * Upsert one external record as a knowledge source.
 * Identity: (workspace, connector, external_id) in metadata.
 * Unchanged content (same hash) is a no-op ('skipped'); changed content
 * re-indexes at the next version through the Phase 04 versioned path.
 * Returns 'created' | 'updated' | 'skipped'.
 */
export async function upsertKnowledgeFromExternal(db, { workspaceId, connector, externalId, title, text, sourceUrl = '', category = 'Imported', meta = {} }) {
  const cleanText = String(text || '').trim();
  if (!cleanText) return 'skipped';
  const hash = contentHash(cleanText);
  const { data: existing } = await db.from('knowledge_sources').select('*')
    .eq('workspace_id', workspaceId)
    .eq('metadata->>connector', connector)
    .eq('metadata->>external_id', String(externalId))
    .maybeSingle();
  if (existing) {
    if (existing.content_hash === hash) return 'skipped';
    await indexSourceVersioned(db, existing, cleanText, { docVersion: Number(existing.version || 1) + 1 });
    return 'updated';
  }
  const { data: source, error } = await db.from('knowledge_sources').insert({
    workspace_id: workspaceId,
    title: String(title || 'Untitled').slice(0, 300),
    type: 'document',
    category,
    content: cleanText.slice(0, 200_000),
    source_url: sourceUrl || '',
    status: 'processing',
    is_active: true,
    content_hash: hash,
    version: 1,
    views: 0,
    metadata: { connector, external_id: String(externalId), ...meta },
  }).select().single();
  if (error) throw error;
  await indexSourceVersioned(db, source, cleanText, { docVersion: 1 });
  return 'created';
}
