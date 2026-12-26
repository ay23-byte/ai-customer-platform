import { handleCors, sendJson, sendError, readBody, pagination, queryOf, badRequest, notFound } from './_lib/http.js';
import { requireWorkspace } from './_lib/auth.js';
import { enforceRateLimit } from './_lib/ratelimit.js';
import { serviceDb } from './_lib/db.js';
import { reqString, optString, optEnum, optBool, reqUuid, sanitizeSearch } from './_lib/validate.js';
import { contentHash, screenInjection } from './_lib/ai/rag.js';
import {
  buildChunkRows, insertChunkRows, flipSourceIndex, indexSourceVersioned,
  enqueueIndexJob, markSourceIndexFailed, shouldIndexAsync,
} from './_lib/ai/indexing.js';
import { extractFileText, fetchUrlText, MAX_FILE_BYTES } from './_lib/ingest.js';
import { logAudit } from './_lib/audit.js';
import { publishEvent } from './_lib/integrations/rest.js';
import { knowledgeSnapshot } from './_lib/integrations/events.js';

const TYPES = ['document', 'website', 'faq', 'text', 'file'];

/** Decide sync vs background indexing (04.6): large documents queue a
 * Postgres-backed job instead of blocking the request; small ones index
 * inline for instant feedback. `body.async === true` forces the queue. */
function wantsAsync(body, text) {
  return body?.async === true || shouldIndexAsync(text);
}

async function resolveIncomingText(body) {
  // File upload (base64 JSON envelope, size-capped; base64 inflates ~33%)
  if (body.filename && body.content_base64) {
    const buf = Buffer.from(String(body.content_base64), 'base64');
    if (buf.length > MAX_FILE_BYTES) throw badRequest(`File exceeds ${MAX_FILE_BYTES / 1024 / 1024}MB limit`);
    const { text, type, meta } = await extractFileText(body.filename, buf);
    return { text, type: body.type || type, sourceUrl: '', filename: body.filename, meta };
  }
  // Website URL ingestion (SSRF-guarded in ingest.js)
  if (body.url && !String(body.content || '').trim()) {
    const { text, url } = await fetchUrlText(String(body.url));
    if (!text.trim()) throw badRequest('No readable text could be extracted from that URL');
    return { text, type: 'website', sourceUrl: url, meta: { fetched_url: url } };
  }
  const content = reqString(body, 'content', { max: 2_000_000 });
  return { text: content, type: body.type || 'document', sourceUrl: optString(body, 'source_url', { max: 2000, fallback: '' }), meta: null };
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
      await enforceRateLimit(req, res, `knowledge-reindex:${ctx.user.id}`, { limit: 20, windowMs: 3600_000 });
      const body = await readBody(req);
      const id = reqUuid(body, 'id');
      const db = serviceDb();
      const { data: src, error } = await db.from('knowledge_sources').select('*')
        .eq('id', id).eq('workspace_id', ctx.workspaceId).single();
      if (error || !src) throw notFound('Knowledge source not found in this workspace');
      const targetVersion = Number(src.version || 1) + 1;
      if (wantsAsync(body, src.content)) {
        const { job, deduped } = await enqueueIndexJob(db, { workspaceId: ctx.workspaceId, sourceId: id, kind: 'reindex', docVersion: targetVersion });
        await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'knowledge.reindex_queued', targetType: 'knowledge_source', targetId: id, metadata: { job_id: job.id, deduped } });
        return sendJson(res, 202, { id, job_id: job.id, deduped, status: 'processing', chunk_count: src.chunks_count ?? src.chunks ?? 0, embedding_status: 'pending' });
      }
      try {
        // Index at the NEXT version first; the serving version flips only
        // on success, so a failed reindex preserves valid knowledge (IN-01).
        const result = await indexSourceVersioned(db, src, src.content, { docVersion: targetVersion });
        await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'knowledge.reindexed', targetType: 'knowledge_source', targetId: id, metadata: { chunks: result.chunkCount, embedding: result.embedding, doc_version: targetVersion } });
        await publishEvent(db, { workspaceId: ctx.workspaceId, type: 'knowledge.indexed', resourceType: 'knowledge_source', resourceId: id, payload: { ...knowledgeSnapshot(result.source || src), chunk_count: result.chunkCount }, idempotencyKey: `knowledge.indexed:${id}:v${targetVersion}` });
        return sendJson(res, 200, { id, chunk_count: result.chunkCount, chunkCount: result.chunkCount, embedding_status: result.embedding, embedding: result.embedding, doc_version: targetVersion, ...(result.embeddingError ? { embedding_note: result.embeddingError } : {}) });
      } catch (e) {
        await markSourceIndexFailed(db, src, e?.message || String(e));
        await publishEvent(db, { workspaceId: ctx.workspaceId, type: 'knowledge.failed', resourceType: 'knowledge_source', resourceId: id, payload: knowledgeSnapshot(src), idempotencyKey: `knowledge.failed:${id}:v${targetVersion}` });
        throw e;
      }
    }

    if (req.method === 'POST') {
      const ctx = await requireWorkspace(req, { permission: 'knowledge:manage' });
      // Uploads/URL fetches + embedding are the expensive paths: cap per user.
      await enforceRateLimit(req, res, `knowledge-write:${ctx.user.id}`, { limit: 30, windowMs: 3600_000 });
      const body = await readBody(req, { limitBytes: 16 * 1024 * 1024 });
      const title = reqString(body, 'title', { max: 300 });
      const { text, type, sourceUrl, filename, meta } = await resolveIncomingText(body);
      if (!text?.trim()) throw badRequest('Content is empty — nothing to index. Add text, a URL with readable content, or a readable file.');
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
        metadata: { filename: filename || null, injection_screen: screenInjection(text), ...(meta ? { extraction: meta } : {}) },
      }).select().single();
      if (error) {
        // Duplicate race: another request inserted the same content first.
        if (error.code === '23505') {
          const { data: raced } = await db.from('knowledge_sources').select('id, title')
            .eq('workspace_id', ctx.workspaceId).eq('content_hash', hash).maybeSingle();
          if (raced) return sendJson(res, 409, { error: { code: 'duplicate_content', message: `Identical content already exists as "${raced.title}"`, details: { existing_id: raced.id } } });
        }
        throw error;
      }
      await publishEvent(db, { workspaceId: ctx.workspaceId, type: 'knowledge.created', resourceType: 'knowledge_source', resourceId: source.id, payload: knowledgeSnapshot(source), idempotencyKey: `knowledge.created:${source.id}` });
      try {
        if (wantsAsync(body, text)) {
          const { job, deduped } = await enqueueIndexJob(db, { workspaceId: ctx.workspaceId, sourceId: source.id, kind: 'index', docVersion: 1 });
          await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'knowledge.index_queued', targetType: 'knowledge_source', targetId: source.id, metadata: { job_id: job.id, deduped } });
          return sendJson(res, 202, { ...source, job_id: job.id, deduped, chunk_count: 0, embedding_status: 'pending', indexing: 'queued' });
        }
        const result = await indexSourceVersioned(db, source, text, { docVersion: 1 });
        await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'knowledge.created', targetType: 'knowledge_source', targetId: source.id, metadata: { chunks: result.chunkCount, embedding: result.embedding } });
        await publishEvent(db, { workspaceId: ctx.workspaceId, type: 'knowledge.indexed', resourceType: 'knowledge_source', resourceId: source.id, payload: { ...knowledgeSnapshot(result.source || source), chunk_count: result.chunkCount }, idempotencyKey: `knowledge.indexed:${source.id}:v1` });
        return sendJson(res, 201, { ...(result.source || source), chunk_count: result.chunkCount, embedding_status: result.embedding, ...(result.embeddingError ? { embedding_note: result.embeddingError } : {}) });
      } catch (e) {
        await markSourceIndexFailed(db, source, e?.message || String(e));
        await publishEvent(db, { workspaceId: ctx.workspaceId, type: 'knowledge.failed', resourceType: 'knowledge_source', resourceId: source.id, payload: knowledgeSnapshot(source), idempotencyKey: `knowledge.failed:${source.id}:create` });
        throw e;
      }
    }

    if (req.method === 'PUT') {
      const ctx = await requireWorkspace(req, { permission: 'knowledge:manage' });
      await enforceRateLimit(req, res, `knowledge-write:${ctx.user.id}`, { limit: 30, windowMs: 3600_000 });
      const body = await readBody(req, { limitBytes: 4 * 1024 * 1024 });
      const id = reqUuid(body, 'id');
      const db = serviceDb();
      const { data: src, error } = await db.from('knowledge_sources').select('*')
        .eq('id', id).eq('workspace_id', ctx.workspaceId).single();
      if (error || !src) throw notFound('Knowledge source not found in this workspace');
      const targetVersion = Number(src.version || 1) + 1;
      let newText = null;
      if (body.content !== undefined) {
        newText = reqString(body, 'content', { max: 2_000_000 });
        if (!newText.trim()) throw badRequest('Content is empty — cannot index an empty document.');
      }

      if (newText !== null && wantsAsync(body, newText)) {
        // Background path: store the new content now (worker reads it), but
        // do NOT flip the serving version — old chunks keep answering until
        // the job succeeds. Status stays whatever it was; progress is
        // visible via the job and metadata.last_index_error on failure.
        const { data, error: upErr } = await db.from('knowledge_sources').update({
          content: newText, content_hash: contentHash(newText), updated_at: new Date().toISOString(),
        }).eq('id', id).select().single();
        if (upErr) throw upErr;
        try {
          const { job, deduped } = await enqueueIndexJob(db, { workspaceId: ctx.workspaceId, sourceId: id, kind: 'index', docVersion: targetVersion });
          await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'knowledge.update_queued', targetType: 'knowledge_source', targetId: id, metadata: { job_id: job.id, deduped } });
          return sendJson(res, 202, { ...data, job_id: job.id, deduped, indexing: 'queued' });
        } catch (e) {
          await markSourceIndexFailed(db, src, e?.message || String(e));
          throw e;
        }
      }

      const payload = {};
      const t = optString(body, 'title', { max: 300 }); if (t !== undefined) payload.title = t;
      const c = optString(body, 'category', { max: 120 }); if (c !== undefined) payload.category = c;
      const ty = optEnum(body, 'type', TYPES); if (ty !== undefined) payload.type = ty;
      const su = optString(body, 'source_url', { max: 2000 }); if (su !== undefined) payload.source_url = su;
      const ia = optBool(body, 'is_active'); if (ia !== undefined) payload.is_active = ia;
      payload.updated_at = new Date().toISOString();

      let built = null;
      if (newText !== null) {
        // Safe ordering (BG-02): build+embed in memory FIRST; nothing in the
        // database changes if embedding/chunking fails.
        built = await buildChunkRows(src, newText, { docVersion: targetVersion });
        await insertChunkRows(db, built.rows);
        payload.content = newText;
        payload.content_hash = contentHash(newText);
      }
      const { data, error: upErr } = await db.from('knowledge_sources').update(payload).eq('id', id).select().single();
      if (upErr) throw upErr;
      if (built) {
        try {
          const flipped = await flipSourceIndex(db, data, { docVersion: targetVersion, ...built });
          await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'knowledge.updated', targetType: 'knowledge_source', targetId: id, metadata: { reindexed: built.chunkCount, embedding: built.embedding, doc_version: targetVersion } });
          await publishEvent(db, { workspaceId: ctx.workspaceId, type: 'knowledge.indexed', resourceType: 'knowledge_source', resourceId: id, payload: { ...knowledgeSnapshot(flipped), chunk_count: built.chunkCount }, idempotencyKey: `knowledge.indexed:${id}:v${targetVersion}` });
          return sendJson(res, 200, { ...flipped, chunk_count: built.chunkCount, embedding_status: built.embedding });
        } catch (e) {
          await markSourceIndexFailed(db, data, e?.message || String(e));
          throw e;
        }
      }
      await logAudit(req, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'knowledge.updated', targetType: 'knowledge_source', targetId: id, metadata: { reindexed: null } });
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
