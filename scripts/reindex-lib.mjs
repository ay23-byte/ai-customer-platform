// Reindex core logic (TASK 01.5) — pure-ish helpers + orchestration with
// injected db/embedder so tests can use deterministic fakes/mocks.
// The CLI wrapper is ../reindex-knowledge.mjs (repo root).
import { EMBEDDING_DIM, mockEmbeddings } from '../api/_lib/ai/providers.js';
import { tryEmbed } from '../api/_lib/ai/rag.js';

export { EMBEDDING_DIM };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v) => typeof v === 'string' && UUID_RE.test(v);

export function parseReindexArgs(argv = []) {
  const args = { workspaceId: null, confirm: null, dryRun: false, force: false, batchSize: 20, retries: 2, embedder: 'live', help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const nextVal = (flag) => {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) throw new Error(`${flag} requires a value`);
      i++;
      return v;
    };
    if (a === '--help' || a === '-h') args.help = true;
    else if (a === '--workspace') args.workspaceId = nextVal(a);
    else if (a === '--confirm') args.confirm = nextVal(a);
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--force') args.force = true;
    else if (a === '--batch-size') args.batchSize = Number(nextVal(a));
    else if (a === '--retries') args.retries = Number(nextVal(a));
    else if (a === '--embedder') args.embedder = nextVal(a);
    else throw new Error(`unknown argument: ${a}`);
  }
  if (args.help) return args;
  if (!args.workspaceId) throw new Error('--workspace <uuid> is required');
  if (!isUuid(args.workspaceId)) throw new Error('--workspace must be a valid UUID');
  if (!args.confirm) throw new Error('--confirm <uuid> is required (must equal --workspace; explicit operator authorization)');
  if (!isUuid(args.confirm)) throw new Error('--confirm must be a valid UUID');
  if (args.confirm !== args.workspaceId) throw new Error('--confirm must equal --workspace (refusing to run)');
  if (!Number.isInteger(args.batchSize) || args.batchSize < 1 || args.batchSize > 100) throw new Error('--batch-size must be an integer 1..100');
  if (!Number.isInteger(args.retries) || args.retries < 0 || args.retries > 5) throw new Error('--retries must be an integer 0..5');
  if (!['live', 'mock'].includes(args.embedder)) throw new Error("--embedder must be 'live' or 'mock'");
  return args;
}

/** Deterministic mock embeddings for tests/local rehearsal. Same text ->
 * same vector, always EMBEDDING_DIM long. Never used in production paths
 * unless an operator explicitly passes --embedder mock. */
export function mockEmbed(texts) {
  return mockEmbeddings(texts, EMBEDDING_DIM);
}

/** Live embedder backed by the production RAG embedding path. */
export function createLiveEmbedder() {
  return async (texts) => {
    const r = await tryEmbed(texts);
    if (!r.vectors) throw new Error(r.error || 'embedding provider returned no vectors');
    return r.vectors;
  };
}

/** Dimension of a stored embedding in either PostgREST form: a real array
 * (tests/in-process) or the "[1,2,...]" string PostgREST returns for
 * vector columns. The old Array.isArray check treated every real row as
 * missing its embedding. */
export function embeddingDimOf(e) {
  if (Array.isArray(e)) return e.length;
  if (typeof e === 'string') {
    const body = e.trim().replace(/^\[/, '').replace(/\]$/, '');
    return body ? body.split(',').length : 0;
  }
  return 0;
}

/** A chunk needs (re)embedding when forced, its embedding is missing or
 * wrong-dimension, or its recorded embedding space differs from the
 * current model (equal dimensions do NOT imply compatible spaces —
 * see docs/EMBEDDING_COMPATIBILITY.md). */
export function chunkNeedsEmbed(chunk, force = false, currentModel = null) {
  if (force) return true;
  if (embeddingDimOf(chunk?.embedding) !== EMBEDDING_DIM) return true;
  if (currentModel) {
    const model = chunk?.embedding_model ?? chunk?.metadata?.embedding_model ?? null;
    if (model !== currentModel) return true;
  }
  return false;
}

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function embedWithRetries(embed, texts, retries, sleep) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const vectors = await embed(texts);
      if (!Array.isArray(vectors) || vectors.length !== texts.length) {
        throw new Error(`embedder returned ${vectors?.length ?? 'no'} vectors for ${texts.length} texts`);
      }
      for (const v of vectors) {
        if (!Array.isArray(v) || v.length !== EMBEDDING_DIM) {
          throw new Error(`embedding dimension mismatch: expected ${EMBEDDING_DIM} (matches vector(${EMBEDDING_DIM}) schema), got ${Array.isArray(v) ? v.length : typeof v}`);
        }
      }
      return vectors;
    } catch (e) {
      lastErr = e;
      if (attempt < retries) await sleep(Math.min(1000 * 2 ** attempt, 8000));
    }
  }
  throw lastErr;
}

/**
 * Reindex one fetched batch. Writes are scoped by BOTH id and workspace_id
 * (cross-workspace modification impossible). Dry-run performs no writes.
 * Failed chunks keep whatever embedding they had (never nulled out).
 */
export async function reindexBatch({ db, workspaceId, embed, rows, force = false, dryRun = false, retries = 2, sleep = defaultSleep, currentModel = null }) {
  const stats = { scanned: rows.length, planned: 0, updated: 0, skipped: 0, failed: 0, failures: [] };
  const todo = [];
  for (const row of rows) {
    if (chunkNeedsEmbed(row, force, currentModel)) todo.push(row);
    else stats.skipped++;
  }
  stats.planned = todo.length;
  if (dryRun || todo.length === 0) return stats;

  for (let i = 0; i < todo.length; i++) {
    const row = todo[i];
    try {
      const [vector] = await embedWithRetries(embed, [row.content || ''], retries, sleep);
      const patch = { embedding: vector };
      if (currentModel) { patch.embedding_model = currentModel; patch.embedding_dim = EMBEDDING_DIM; }
      const { error } = await db.from('knowledge_chunks')
        .update(patch)
        .eq('id', row.id)
        .eq('workspace_id', workspaceId);
      if (error) throw new Error(error.message || 'update failed');
      stats.updated++;
    } catch (e) {
      stats.failed++;
      stats.failures.push({ id: row.id, error: String(e?.message || e) });
    }
  }
  return stats;
}

export async function fetchChunkBatch(db, { workspaceId, force = false, offset = 0, batchSize = 20 }) {
  let q = db.from('knowledge_chunks').select('id, content, embedding, embedding_model, metadata')
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: true });
  if (!force) q = q.is('embedding', null);
  const { data, error } = await q.range(offset, offset + batchSize - 1);
  if (error) throw new Error(`failed to read chunks: ${error.message || error}`);
  return data || [];
}

export async function runReindex({ db, workspaceId, embed, force = false, dryRun = false, batchSize = 20, retries = 2, sleep = defaultSleep, currentModel = null }) {
  const totals = { scanned: 0, planned: 0, updated: 0, skipped: 0, failed: 0, failures: [] };
  // Paging strategy:
  //  - force:            result set is stable -> offset paging.
  //  - dry-run (noforce): no writes happen -> offset paging over NULL set.
  //  - live (noforce):   updated rows leave the `embedding IS NULL` set, so
  //                      always re-read from offset 0; track attempted ids
  //                      so persistently-failing rows cannot loop forever.
  const attempted = new Set();
  let offset = 0;
  for (;;) {
    const fetched = await fetchChunkBatch(db, { workspaceId, force, offset, batchSize });
    if (!fetched.length) break;
    const rows = (!force && !dryRun) ? fetched.filter((r) => !attempted.has(r.id)) : fetched;
    if (!rows.length) break;
    for (const r of rows) attempted.add(r.id);
    const s = await reindexBatch({ db, workspaceId, embed, rows, force, dryRun, retries, sleep, currentModel });
    totals.scanned += s.scanned; totals.planned += s.planned;
    totals.updated += s.updated; totals.skipped += s.skipped; totals.failed += s.failed;
    totals.failures.push(...s.failures);
    if (force || dryRun) {
      offset += fetched.length;
      if (fetched.length < batchSize) break;
    }
    // live non-force: loop again from offset 0 (rows.length may be < batchSize
    // only when the remaining NULL set is exhausted or all remaining failed)
    if (!force && !dryRun && fetched.length < batchSize) break;
  }
  return totals;
}
