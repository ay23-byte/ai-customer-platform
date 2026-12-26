import { describe, it, expect } from 'vitest';
import {
  normalizeGroundedness, normalizeCitations, normalizeMetadata,
  turnIdempotencyKey, persistTurnMessages,
} from '../api/_lib/ai/chat-service.js';

// Minimal chainable fake for the PostgREST-ish surface persistTurnMessages
// uses: select(...).eq(...)...maybeSingle() and insert(rows).
function fakeDb({ existing = null, insertError = null } = {}) {
  const calls = { inserted: null, queries: [] };
  const chain = {
    select() { return chain; },
    eq(col, val) { calls.queries.push(['eq', col, val]); return chain; },
    gte(col, val) { calls.queries.push(['gte', col, val]); return chain; },
    limit() { return chain; },
    maybeSingle: async () => ({ data: existing }),
  };
  return {
    calls,
    from() {
      return {
        select: () => chain,
        insert: async (rows) => { calls.inserted = rows; return { error: insertError }; },
      };
    },
  };
}

const base = {
  workspaceId: 'ws-1',
  conversation: { id: 'conv-1' },
  question: 'How do refunds work?',
  answer: 'Refunds within 30 days.',
};

describe('normalizeGroundedness (numeric column guard)', () => {
  it('accepts numbers and {score} objects, clamps to [0,1]', () => {
    expect(normalizeGroundedness(0.42)).toBe(0.42);
    expect(normalizeGroundedness({ score: 0.9, supported: true })).toBe(0.9);
    expect(normalizeGroundedness(1.7)).toBe(1);
    expect(normalizeGroundedness(-0.5)).toBe(0);
    expect(normalizeGroundedness(0)).toBe(0);
  });
  it('rejects non-numeric / non-finite values to null (never throws into numeric col)', () => {
    for (const v of ['high', NaN, Infinity, undefined, null, {}, [], { score: 'x' }]) {
      expect(normalizeGroundedness(v)).toBeNull();
    }
  });
});

describe('normalizeCitations / normalizeMetadata', () => {
  it('citations: arrays pass (objects only), everything else -> []', () => {
    expect(normalizeCitations([{ chunk_id: 'a' }])).toEqual([{ chunk_id: 'a' }]);
    expect(normalizeCitations(null)).toEqual([]);
    expect(normalizeCitations(undefined)).toEqual([]);
    expect(normalizeCitations({ chunk_id: 'a' })).toEqual([]);
    expect(normalizeCitations([null, { chunk_id: 'b' }, 'x'])).toEqual([{ chunk_id: 'b' }]);
  });
  it('metadata: plain objects pass, arrays/scalars -> {}', () => {
    expect(normalizeMetadata({ a: 1 })).toEqual({ a: 1 });
    expect(normalizeMetadata([])).toEqual({});
    expect(normalizeMetadata('x')).toEqual({});
    expect(normalizeMetadata(null)).toEqual({});
  });
});

describe('turnIdempotencyKey', () => {
  it('is deterministic per workspace+conversation+question', () => {
    expect(turnIdempotencyKey('w', 'c', 'q')).toBe(turnIdempotencyKey('w', 'c', 'q'));
    expect(turnIdempotencyKey('w', 'c', 'q')).not.toBe(turnIdempotencyKey('w', 'c2', 'q'));
    expect(turnIdempotencyKey('w', 'c', 'q')).toHaveLength(32);
  });
});

describe('persistTurnMessages', () => {
  it('normal response: both rows stored with normalized fields + idem key', async () => {
    const db = fakeDb();
    const r = await persistTurnMessages(db, {
      ...base, groundedness: 0.75, citations: [{ chunk_id: 'k1' }], metadata: { source: 'test' },
    });
    expect(r.deduped).toBe(false);
    expect(db.calls.inserted).toHaveLength(2);
    const [customer, ai] = db.calls.inserted;
    expect(customer.sender).toBe('customer');
    expect(customer.conversation_id).toBe('conv-1');
    expect(customer.citations).toEqual([]);
    expect(customer.metadata.idem).toBe(r.idem);
    expect(ai.sender).toBe('ai');
    expect(ai.groundedness).toBe(0.75);
    expect(ai.citations).toEqual([{ chunk_id: 'k1' }]);
    expect(ai.metadata).toMatchObject({ source: 'test', idem: r.idem });
  });

  it('escalation response: object groundedness + missing citations normalize safely', async () => {
    const db = fakeDb();
    await persistTurnMessages(db, {
      ...base, groundedness: { score: 0.12, supported: false }, citations: undefined,
    });
    const [, ai] = db.calls.inserted;
    expect(ai.groundedness).toBe(0.12);
    expect(ai.citations).toEqual([]);
  });

  it('invalid metadata shapes become {} and injection screen is recorded', async () => {
    const db = fakeDb();
    await persistTurnMessages(db, {
      ...base, groundedness: 'high', citations: 'nope', metadata: [1, 2],
      injection: { flagged: true, reasons: ['x'] },
    });
    const [customer, ai] = db.calls.inserted;
    expect(ai.groundedness).toBeNull();
    expect(ai.citations).toEqual([]);
    expect(ai.metadata).not.toHaveProperty('0');
    expect(customer.metadata.injection_screen.flagged).toBe(true);
  });

  it('retry within window dedupes: existing customer message -> no insert', async () => {
    const db = fakeDb({ existing: { id: 'm-existing' } });
    const r = await persistTurnMessages(db, { ...base, groundedness: 0.5, citations: [] });
    expect(r.deduped).toBe(true);
    expect(db.calls.inserted).toBeNull();
    // the dedupe query was scoped to workspace + conversation + idem key
    expect(db.calls.queries).toContainEqual(['eq', 'metadata->>idem', r.idem]);
    expect(db.calls.queries).toContainEqual(['eq', 'workspace_id', 'ws-1']);
    expect(db.calls.queries).toContainEqual(['eq', 'conversation_id', 'conv-1']);
  });

  it('database failure throws explicitly (no false success)', async () => {
    const db = fakeDb({ insertError: { message: 'violates not-null constraint' } });
    await expect(persistTurnMessages(db, { ...base, groundedness: 0.5, citations: [] }))
      .rejects.toThrow(/message persistence failed: violates not-null constraint/);
  });

  it('missing conversation/workspace fails before any insert', async () => {
    const db = fakeDb();
    await expect(persistTurnMessages(db, { ...base, conversation: null }))
      .rejects.toThrow(/conversation is required/);
    await expect(persistTurnMessages(db, { ...base, workspaceId: '' }))
      .rejects.toThrow(/workspaceId is required/);
    expect(db.calls.inserted).toBeNull();
  });
});
