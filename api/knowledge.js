import { handleCors, sendJson, sendError, readBody, pagination, queryOf, badRequest, notFound } from './_lib/http.js';
import { requireWorkspace } from './_lib/auth.js';
import { serviceDb } from './_lib/db.js';
import { reqString, optString, optEnum, optBool, reqUuid, sanitizeSearch } from './_lib/validate.js';
import { chunkText, contentHash, tryEmbed, screenInjection } from './_lib/ai/rag.js';
import { extractFileText, fetchUrlText, MAX_FILE_BYTES } from './_lib/ingest.js';
import { logAudit } from './_lib/audit.js';

const TYPES = ['document', 'website', 'faq', 'text', 'file'];

/** (Re)build chunks for a source row and embed them when a provider exists.
 * Runs synchronously inside the request (documented constraint: for large
 * files move to a queue — see docs/ARCHITECTURE.md). */
async function indexSource(db, source, text) {
  const chunks = chunkText(text);
  await db.from('knowledge_chunks').delete().eq('knowledge_source_id', source.id).eq('workspace_id', source.workspace_id);
  if (!chunks.length) return { chunkCount: 0, embedding: 'none' };
  const { vectors, provider, error } = await tryEmbed(chunks);
  const rows = chunks.map((content, i) => ({
    workspace_id: source.workspace_id, knowledge_source_id: source.id, chunk_index: i, content,
    token_count: Math.ceil(content.length / 4),
    embedding: vectors ? `[${vectors[i].join(',')}]` : null,
    metadata: { embedding_provider: vectors ? provider : null, injection_screen: screenInjection(content) },
  }));
  const { error: insErr } = await db.from('knowledge_chunks').insert(rows);
  if (insErr) throw insErr;
  return { chunkCount: chunks.length, embedding: vectors ? provider : 'keyword_only', embeddingError: vectors ? undefined : error };
}

async function resolveIncomingText(body) {
  // File upload (base64 JSON envelope, size-capped; base64 inflates ~33%)
  if (body.filename && body.content_base64) {
    const buf = Buffer.from(String(body.content_base64), 'base64');
    if (buf.length > MAX_FILE_BYTES) throw badRequest(`File exceeds ${MAX_FILE_BYTES / 1024 / 1024}MB limit`);
    const { text, type } = await extractFileText(body.filename, buf);
    return { text, type: body.type || type, sourceUrl: '', filename: body.filename };
  }
  // Website URL ingestion (SSRF-guarded in ingest.js)
  if (body.url && !String(body.content || '').trim()) {
    const { text, url } = await fetchUrlText(String(body.url));
    if (!text.trim()) throw badRequest('No readable text could be extracted from that URL');
    return { text, type: 'website', sourceUrl: url };
  }
  const content = reqString(body, 'content', { max: 2_000_000 });
  return { text: content, type: body.type || 'document', sourceUrl: optString(body, 'source_url', { max: 2000, fallback: '' }) };
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    const q = queryOf(req);
    if (req.method === 'GET') {
      const ctx = await requireWorkspace(req, { permission: 'knowledge:read' });
      const { range } = pagination(q);
      let query = ctx.db.from('knowledge_sources').select('*', { count: 'exact' })
        .eq('workspace_id', ctx.workspaceId).order('created_at', { ascending: false }).range(range[0], range[1]);
      if (q.type && q.type !== 'all') query = query.eq('type', q.type);
      if (q.status) query = query.eq('status', q.status);
      const searchTerm = sanitizeSearch(q.q, 100);
      if (searchTerm) query = query.ilike('title', `%${searchTerm}%`);
      const { data, error, count } = await query;
      if (error) throw error;
      return sendJson(res, 200, { items: data || [], total: count || 0 });
    }

    if (req.method === 'POST' && q.action === 'reindex') {
      const ctx = await requireWorkspace(req, { permission: 'knowledge:manage' });
      const body = await readBody(req);
      const id = reqUuid(body, 'id');
      const db = serviceDb();
      const { data: src, error } = await db.from('knowledge_sources').select('*')
        .eq('id', id).eq('workspace_id', ctx.workspaceId).single();
      if (error || !src) throw notFound('Knowledge source not found in this workspace');
      const result = await indexSource(db, src, src.content);
      await db.from('knowledge_sources').update({ chunks: result.chunkCount, chunks_count: result.chunkCount, status: 'ready' }).eq('id', src.id);
      await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'knowledge.reindexed', targetType: 'knowledge_source', targetId: id, metadata: result });
      return sendJson(res, 200, { id, ...result });
    }

    if (req.method === 'POST') {
      const ctx = await requireWorkspace(req, { permission: 'knowledge:manage' });
      const body = await readBody(req, { limitBytes: 16 * 1024 * 1024 });
      const title = reqString(body, 'title', { max: 300 });
      const { text, type, sourceUrl, filename } = await resolveIncomingText(body);
      const hash = contentHash(text);
      const db = serviceDb(); // indexing writes (chunks/embeddings) are server-only ops
      const { data: dup } = await db.from('knowledge_sources').select('id, title')
        .eq('workspace_id', ctx.workspaceId).eq('content_hash', hash).maybeSingle();
      if (dup) return sendJson(res, 409, { error: { code: 'duplicate_content', message: `Identical content already exists as "${dup.title}"`, details: { existing_id: dup.id } } });
      const { data: source, error } = await db.from('knowledge_sources').insert({
        workspace_id: ctx.workspaceId, title: filename ? `${title || filename}` : title,
        type: optEnum(body, 'type', TYPES, { fallback: type }), category: optString(body, 'category', { max: 120, fallback: 'General' }),
        content: text, source_url: sourceUrl || '', status: 'processing', is_active: true,
        content_hash: hash, version: 1, views: 0,
        metadata: { filename: filename || null, injection_screen: screenInjection(text) },
      }).select().single();
      if (error) throw error;
      try {
        const result = await indexSource(db, source, text);
        const { data: updated } = await db.from('knowledge_sources')
          .update({ status: 'ready', chunks: result.chunkCount, chunks_count: result.chunkCount, metadata: { ...(source.metadata || {}), embedding: result.embedding } })
          .eq('id', source.id).select().single();
        await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'knowledge.created', targetType: 'knowledge_source', targetId: source.id, metadata: { chunks: result.chunkCount, embedding: result.embedding } });
        return sendJson(res, 201, { ...(updated || source), chunk_count: result.chunkCount, embedding_status: result.embedding, ...(result.embeddingError ? { embedding_note: result.embeddingError } : {}) });
      } catch (e) {
        await db.from('knowledge_sources').update({ status: 'failed', metadata: { ...(source.metadata || {}), error: e.message } }).eq('id', source.id);
        throw e;
      }
    }

    if (req.method === 'PUT') {
      const ctx = await requireWorkspace(req, { permission: 'knowledge:manage' });
      const body = await readBody(req, { limitBytes: 4 * 1024 * 1024 });
      const id = reqUuid(body, 'id');
      const db = serviceDb();
      const { data: src, error } = await db.from('knowledge_sources').select('*')
        .eq('id', id).eq('workspace_id', ctx.workspaceId).single();
      if (error || !src) throw notFound('Knowledge source not found in this workspace');
      const payload = {};
      const t = optString(body, 'title', { max: 300 }); if (t !== undefined) payload.title = t;
      const c = optString(body, 'category', { max: 120 }); if (c !== undefined) payload.category = c;
      const ty = optEnum(body, 'type', TYPES); if (ty !== undefined) payload.type = ty;
      const su = optString(body, 'source_url', { max: 2000 }); if (su !== undefined) payload.source_url = su;
      const ia = optBool(body, 'is_active'); if (ia !== undefined) payload.is_active = ia;
      let newText = null;
      if (body.content !== undefined) {
        newText = reqString(body, 'content', { max: 2_000_000 });
        payload.content = newText; payload.content_hash = contentHash(newText); payload.version = Number(src.version || 1) + 1;
      }
      payload.updated_at = new Date().toISOString();
      const { data, error: upErr } = await db.from('knowledge_sources').update(payload).eq('id', id).select().single();
      if (upErr) throw upErr;
      let indexed = null;
      if (newText !== null) indexed = await indexSource(db, data, newText);
      if (indexed) await db.from('knowledge_sources').update({ chunks: indexed.chunkCount, chunks_count: indexed.chunkCount }).eq('id', id);
      await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'knowledge.updated', targetType: 'knowledge_source', targetId: id, metadata: { reindexed: indexed?.chunkCount ?? null } });
      return sendJson(res, 200, data);
    }

    if (req.method === 'DELETE') {
      const ctx = await requireWorkspace(req, { permission: 'knowledge:manage' });
      const body = await readBody(req);
      const id = reqUuid(body, 'id');
      const { error } = await ctx.db.from('knowledge_sources').delete().eq('id', id).eq('workspace_id', ctx.workspaceId);
      if (error) throw error;
      await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'knowledge.deleted', targetType: 'knowledge_source', targetId: id });
      return sendJson(res, 200, { deleted: true });
    }

    return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Method not allowed' } });
  } catch (e) { sendError(res, e); }
}
