import { describe, it, expect } from 'vitest';
import {
  exportTableQuery, fetchExportTable, soleOwnedWorkspaces, validateProfileUpdate, EXPORT_TABLES,
} from '../api/me.js';

// Recording fake: captures table + select cols + eq(column,value) pairs,
// and serves paged rows for range().
function fakeDb(pages = {}) {
  const calls = [];
  const chain = {
    _table: null, _cols: null, _eqs: [], _range: [0, 0],
    select(cols) { this._cols = cols; return this; },
    eq(col, val) { this._eqs.push([col, val]); return this; },
    order() { return this; },
    range(from, to) { this._range = [from, to]; return this; },
    then(resolve) {
      calls.push({ table: this._table, cols: this._cols, eqs: [...this._eqs], range: [...this._range] });
      const all = pages[this._table] || [];
      resolve({ data: all.slice(this._range[0], this._range[1] + 1), error: null });
    },
  };
  return {
    calls,
    from(table) { return Object.assign(Object.create(Object.getPrototypeOf(chain)), chain, { _table: table, _eqs: [], _range: [0, 0] }); },
  };
}

describe('exportTableQuery scoping (regression: eq value must be present)', () => {
  it('every table is filtered by an explicit workspace value', async () => {
    const db = fakeDb();
    for (const t of EXPORT_TABLES) {
      // awaiting the chain executes range-less thenable with default slice
      await exportTableQuery(db, t, 'ws-123').range(0, 0);
    }
    expect(db.calls).toHaveLength(EXPORT_TABLES.length);
    for (const c of db.calls) {
      expect(c.eqs).toHaveLength(1);
      const [col, val] = c.eqs[0];
      expect(val).toBe('ws-123');
      expect(col).toBe(c.table === 'workspaces' ? 'id' : 'workspace_id');
    }
  });

  it('knowledge_chunks export excludes embedding vectors', async () => {
    const db = fakeDb();
    await exportTableQuery(db, 'knowledge_chunks', 'ws-1').range(0, 0);
    expect(db.calls[0].cols).not.toContain('embedding');
    expect(db.calls[0].cols).toContain('content');
  });

  it('secrets-bearing tables are not exported', () => {
    for (const t of ['api_keys', 'webhook_endpoints', 'workspace_invites', 'processed_webhook_events']) {
      expect(EXPORT_TABLES).not.toContain(t);
    }
  });
});

describe('fetchExportTable batching', () => {
  it('pages through all rows in 1000-row batches', async () => {
    const rows = Array.from({ length: 2500 }, (_, i) => ({ id: i }));
    const db = fakeDb({ conversations: rows });
    const { rows: out, truncated } = await fetchExportTable(db, 'conversations', 'ws-9');
    expect(out).toHaveLength(2500);
    expect(truncated).toBe(false);
    expect(db.calls.map((c) => c.range)).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
    expect(db.calls.every((c) => c.eqs[0][1] === 'ws-9')).toBe(true);
  });

  it('empty table: single batch, no truncation', async () => {
    const db = fakeDb({ tickets: [] });
    const { rows, truncated } = await fetchExportTable(db, 'tickets', 'ws-9');
    expect(rows).toEqual([]);
    expect(truncated).toBe(false);
    expect(db.calls).toHaveLength(1);
  });
});

describe('soleOwnedWorkspaces', () => {
  it('flags only sole-owner memberships', () => {
    const rows = [
      { workspace_id: 'w1', workspace_name: 'One', role: 'owner', owner_count: 1 },
      { workspace_id: 'w2', workspace_name: 'Two', role: 'owner', owner_count: 2 },
      { workspace_id: 'w3', workspace_name: 'Three', role: 'admin', owner_count: 1 },
    ];
    expect(soleOwnedWorkspaces(rows)).toEqual([{ id: 'w1', name: 'One' }]);
  });
  it('tolerates missing counts/names', () => {
    expect(soleOwnedWorkspaces([{ workspace_id: 'w9', role: 'owner' }])).toEqual([{ id: 'w9', name: null }]);
    expect(soleOwnedWorkspaces([])).toEqual([]);
    expect(soleOwnedWorkspaces(undefined)).toEqual([]);
  });
});

describe('validateProfileUpdate', () => {
  it('accepts display_name (trimmed), https avatar, preference map', () => {
    expect(validateProfileUpdate({ display_name: '  Maya Chen ' })).toEqual({ display_name: 'Maya Chen' });
    expect(validateProfileUpdate({ avatar_url: 'https://cdn.example.com/a.png' })).toEqual({ avatar_url: 'https://cdn.example.com/a.png' });
    expect(validateProfileUpdate({ avatar_url: '' })).toEqual({ avatar_url: null });
    expect(validateProfileUpdate({ preferences: { email_notifications: true, digest: 'weekly' } }))
      .toEqual({ preferences: { email_notifications: true, digest: 'weekly' } });
  });
  it('rejects empty name, http avatar, bad preference shapes', () => {
    expect(() => validateProfileUpdate({ display_name: '   ' })).toThrow(/must not be empty/);
    expect(() => validateProfileUpdate({ avatar_url: 'http://x.example/a.png' })).toThrow(/https/);
    expect(() => validateProfileUpdate({ avatar_url: 'javascript:alert(1)' })).toThrow(/https/);
    expect(() => validateProfileUpdate({ preferences: [1] })).toThrow(/must be an object/);
    expect(() => validateProfileUpdate({ preferences: { 'Bad Key': true } })).toThrow(/invalid preference key/);
    expect(() => validateProfileUpdate({ preferences: { nested: { a: 1 } } })).toThrow(/boolean or short string/);
    expect(() => validateProfileUpdate({ preferences: { long: 'x'.repeat(101) } })).toThrow(/boolean or short string/);
  });
  it('ignores unknown top-level fields (no mass assignment)', () => {
    expect(validateProfileUpdate({ email: 'evil@example.com', role: 'owner', id: 'x' })).toEqual({});
  });
});
