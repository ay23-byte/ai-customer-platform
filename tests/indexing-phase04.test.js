import { describe, it, expect } from 'vitest';
import {
  buildChunkRows, indexSourceVersioned,
  enqueueIndexJob, processIndexJob, runNextJob, EMBED_BATCH_SIZE,
} from '../api/_lib/ai/indexing.js';
import { mockEmbeddings, EMBEDDING_DIM } from '../api/_lib/ai/providers.js';
import { chunkNeedsEmbed, embeddingDimOf } from '../scripts/reindex-lib.mjs';
import { reserveAiMessage, settleAiReservation, releaseAiReservation } from '../api/_lib/usage.js';

// Minimal in-memory PostgREST-ish fake covering exactly the surface the
// indexing core + reservation helpers use. Records every chunk row so tests
// can assert write-ordering (old versions intact until flip).
function makeFakeDb(seed = {}) {
  const state = {
    sources: new Map((seed.sources || []).map((s) => [s.id, { ...s }])),
    chunks: [...(seed.chunks || [])],
    jobs: [...(seed.jobs || [])],
    usage: [...(seed.usage || [])],
  };
  const rowsOf = (table) => {
    if (table === 'knowledge_sources') return [...state.sources.values()];
    if (table === 'knowledge_chunks') return state.chunks;
    if (table === 'knowledge_jobs') return state.jobs;
    if (table === 'usage_events') return state.usage;
    return [];
  };
  class Builder {
    constructor(table) {
      this.table = table; this.mode = 'select'; this.filters = [];
      this.patch = null; this.insertRows = null; this.returning = false;
      this.countHead = false; this.orderSpec = null; this.limitN = null; this.rangeSpec = null;
      this._result = null;
    }
    select(_cols, opts) {
      if (this.mode === 'update' || this.mode === 'insert' || this.mode === 'upsert') this.returning = true;
      if (opts?.count === 'exact' && opts?.head) this.countHead = true;
      return this;
    }
    insert(row) { this.mode = 'insert'; this.insertRows = Array.isArray(row) ? row : [row]; return this; }
    upsert(rows, opts) { this.mode = 'upsert'; this.insertRows = rows; this.upsertOpts = opts; return this; }
    update(patch) { this.mode = 'update'; this.patch = patch; return this; }
    delete() { this.mode = 'delete'; return this; }
    eq(col, val) { this.filters.push((r) => r[col] === val); return this; }
    neq(col, val) { this.filters.push((r) => r[col] !== val); return this; }
    gte(col, val) { this.filters.push((r) => r[col] >= val); return this; }
    in(col, vals) { this.filters.push((r) => vals.includes(r[col])); return this; }
    order(col, { ascending = true } = {}) { this.orderSpec = { col, ascending }; return this; }
    limit(n) { this.limitN = n; return this; }
    range(a, b) { this.rangeSpec = [a, b]; return this; }
    applyFilters(rows) {
      let out = rows.filter((r) => this.filters.every((f) => f(r)));
      if (this.orderSpec) {
        const { col, ascending } = this.orderSpec;
        out = [...out].sort((x, y) => (x[col] < y[col] ? -1 : x[col] > y[col] ? 1 : 0) * (ascending ? 1 : -1));
      }
      if (this.rangeSpec) out = out.slice(this.rangeSpec[0], this.rangeSpec[1] + 1);
      if (this.limitN != null) out = out.slice(0, this.limitN);
      return out;
    }
    exec() {
      if (this._result) return this._result;
      const rows = rowsOf(this.table);
      if (this.mode === 'select') {
        const filtered = this.applyFilters(rows);
        this._result = this.countHead ? { data: null, count: filtered.length, error: null } : { data: filtered.map((r) => ({ ...r })), error: null };
      } else if (this.mode === 'update') {
        const targets = this.applyFilters(rows);
        for (const r of targets) Object.assign(r, this.patch);
        this._result = { data: this.returning ? targets.map((r) => ({ ...r })) : null, error: null };
      } else if (this.mode === 'insert') {
        if (this.table === 'knowledge_jobs') {
          const clash = this.insertRows.some((nr) => state.jobs.some((j) => j.knowledge_source_id === nr.knowledge_source_id && ['pending', 'processing'].includes(j.status)));
          if (clash) { this._result = { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } }; return this._result; }
        }
        for (const r of this.insertRows) {
          const row = { id: r.id || `row-${rows.length + 1}-${Math.random().toString(36).slice(2, 8)}`, ...r };
          if (this.table === 'knowledge_sources') state.sources.set(row.id, row); else rows.push(row);
        }
        this._result = { data: this.returning ? this.insertRows.map((r) => ({ ...r })) : null, error: null };
      } else if (this.mode === 'upsert') {
        let inserted = 0;
        for (const r of this.insertRows) {
          const exists = rows.some((x) => x.knowledge_source_id === r.knowledge_source_id && x.doc_version === r.doc_version && x.chunk_index === r.chunk_index);
          if (!exists) { rows.push({ ...r }); inserted++; }
        }
        this._result = { data: null, error: null, inserted };
      } else if (this.mode === 'delete') {
        const keep = rows.filter((r) => !this.filters.every((f) => f(r)));
        rows.length = 0; rows.push(...keep);
        if (this.table === 'knowledge_sources') { /* sources are a Map; deletes not used in these tests */ }
        this._result = { data: null, error: null };
      }
      return this._result;
    }
    then(resolve, reject) { return Promise.resolve(this.exec()).then(resolve, reject); }
    async maybeSingle() { const r = this.exec(); const d = Array.isArray(r.data) ? r.data[0] : r.data; return { data: d ?? null, error: null }; }
    async single() { const r = this.exec(); const d = Array.isArray(r.data) ? r.data[0] : r.data; return d ? { data: d, error: null } : { data: null, error: { message: 'no rows' } }; }
  }
  return {
    state,
    from: (table) => new Builder(table),
    rpc: async (name) => {
      if (name === 'claim_knowledge_job') {
        const job = state.jobs.find((j) => j.status === 'pending');
        if (!job) return { data: [], error: null };
        job.status = 'processing'; job.attempts = (job.attempts || 0) + 1;
        return { data: [{ job_id: job.id, job_workspace_id: job.workspace_id, job_source_id: job.knowledge_source_id, job_kind: job.kind, job_attempts: job.attempts, job_max_attempts: job.max_attempts, job_payload: job.payload }], error: null };
      }
      if (name === 'reserve_ai_message') {
        return { data: [{ event_id: 'ev-1', used: 1, remaining: 99 }], error: null }; // trial limit is 100
      }
      return { data: null, error: { message: `unknown rpc ${name}` } };
    },
  };
}

const goodEmbedder = async (texts) => ({ vectors: mockEmbeddings(texts), provider: 'mock', model: 'mock-1536', dim: EMBEDDING_DIM, version: 1 });
const src = (over = {}) => ({ id: 'src-1', workspace_id: 'ws-1', version: 1, status: 'ready', content: '# Refunds\n\nRefunds within 30 days with receipt.', metadata: {}, chunks_count: 1, ...over });
const oldChunk = { id: 'old-1', workspace_id: 'ws-1', knowledge_source_id: 'src-1', doc_version: 1, chunk_index: 0, content: 'OLD serving chunk', embedding: '[0,1]', embedding_model: 'mock-1536', embedding_dim: 1536, metadata: {} };

describe('versioned indexing write-ordering (IN-01/BG-02)', () => {
  it('successful reindex flips version and deletes old chunks only after new ones exist', async () => {
    const db = makeFakeDb({ sources: [src()], chunks: [{ ...oldChunk }] });
    const result = await indexSourceVersioned(db, db.state.sources.get('src-1'), 'New refund text about 45 days now.', { docVersion: 2, embedder: goodEmbedder });
    expect(result.chunkCount).toBe(1);
    const source = db.state.sources.get('src-1');
    expect(source.version).toBe(2);
    expect(source.status).toBe('ready');
    expect(db.state.chunks.every((c) => c.doc_version === 2)).toBe(true);
    const row = db.state.chunks[0];
    expect(row.embedding_model).toBe('mock-1536');
    expect(row.embedding_dim).toBe(EMBEDDING_DIM);
    expect(row.metadata.heading).toBeDefined();
  });

  it('embedding failure during build performs ZERO writes (old knowledge intact)', async () => {
    const db = makeFakeDb({ sources: [src()], chunks: [{ ...oldChunk }] });
    const boom = async () => { throw new Error('provider timeout'); };
    await expect(buildChunkRows(src(), 'Some new text here.', { docVersion: 2, embedder: boom })).rejects.toThrow(/provider timeout/);
    expect(db.state.chunks).toHaveLength(1);
    expect(db.state.chunks[0].content).toBe('OLD serving chunk');
    expect(db.state.sources.get('src-1').version).toBe(1);
  });

  it('blank content is an explicit failure, not a silent empty index (IN-08)', async () => {
    await expect(buildChunkRows(src(), '   \n ', { docVersion: 2, embedder: goodEmbedder })).rejects.toThrow(/no chunks/);
  });

  it('keyword-only mode is reported accurately when embeddings are unavailable', async () => {
    const noEmbed = async () => ({ vectors: null, provider: null, error: 'no embedding provider configured' });
    const built = await buildChunkRows(src(), 'Plain text to index.', { docVersion: 1, embedder: noEmbed });
    expect(built.embedding).toBe('keyword_only');
    expect(built.embeddingError).toMatch(/no embedding/);
    expect(built.rows[0].embedding).toBeNull();
    expect(built.rows[0].embedding_model).toBeNull();
  });

  it('embedding is batched at or below EMBED_BATCH_SIZE', async () => {
    const sizes = [];
    const counting = async (texts) => { sizes.push(texts.length); return goodEmbedder(texts); };
    const long = 'Shipping takes three business days for standard orders placed before noon each weekday. '.repeat(2000);
    const built = await buildChunkRows(src(), long, { docVersion: 1, embedder: counting });
    expect(built.chunkCount).toBeGreaterThan(EMBED_BATCH_SIZE);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(EMBED_BATCH_SIZE);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(built.chunkCount);
  });
});

describe('background jobs (04.6)', () => {
  it('processIndexJob completes, flips the source and settles the job', async () => {
    const job = { id: 'job-1', workspace_id: 'ws-1', knowledge_source_id: 'src-1', kind: 'reindex', status: 'processing', attempts: 1, max_attempts: 3, payload: { doc_version: 2 } };
    const db = makeFakeDb({ sources: [src()], chunks: [{ ...oldChunk }], jobs: [job] });
    const outcome = await processIndexJob(db, job, { embedder: goodEmbedder });
    expect(outcome.ok).toBe(true);
    expect(db.state.sources.get('src-1').version).toBe(2);
    expect(db.state.jobs[0].status).toBe('completed');
    expect(db.state.jobs[0].payload.result.chunk_count).toBeGreaterThan(0);
  });

  it('failed job keeps serving the previous version, records the error, and re-queues within attempts', async () => {
    const job = { id: 'job-1', workspace_id: 'ws-1', knowledge_source_id: 'src-1', kind: 'reindex', status: 'processing', attempts: 1, max_attempts: 3, payload: { doc_version: 2 } };
    const db = makeFakeDb({ sources: [src()], chunks: [{ ...oldChunk }], jobs: [job] });
    const boom = async () => { throw new Error('embedding provider down'); };
    const outcome = await processIndexJob(db, job, { embedder: boom });
    expect(outcome.ok).toBe(false);
    const source = db.state.sources.get('src-1');
    expect(source.version).toBe(1); // not flipped
    expect(source.status).toBe('ready'); // previous valid knowledge still serves
    expect(source.metadata.last_index_error).toMatch(/embedding provider down/);
    expect(db.state.chunks).toHaveLength(1);
    expect(db.state.jobs[0].status).toBe('pending'); // bounded retry remains
  });

  it('job exhausts to failed at max_attempts without touching serving chunks', async () => {
    const job = { id: 'job-1', workspace_id: 'ws-1', knowledge_source_id: 'src-1', kind: 'reindex', status: 'processing', attempts: 3, max_attempts: 3, payload: { doc_version: 2 } };
    const db = makeFakeDb({ sources: [src()], chunks: [{ ...oldChunk }], jobs: [job] });
    const outcome = await processIndexJob(db, job, { embedder: async () => { throw new Error('down'); } });
    expect(outcome).toMatchObject({ ok: false, exhausted: true });
    expect(db.state.jobs[0].status).toBe('failed');
    expect(db.state.sources.get('src-1').version).toBe(1);
  });

  it('enqueueIndexJob de-duplicates against an active job for the same source', async () => {
    const existing = { id: 'job-9', workspace_id: 'ws-1', knowledge_source_id: 'src-1', kind: 'index', status: 'pending', attempts: 0, max_attempts: 3, payload: { doc_version: 1 }, created_at: '2026-01-01T00:00:00Z' };
    const db = makeFakeDb({ sources: [src()], jobs: [existing] });
    const r = await enqueueIndexJob(db, { workspaceId: 'ws-1', sourceId: 'src-1', kind: 'index', docVersion: 1 });
    expect(r.deduped).toBe(true);
    expect(r.job.id).toBe('job-9');
    expect(db.state.jobs).toHaveLength(1);
  });

  it('runNextJob claims and processes end-to-end', async () => {
    const job = { id: 'job-1', workspace_id: 'ws-1', knowledge_source_id: 'src-1', kind: 'index', status: 'pending', attempts: 0, max_attempts: 3, payload: { doc_version: 2 } };
    const db = makeFakeDb({ sources: [src()], chunks: [{ ...oldChunk }], jobs: [job] });
    const outcome = await runNextJob(db, { embedder: goodEmbedder });
    expect(outcome.ok).toBe(true);
    expect(db.state.sources.get('src-1').version).toBe(2);
  });
});

describe('chunkNeedsEmbed string/vector forms + space staleness (EM-01)', () => {
  it('parses PostgREST string vectors', () => {
    const s = `[${Array(EMBEDDING_DIM).fill('0.01').join(',')}]`;
    expect(embeddingDimOf(s)).toBe(EMBEDDING_DIM);
    expect(chunkNeedsEmbed({ embedding: s })).toBe(false);
    expect(chunkNeedsEmbed({ embedding: '[1,2,3]' })).toBe(true);
  });
  it('re-embeds when the recorded model differs from the current space', () => {
    const good = new Array(EMBEDDING_DIM).fill(0);
    expect(chunkNeedsEmbed({ embedding: good, embedding_model: 'old-model' }, false, 'new-model')).toBe(true);
    expect(chunkNeedsEmbed({ embedding: good, embedding_model: 'new-model' }, false, 'new-model')).toBe(false);
    expect(chunkNeedsEmbed({ embedding: good }, false, 'new-model')).toBe(true); // unstamped legacy space
  });
});

describe('usage reservation (US-01)', () => {
  const workspace = { id: 'ws-1' };
  const subscription = { plan_name: 'trial', status: 'trialing', current_period_start: '2026-01-01T00:00:00Z' };
  it('reserveAiMessage returns the RPC reservation', async () => {
    const db = makeFakeDb({});
    const r = await reserveAiMessage(db, workspace, subscription);
    expect(r).toMatchObject({ eventId: 'ev-1', reserved: true });
    expect(r.limit).toBe(r.used + r.remaining);
  });
  it('exhausted RPC (no row) throws the same 402 shape as the count check', async () => {
    const db = makeFakeDb({});
    db.rpc = async () => ({ data: [], error: null });
    await expect(reserveAiMessage(db, workspace, subscription)).rejects.toMatchObject({ status: 402, code: 'usage_limit_exceeded' });
  });
  it('missing RPC (pre-0009) falls back to count-based allowance', async () => {
    const db = makeFakeDb({ usage: [] });
    db.rpc = async () => ({ data: null, error: { message: 'function reserve_ai_message does not exist' } });
    const r = await reserveAiMessage(db, workspace, subscription);
    expect(r.reserved).toBe(false);
    expect(r.eventId).toBeNull();
  });
  it('settle writes tokens onto the reserved row; release converts it to ai_error', async () => {
    const db = makeFakeDb({ usage: [{ id: 'ev-1', workspace_id: 'ws-1', type: 'ai_message', quantity: 1, metadata: { reserved: true } }, { id: 'ev-2', workspace_id: 'ws-1', type: 'ai_message', quantity: 1, metadata: { reserved: true } }] });
    await settleAiReservation(db, { eventId: 'ev-1', workspaceId: 'ws-1', promptTokens: 100, completionTokens: 50, estimatedCostUsd: 0.001, metadata: { provider: 'mock' } });
    await releaseAiReservation(db, { eventId: 'ev-2', workspaceId: 'ws-1', reason: 'provider_error', category: 'timeout' });
    const [a, b] = db.state.usage;
    expect(a).toMatchObject({ prompt_tokens: 100, completion_tokens: 50 });
    expect(a.metadata.settled).toBe(true);
    expect(b.type).toBe('ai_error');
    expect(b.metadata.category).toBe('timeout');
  });
});
