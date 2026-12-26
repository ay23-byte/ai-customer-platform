import { describe, it, expect } from 'vitest';
import {
  parseReindexArgs, mockEmbed, chunkNeedsEmbed, reindexBatch, EMBEDDING_DIM,
} from '../scripts/reindex-lib.mjs';

const WS = '11111111-1111-4111-8111-111111111111';
const noSleep = async () => {};

// Chainable fake db: records updates incl. eq filters.
function fakeDb(rows, { updateError = null } = {}) {
  const calls = { updates: [] };
  return {
    calls,
    _rows: rows,
    from() {
      const q = {
        select: () => q,
        eq: () => q,
        is: () => q,
        order: () => q,
        range: async (from, to) => ({ data: rows.slice(from, to + 1), error: null }),
        update: (patch) => {
          const u = {
            _eqs: [],
            eq: (col, val) => { u._eqs.push([col, val]); return u; },
            then: (resolve) => { calls.updates.push({ patch, eqs: u._eqs }); resolve({ error: updateError }); },
          };
          return u;
        },
      };
      return q;
    },
  };
}

describe('parseReindexArgs', () => {
  it('accepts a fully-specified valid invocation', () => {
    const a = parseReindexArgs(['--workspace', WS, '--confirm', WS, '--dry-run', '--batch-size', '5', '--embedder', 'mock']);
    expect(a).toMatchObject({ workspaceId: WS, confirm: WS, dryRun: true, batchSize: 5, embedder: 'mock', force: false });
  });
  it('requires workspace + matching confirm (explicit authorization)', () => {
    expect(() => parseReindexArgs(['--confirm', WS])).toThrow(/--workspace/);
    expect(() => parseReindexArgs(['--workspace', WS])).toThrow(/--confirm/);
    expect(() => parseReindexArgs(['--workspace', WS, '--confirm', '22222222-2222-4222-8222-222222222222'])).toThrow(/must equal/);
  });
  it('validates uuids and numeric bounds', () => {
    expect(() => parseReindexArgs(['--workspace', 'not-a-uuid', '--confirm', WS])).toThrow(/valid UUID/);
    expect(() => parseReindexArgs(['--workspace', WS, '--confirm', WS, '--batch-size', '0'])).toThrow(/batch-size/);
    expect(() => parseReindexArgs(['--workspace', WS, '--confirm', WS, '--batch-size', '101'])).toThrow(/batch-size/);
    expect(() => parseReindexArgs(['--workspace', WS, '--confirm', WS, '--retries', '9'])).toThrow(/retries/);
    expect(() => parseReindexArgs(['--workspace', WS, '--confirm', WS, '--embedder', 'magic'])).toThrow(/embedder/);
    expect(() => parseReindexArgs(['--nope'])).toThrow(/unknown argument/);
  });
});

describe('mockEmbed (deterministic test embedder)', () => {
  it('is deterministic, dimension-correct and text-sensitive', () => {
    const a = mockEmbed(['hello']);
    const b = mockEmbed(['hello']);
    const c = mockEmbed(['other']);
    expect(a[0]).toEqual(b[0]);
    expect(a[0]).toHaveLength(EMBEDDING_DIM);
    expect(a[0]).not.toEqual(c[0]);
    expect(a[0].every((v) => Number.isFinite(v))).toBe(true);
  });
});

describe('chunkNeedsEmbed', () => {
  it('missing/malformed -> true; valid -> false unless forced', () => {
    const good = new Array(EMBEDDING_DIM).fill(0.1);
    expect(chunkNeedsEmbed({ embedding: null })).toBe(true);
    expect(chunkNeedsEmbed({ embedding: [1, 2] })).toBe(true);
    expect(chunkNeedsEmbed({ embedding: 'vec' })).toBe(true);
    expect(chunkNeedsEmbed({ embedding: good })).toBe(false);
    expect(chunkNeedsEmbed({ embedding: good }, true)).toBe(true);
  });
});

describe('reindexBatch', () => {
  const rows = [
    { id: 'c1', content: 'needs embed', embedding: null },
    { id: 'c2', content: 'already good', embedding: new Array(EMBEDDING_DIM).fill(0) },
    { id: 'c3', content: 'short vec', embedding: [0.1, 0.2] },
  ];

  it('dry-run writes nothing but reports the plan', async () => {
    const db = fakeDb(rows);
    const s = await reindexBatch({ db, workspaceId: WS, embed: mockEmbed, rows, dryRun: true, sleep: noSleep });
    expect(s).toMatchObject({ scanned: 3, planned: 2, skipped: 1, updated: 0, failed: 0 });
    expect(db.calls.updates).toHaveLength(0);
  });

  it('updates are scoped by id AND workspace_id, preserving valid rows', async () => {
    const db = fakeDb(rows);
    const s = await reindexBatch({ db, workspaceId: WS, embed: mockEmbed, rows, sleep: noSleep });
    expect(s).toMatchObject({ planned: 2, updated: 2, skipped: 1, failed: 0 });
    expect(db.calls.updates).toHaveLength(2);
    for (const u of db.calls.updates) {
      expect(u.patch.embedding).toHaveLength(EMBEDDING_DIM);
      expect(u.eqs).toContainEqual(['workspace_id', WS]);
      expect(u.eqs.some(([c]) => c === 'id')).toBe(true);
    }
    // c2 (valid) never written
    expect(db.calls.updates.flatMap((u) => u.eqs).some(([, v]) => v === 'c2')).toBe(false);
  });

  it('force re-embeds everything including valid rows', async () => {
    const db = fakeDb(rows);
    const s = await reindexBatch({ db, workspaceId: WS, embed: mockEmbed, rows, force: true, sleep: noSleep });
    expect(s).toMatchObject({ planned: 3, skipped: 0, updated: 3 });
  });

  it('dimension mismatch from embedder fails chunks before any write', async () => {
    const db = fakeDb(rows);
    const badEmbed = async () => [[0.1, 0.2]];
    const s = await reindexBatch({ db, workspaceId: WS, embed: badEmbed, rows, retries: 0, sleep: noSleep });
    expect(s).toMatchObject({ planned: 2, updated: 0, failed: 2 });
    expect(s.failures[0].error).toMatch(/dimension mismatch/);
    expect(db.calls.updates).toHaveLength(0);
  });

  it('embedder failures are counted, existing data untouched, retries honored', async () => {
    const db = fakeDb(rows);
    let attempts = 0;
    const flaky = async (texts) => {
      attempts++;
      if (attempts === 1) throw new Error('provider timeout');
      return mockEmbed(texts);
    };
    const s = await reindexBatch({ db, workspaceId: WS, embed: flaky, rows, retries: 2, sleep: noSleep });
    expect(s.failed).toBe(0);
    expect(s.updated).toBe(2);
    expect(attempts).toBeGreaterThanOrEqual(2);

    const db2 = fakeDb(rows);
    const dead = async () => { throw new Error('provider down'); };
    const s2 = await reindexBatch({ db: db2, workspaceId: WS, embed: dead, rows, retries: 1, sleep: noSleep });
    expect(s2).toMatchObject({ planned: 2, updated: 0, failed: 2 });
    expect(db2.calls.updates).toHaveLength(0);
    expect(s2.failures[0].error).toMatch(/provider down/);
  });

  it('update errors are counted as failed chunks, not thrown', async () => {
    const db = fakeDb(rows, { updateError: { message: 'permission denied' } });
    const s = await reindexBatch({ db, workspaceId: WS, embed: mockEmbed, rows, sleep: noSleep });
    expect(s).toMatchObject({ updated: 0, failed: 2 });
    expect(s.failures.every((f) => /permission denied/.test(f.error))).toBe(true);
  });
});
