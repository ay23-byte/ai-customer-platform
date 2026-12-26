// Minimal in-memory Supabase-like client for Phase 05 unit tests.
// Supports the chain shapes used by the integration modules/handlers:
// select/eq/in/lte/gte/order/limit/range, insert/update/delete,
// single()/maybeSingle(), count:'exact'. Enforces the unique indexes that
// migration 0010 declares for the tables under test.

const UNIQUE = {
  event_outbox: [['workspace_id', 'idempotency_key']],
  webhook_deliveries: [['endpoint_id', 'event_id']],
  email_deliveries: [['workspace_id', 'dedupe_key']],
  api_keys: [['key_hash']],
  integration_connections: [['workspace_id', 'connector']],
  incoming_events: [['connector', 'workspace_id', 'external_event_id']],
};

let counter = 0;

function resolvePath(row, col) {
  const m = /^(\w+)(?:->>(\w+))?$/.exec(col);
  if (!m) return row[col];
  if (!m[2]) return row[m[1]];
  const base = row[m[1]];
  return base && typeof base === 'object' ? base[m[2]] : undefined;
}

class Builder {
  constructor(db, table) {
    this.db = db;
    this.table = table;
    this.op = 'select';
    this.filters = [];
    this.orderSpec = null;
    this.limitN = null;
    this.rangeSpec = null;
    this.payload = null;
    this.wantCount = false;
    this.returning = false;
  }
  select(cols, opts) {
    if (this.op === 'select') this.wantCount = Boolean(opts?.count === 'exact' || opts?.head);
    else this.returning = true;
    void cols;
    return this;
  }
  insert(row) { this.op = 'insert'; this.payload = Array.isArray(row) ? row : [row]; return this; }
  upsert(rows, opts = {}) {
    this.op = 'upsert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    this.onConflict = String(opts.onConflict || '').split(',').map((s) => s.trim()).filter(Boolean);
    return this;
  }
  update(patch) { this.op = 'update'; this.payload = patch; return this; }
  delete() { this.op = 'delete'; return this; }
  eq(col, val) { this.filters.push((r) => resolvePath(r, col) === val); return this; }
  neq(col, val) { this.filters.push((r) => r[col] !== val); return this; }
  in(col, vals) { this.filters.push((r) => vals.includes(resolvePath(r, col))); return this; }
  lte(col, val) { this.filters.push((r) => String(r[col]) <= String(val)); return this; }
  gte(col, val) { this.filters.push((r) => String(r[col]) >= String(val)); return this; }
  gt(col, val) { this.filters.push((r) => String(r[col]) > String(val)); return this; }
  order(col, { ascending = true } = {}) { this.orderSpec = { col, ascending }; return this; }
  limit(n) { this.limitN = n; return this; }
  range(a, b) { this.rangeSpec = [a, b]; return this; }

  _rows() {
    const all = this.db.tables[this.table] || (this.db.tables[this.table] = []);
    let rows = all.filter((r) => this.filters.every((f) => f(r)));
    if (this.orderSpec) {
      const { col, ascending } = this.orderSpec;
      rows = [...rows].sort((a, b) => {
        const cmp = String(a[col] ?? '').localeCompare(String(b[col] ?? ''));
        return ascending ? cmp : -cmp;
      });
    }
    return rows;
  }

  _conflict(candidate) {
    for (const keys of UNIQUE[this.table] || []) {
      if (keys.some((k) => candidate[k] === null || candidate[k] === undefined)) continue;
      const clash = (this.db.tables[this.table] || []).some((r) => keys.every((k) => r[k] === candidate[k]));
      if (clash) return true;
    }
    return false;
  }

  _exec() {
    const all = this.db.tables[this.table] || (this.db.tables[this.table] = []);
    if (this.op === 'insert') {
      const inserted = [];
      for (const row of this.payload) {
        const full = { id: row.id || `row-${++counter}`, created_at: row.created_at || new Date().toISOString(), ...row };
        // Column defaults the real schema declares (migration 0010).
        if (this.table === 'webhook_deliveries') {
          full.status = full.status || 'pending';
          full.attempts = full.attempts ?? 0;
          full.next_attempt_at = full.next_attempt_at || new Date().toISOString();
        }
        if (this.table === 'email_deliveries') {
          full.status = full.status || 'queued';
          full.attempts = full.attempts ?? 0;
          full.next_attempt_at = full.next_attempt_at || new Date().toISOString();
        }
        if (this._conflict(full)) {
          return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
        }
        all.push(full);
        inserted.push({ ...full });
      }
      return { data: this.returning ? inserted : null, error: null, count: inserted.length };
    }
    if (this.op === 'upsert') {
      const keys = this.onConflict && this.onConflict.length ? this.onConflict : ['id'];
      const out = [];
      for (const row of this.payload) {
        const clashIdx = all.findIndex((r) => keys.every((k) => r[k] === row[k] && row[k] !== undefined));
        if (clashIdx >= 0) {
          Object.assign(all[clashIdx], row);
          out.push({ ...all[clashIdx] });
        } else {
          const full = { id: row.id || `row-${++counter}`, created_at: row.created_at || new Date().toISOString(), ...row };
          all.push(full);
          out.push({ ...full });
        }
      }
      return { data: this.returning ? out : null, error: null, count: out.length };
    }
    if (this.op === 'update') {
      const matched = this._rows();
      for (const r of matched) Object.assign(r, this.payload);
      return { data: this.returning ? matched.map((r) => ({ ...r })) : null, error: null, count: matched.length };
    }
    if (this.op === 'delete') {
      const matched = new Set(this._rows());
      this.db.tables[this.table] = all.filter((r) => !matched.has(r));
      return { data: null, error: null, count: matched.size };
    }
    let rows = this._rows();
    const count = rows.length;
    if (this.rangeSpec) rows = rows.slice(this.rangeSpec[0], this.rangeSpec[1] + 1);
    if (this.limitN != null) rows = rows.slice(0, this.limitN);
    return { data: rows.map((r) => ({ ...r })), error: null, count };
  }

  async single() {
    const res = this._exec();
    if (res.error) return res;
    const row = Array.isArray(res.data) ? res.data[0] : res.data;
    if (!row) return { data: null, error: { code: 'PGRST116', message: 'no rows' } };
    return { data: row, error: null, count: res.count };
  }
  async maybeSingle() {
    const res = this._exec();
    if (res.error) return res;
    const row = Array.isArray(res.data) ? res.data[0] : res.data;
    return { data: row || null, error: null, count: res.count };
  }
  then(onF, onR) { return Promise.resolve(this._exec()).then(onF, onR); }
}

export class FakeDb {
  constructor(seed = {}) {
    this.tables = {};
    for (const [name, rows] of Object.entries(seed)) this.tables[name] = rows.map((r) => ({ ...r }));
  }
  from(table) { return new Builder(this, table); }
  rows(table) { return this.tables[table] || []; }
  async rpc() { return { data: null, error: null }; }
}
