import { chunkDocument, screenInjection, tryEmbed } from './rag.js';

// ---------------------------------------------------------------------------
// Knowledge indexing core (TASK 04.3/04.4/04.6).
//
// Versioned chunk sets: chunks are built + embedded ENTIRELY in memory first.
// Only then are new rows inserted at a target doc_version, the source row
// flipped to that version, and old versions deleted. Any failure before the
// flip leaves the previously-valid chunk set serving untouched — failed
// reindexing can never destroy valid knowledge (acceptance criterion 3).
//
// The same core serves the synchronous API path (small documents) and the
// background worker (large documents via knowledge_jobs).
// ---------------------------------------------------------------------------

export const EMBED_BATCH_SIZE = 100; // below provider batch caps (OpenAI/Gemini)
export const INSERT_BATCH_SIZE = 500;
export const ASYNC_CHAR_THRESHOLD = 60_000; // ~50 chunks at 1200 chars
export const ASYNC_CHUNK_THRESHOLD = 50;

export function shouldIndexAsync(text) {
  return String(text || '').length > ASYNC_CHAR_THRESHOLD;
}

async function embedInBatches(texts, embedder) {
  let vectors = null;
  let meta = { provider: null, model: null, dim: null, version: null, error: 'no embedding provider configured' };
  const collected = new Array(texts.length);
  for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
    const slice = texts.slice(i, i + EMBED_BATCH_SIZE);
    const r = await embedder(slice);
    if (!r?.vectors) {
      // Partial embedding failure is reported accurately: keyword-only
      // indexing proceeds, but the caller records WHY (never silent).
      return { vectors: null, provider: r?.provider ?? null, model: r?.model ?? null, dim: null, version: null, error: r?.error || 'embedding failed' };
    }
    slice.forEach((_, j) => { collected[i + j] = r.vectors[j]; });
    vectors = collected;
    meta = { provider: r.provider, model: r.model, dim: r.dim, version: r.version, error: null };
  }
  return { vectors, ...meta };
}

/** Build chunk rows for (source, text, docVersion) — performs NO writes.
 * Embedding happens here, before any database mutation. */
export async function buildChunkRows(source, text, { docVersion, embedder = tryEmbed, injectionScreen = true } = {}) {
  const chunks = chunkDocument(text);
  if (!chunks.length) throw new Error('no chunks could be produced from this content (empty or unreadable after extraction)');
  const embedded = await embedInBatches(chunks.map((c) => c.content), embedder);
  const rows = chunks.map((c, i) => ({
    workspace_id: source.workspace_id,
    knowledge_source_id: source.id,
    doc_version: docVersion,
    chunk_index: c.chunk_index,
    content: c.content,
    token_count: c.token_estimate,
    embedding: embedded.vectors ? `[${embedded.vectors[i].join(',')}]` : null,
    embedding_model: embedded.vectors ? embedded.model : null,
    embedding_dim: embedded.vectors ? embedded.dim : null,
    metadata: {
      heading: c.heading || '',
      kind: c.kind,
      content_hash: c.content_hash,
      char_count: c.char_count,
      embedding_provider: embedded.vectors ? embedded.provider : null,
      embedding_model: embedded.vectors ? embedded.model : null,
      embedding_version: embedded.vectors ? embedded.version : null,
      ...(injectionScreen ? { injection_screen: screenInjection(c.content) } : {}),
    },
  }));
  return {
    rows,
    chunkCount: rows.length,
    embedding: embedded.vectors ? embedded.provider : 'keyword_only',
    embeddingModel: embedded.vectors ? embedded.model : null,
    embeddingError: embedded.vectors ? undefined : embedded.error,
  };
}

/** Insert chunk rows idempotently (safe to re-run after a worker crash:
 * the (source, doc_version, chunk_index) unique index + ignoreDuplicates
 * make retries converge instead of duplicating). */
export async function insertChunkRows(db, rows) {
  for (let i = 0; i < rows.length; i += INSERT_BATCH_SIZE) {
    const slice = rows.slice(i, i + INSERT_BATCH_SIZE);
    const { error } = await db.from('knowledge_chunks')
      .upsert(slice, { onConflict: 'knowledge_source_id,doc_version,chunk_index', ignoreDuplicates: true });
    if (error) throw new Error(`chunk insert failed: ${error.message || 'unknown error'}`);
  }
  return rows.length;
}

/** Flip a source to a freshly-built chunk version and clean up old rows. */
export async function flipSourceIndex(db, source, { docVersion, chunkCount, embedding, embeddingModel, embeddingError, extra = {} }) {
  const { data, error } = await db.from('knowledge_sources').update({
    status: 'ready',
    version: docVersion,
    chunks: chunkCount,
    chunks_count: chunkCount,
    metadata: {
      ...(source.metadata || {}),
      embedding: embedding || 'keyword_only',
      embedding_model: embeddingModel || null,
      ...(embeddingError ? { embedding_error: embeddingError } : {}),
      ...extra,
    },
  }).eq('id', source.id).eq('workspace_id', source.workspace_id).select().single();
  if (error) throw new Error(`source flip failed: ${error.message || 'unknown error'}`);
  const { error: delErr } = await db.from('knowledge_chunks').delete()
    .eq('knowledge_source_id', source.id).eq('workspace_id', source.workspace_id)
    .neq('doc_version', docVersion);
  if (delErr) console.warn('[indexing] stale chunk cleanup failed (harmless, version-filtered):', delErr.message);
  return data;
}

/** Full inline indexing used by the synchronous API path:
 * build (embed in memory) -> insert new version -> flip -> cleanup. */
export async function indexSourceVersioned(db, source, text, { docVersion, embedder } = {}) {
  const built = await buildChunkRows(source, text, { docVersion, embedder });
  await insertChunkRows(db, built.rows);
  const flipped = await flipSourceIndex(db, source, { docVersion, ...built });
  return { ...built, source: flipped };
}

/** Enqueue a background indexing job. Duplicate active jobs for the same
 * source are prevented by the kj_one_active_per_source partial unique
 * index; on conflict the existing active job is returned (deduped). */
export async function enqueueIndexJob(db, { workspaceId, sourceId, kind = 'index', docVersion, payload = {} }) {
  const insert = {
    workspace_id: workspaceId, knowledge_source_id: sourceId, kind,
    status: 'pending', max_attempts: 3,
    payload: { doc_version: docVersion, ...payload },
  };
  const { data, error } = await db.from('knowledge_jobs').insert(insert).select().single();
  if (!error && data) return { job: data, deduped: false };
  // Likely an active job already exists — return it instead of erroring.
  const { data: existing } = await db.from('knowledge_jobs').select('*')
    .eq('knowledge_source_id', sourceId).eq('workspace_id', workspaceId)
    .in('status', ['pending', 'processing']).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (existing) return { job: existing, deduped: true };
  throw new Error(`job enqueue failed: ${error?.message || 'unknown error'}`);
}

/** Mark a job completed/failed (workspace-scoped, service client). */
export async function settleJob(db, job, { status, error = null, result = null }) {
  const patch = { status, error, updated_at: new Date().toISOString() };
  if (status === 'completed' || status === 'failed') patch.finished_at = new Date().toISOString();
  if (result) patch.payload = { ...(job.payload || {}), result };
  const { error: upErr } = await db.from('knowledge_jobs').update(patch)
    .eq('id', job.id).eq('workspace_id', job.workspace_id);
  if (upErr) console.warn('[indexing] job settle failed:', upErr.message);
}

/** On job failure the source keeps serving its previous valid chunk version
 * when one exists (status restored to 'ready'); only a source that never
 * indexed successfully becomes 'failed'. The error stays visible in
 * metadata.last_index_error either way — failures are never silent. */
export async function markSourceIndexFailed(db, source, message) {
  const { count } = await db.from('knowledge_chunks')
    .select('id', { count: 'exact', head: true })
    .eq('knowledge_source_id', source.id).eq('workspace_id', source.workspace_id)
    .eq('doc_version', source.version || 1);
  const hasServingChunks = (count || 0) > 0;
  const { error } = await db.from('knowledge_sources').update({
    status: hasServingChunks ? 'ready' : 'failed',
    metadata: { ...(source.metadata || {}), last_index_error: String(message).slice(0, 500), last_index_error_at: new Date().toISOString() },
  }).eq('id', source.id).eq('workspace_id', source.workspace_id);
  if (error) console.warn('[indexing] marking source failed failed:', error.message);
  return hasServingChunks;
}

/** Process one claimed job. Returns { ok, result|error } and settles the job
 * row: completed on success; failed when attempts are exhausted, otherwise
 * back to pending for a bounded retry. Source rows are only ever flipped
 * after a fully-built chunk set exists (see header). */
export async function processIndexJob(db, job, { embedder = tryEmbed } = {}) {
  const { data: source, error: srcErr } = await db.from('knowledge_sources').select('*')
    .eq('id', job.knowledge_source_id).eq('workspace_id', job.workspace_id).maybeSingle();
  if (srcErr || !source) {
    await settleJob(db, job, { status: 'failed', error: 'knowledge source no longer exists' });
    return { ok: false, error: 'source_missing' };
  }
  const targetVersion = Number(job.payload?.doc_version) || (Number(source.version || 1) + 1);
  try {
    const built = await buildChunkRows(source, source.content || '', { docVersion: targetVersion, embedder });
    await insertChunkRows(db, built.rows);
    await flipSourceIndex(db, source, { docVersion: targetVersion, ...built });
    await settleJob(db, job, {
      status: 'completed',
      result: { chunk_count: built.chunkCount, embedding: built.embedding, doc_version: targetVersion },
    });
    return { ok: true, ...built, docVersion: targetVersion };
  } catch (e) {
    await markSourceIndexFailed(db, source, e?.message || String(e));
    const attempts = Number(job.attempts || 1);
    const maxAttempts = Number(job.max_attempts || 3);
    if (attempts >= maxAttempts) {
      await settleJob(db, job, { status: 'failed', error: String(e?.message || e).slice(0, 500) });
    } else {
      await settleJob(db, job, { status: 'pending', error: String(e?.message || e).slice(0, 500) });
    }
    return { ok: false, error: e?.message || String(e), exhausted: attempts >= maxAttempts };
  }
}

/** Claim and process at most one job. Returns the outcome or null when the
 * queue is empty. Shared by the worker CLI and tests. */
export async function runNextJob(db, { leaseSeconds = 600, embedder = tryEmbed } = {}) {
  const { data, error } = await db.rpc('claim_knowledge_job', { p_lease_seconds: leaseSeconds });
  if (error) throw new Error(`job claim failed: ${error.message || 'unknown error'}`);
  const claimed = Array.isArray(data) ? data[0] : data;
  if (!claimed) return null;
  const job = {
    id: claimed.job_id ?? claimed.id,
    workspace_id: claimed.job_workspace_id ?? claimed.workspace_id,
    knowledge_source_id: claimed.job_source_id ?? claimed.knowledge_source_id,
    kind: claimed.job_kind ?? claimed.kind,
    attempts: claimed.job_attempts ?? claimed.attempts,
    max_attempts: claimed.job_max_attempts ?? claimed.max_attempts,
    payload: claimed.job_payload ?? claimed.payload ?? {},
  };
  const outcome = await processIndexJob(db, job, { embedder });
  return { job, ...outcome };
}
