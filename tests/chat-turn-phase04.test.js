import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { runChatTurn, persistTurnMessages } from '../api/_lib/ai/chat-service.js';
import { logAiEvent, sanitizeLogFields } from '../api/_lib/ai/observability.js';

// ---------------------------------------------------------------------------
// Full mock chat lifecycle (TASK 04.22): runChatTurn against an in-memory
// fake DB + deterministic mock provider transport. Proves streaming
// verification buffering, truthful escalation, reservation settlement and
// summary caching end-to-end (live providers remain BLOCKED separately).
// ---------------------------------------------------------------------------

const GROUNDED_ANSWER = 'Refunds are available within 30 days of purchase with your original receipt.';
const UNGROUNDED_ANSWER = 'Refunds are available within 90 days of purchase with your original receipt. We also offer telepathy support on the moon.';
const FALLBACK = 'Let me connect you with a specialist.';

let savedEnv;
beforeEach(() => {
  savedEnv = { ...process.env };
  process.env.OPENAI_API_KEY = 'sk-test';
  delete process.env.ANTHROPIC_API_KEY; delete process.env.GEMINI_API_KEY; delete process.env.GOOGLE_AI_API_KEY;
  delete process.env.AI_FALLBACK_PROVIDERS; delete process.env.AI_PROVIDER;
});
afterEach(() => { for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_AI_API_KEY', 'AI_FALLBACK_PROVIDERS', 'AI_PROVIDER']) delete process.env[k]; Object.assign(process.env, savedEnv); });

function makeFakeDb({ rpcChunks = [], seedTickets = [], failTickets = false, reserveExhausted = false, messagesInsertError = null } = {}) {
  const state = {
    conversations: new Map([['conv-1', { id: 'conv-1', workspace_id: 'ws-1', status: 'open', metadata: {} }]]),
    messages: [], tickets: [...seedTickets],
    usage: [], sources: new Map([['src-1', { id: 'src-1', workspace_id: 'ws-1', views: 5 }], ['src-2', { id: 'src-2', workspace_id: 'ws-1', views: 0 }]]),
    rpcCalls: [], calls: [],
  };
  const tableRows = (t) => {
    if (t === 'conversations') return [...state.conversations.values()];
    if (t === 'messages') return state.messages;
    if (t === 'tickets') return state.tickets;
    if (t === 'usage_events') return state.usage;
    if (t === 'knowledge_sources') return [...state.sources.values()];
    if (t === 'subscriptions') return [{ workspace_id: 'ws-1', plan_name: 'trial', status: 'trialing', current_period_start: '2026-01-01T00:00:00Z', created_at: '2026-01-01T00:00:00Z' }];
    return [];
  };
  class Builder {
    constructor(table) { this.table = table; this.mode = 'select'; this.filters = []; this.patch = null; this.rowsIn = null; this.returning = false; this.limitN = null; this._res = null; }
    select() { if (this.mode !== 'select') this.returning = true; return this; }
    insert(rows) { this.mode = 'insert'; this.rowsIn = Array.isArray(rows) ? rows : [rows]; return this; }
    update(patch) { this.mode = 'update'; this.patch = patch; return this; }
    eq(col, val) {
      this.filters.push(col === 'metadata->>idem'
        ? (r) => r.metadata?.idem === val
        : (r) => r[col] === val);
      return this;
    }
    gte() { return this; } // created_at window: fake rows are always "recent"
    in(col, vals) { this.filters.push((r) => vals.includes(r[col])); return this; }
    order() { return this; }
    limit(n) { this.limitN = n; return this; }
    apply(rows) {
      let out = rows.filter((r) => this.filters.every((f) => f(r)));
      if (this.limitN != null) out = out.slice(0, this.limitN);
      return out;
    }
    exec() {
      if (this._res) return this._res;
      const rows = tableRows(this.table);
      if (this.mode === 'select') {
        this._res = { data: this.apply(rows).map((r) => ({ ...r })), error: null };
      } else if (this.mode === 'insert') {
        state.calls.push({ op: 'insert', table: this.table, rows: this.rowsIn });
        if (this.table === 'tickets' && failTickets) { this._res = { data: null, error: { message: 'tickets table unavailable' } }; return this._res; }
        if (this.table === 'messages' && messagesInsertError) { this._res = { data: null, error: messagesInsertError }; return this._res; }
        const inserted = this.rowsIn.map((r, i) => {
          const row = { id: r.id || `${this.table}-${rows.length + i + 1}`, created_at: new Date().toISOString(), ...r };
          if (this.table === 'conversations') state.conversations.set(row.id, row); else rows.push(row);
          return row;
        });
        this._res = { data: this.returning ? inserted : null, error: null };
      } else if (this.mode === 'update') {
        state.calls.push({ op: 'update', table: this.table, patch: this.patch });
        const targets = this.apply(rows);
        for (const r of targets) Object.assign(r, this.patch);
        this._res = { data: this.returning ? targets : null, error: null };
      }
      return this._res;
    }
    then(res, rej) { return Promise.resolve(this.exec()).then(res, rej); }
    async maybeSingle() { const r = this.exec(); return { data: (Array.isArray(r.data) ? r.data[0] : r.data) ?? null, error: null }; }
    async single() { const r = this.exec(); const d = Array.isArray(r.data) ? r.data[0] : r.data; return d ? { data: d, error: null } : { data: null, error: r.error || { message: 'no rows' } }; }
  }
  return {
    state,
    from: (table) => new Builder(table),
    rpc: async (name, args) => {
      state.rpcCalls.push({ name, args });
      if (name === 'reserve_ai_message') {
        if (reserveExhausted) return { data: [], error: null };
        const row = { id: 'ev-1', workspace_id: 'ws-1', type: 'ai_message', quantity: 1, metadata: { reserved: true } };
        state.usage.push(row);
        return { data: [{ event_id: 'ev-1', used: 1, remaining: 99 }], error: null };
      }
      if (name === 'match_knowledge_chunks') return { data: rpcChunks, error: null };
      return { data: null, error: { message: `unknown rpc ${name}` } };
    },
  };
}

const CHUNKS = [
  { id: 'ch-1', knowledge_source_id: 'src-1', source_title: 'Refunds', chunk_index: 0, content: 'Refunds are available within 30 days of purchase with your original receipt.', score: 0.9, embedding_model: 'text-embedding-3-small', doc_version: 1 },
  { id: 'ch-2', knowledge_source_id: 'src-2', source_title: 'Shipping', chunk_index: 0, content: 'Standard shipping takes 3 to 5 business days.', score: 0.4, embedding_model: 'text-embedding-3-small', doc_version: 1 },
];

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
function sseFor(text) {
  const words = text.split(' ');
  const events = words.map((w) => `data: ${JSON.stringify({ choices: [{ delta: { content: `${w} ` } }] })}\n\n`).join('');
  return `${events}data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } })}\n\ndata: [DONE]\n\n`;
}
function mockFetch({ answer = GROUNDED_ANSWER, chatStatus = 200 } = {}) {
  const calls = [];
  const fn = async (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ url: String(url), body });
    const u = String(url);
    if (u.includes('/embeddings')) return json({ data: [{ index: 0, embedding: Array(1536).fill(0.01) }] });
    if (u.includes('/chat/completions')) {
      if (chatStatus !== 200) return new Response('bad request', { status: chatStatus });
      const allText = (body?.messages || []).map((m) => m.content || '').join('\n');
      if (allText.includes('Summarize this support conversation')) return json({ choices: [{ message: { content: 'Summary: customer asked about refund windows.' } }], usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 }, model: 'gpt-4o-mini' });
      if (allText.includes('running summary')) return json({ choices: [{ message: { content: 'Summary: customer asked about refund windows and receipts.' } }], usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 }, model: 'gpt-4o-mini' });
      if (body.stream) return new Response(sseFor(answer), { headers: { 'Content-Type': 'text/event-stream' } });
      return json({ choices: [{ message: { content: answer } }], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 }, model: 'gpt-4o-mini' });
    }
    return json({}, 404);
  };
  fn.calls = calls;
  return fn;
}

const baseOpts = (over = {}) => ({
  workspace: { id: 'ws-1' },
  agent: { id: 'agent-1', name: 'Bot', ai_provider: 'openai', ai_model: undefined, escalation_threshold: 35, fallback_message: FALLBACK },
  settings: {},
  question: 'What is your refund policy?',
  history: [],
  conversation: null, // created by runChatTurn unless overridden
  channel: 'Playground',
  ...over,
});
const existingConv = () => ({ id: 'conv-1', workspace_id: 'ws-1', status: 'open', metadata: {} });

describe('runChatTurn lifecycle (04.12–04.17)', () => {
  it('grounded answer: persisted pair, verified citations, reservation settled with tokens', async () => {
    const db = makeFakeDb({ rpcChunks: CHUNKS });
    const fetchImpl = mockFetch();
    const r = await runChatTurn(baseOpts({ db, fetchImpl, conversation: existingConv() }));
    expect(r.escalated).toBe(false);
    expect(r.answer).toBe(GROUNDED_ANSWER);
    expect(r.citation_mode).toBe('verified');
    expect(r.citations.map((c) => c.chunk_id)).toContain('ch-1');
    expect(db.state.messages.map((m) => m.sender)).toEqual(['customer', 'ai']);
    const aiMsg = db.state.messages[1];
    expect(aiMsg.content).toBe(GROUNDED_ANSWER);
    expect(aiMsg.metadata.citation_mode).toBe('verified');
    const usage = db.state.usage[0];
    expect(usage.type).toBe('ai_message');
    expect(usage.prompt_tokens).toBe(20);
    expect(usage.metadata.settled).toBe(true);
    // retrieval was scoped to the query embedding space + agent
    const rpc = db.state.rpcCalls.find((c) => c.name === 'match_knowledge_chunks');
    expect(rpc.args.p_embedding_model).toBe('text-embedding-3-small');
    expect(rpc.args.p_agent_id).toBe('agent-1');
    expect(r.allowance).toMatchObject({ used: 1, limit: 100, remaining: 99 });
  });

  it('streaming supported: deltas emitted only AFTER persistence, joined text equals stored text (ST-01)', async () => {
    const db = makeFakeDb({ rpcChunks: CHUNKS });
    const fetchImpl = mockFetch();
    const seen = [];
    const r = await runChatTurn(baseOpts({
      db, fetchImpl, conversation: existingConv(), stream: true,
      onDelta: (d) => seen.push({ d, messagesAtEmit: db.state.messages.length }),
    }));
    expect(r.escalated).toBe(false);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((s) => s.messagesAtEmit === 2)).toBe(true); // both rows persisted before any delta
    expect(seen.map((s) => s.d).join('')).toBe(GROUNDED_ANSWER);
    expect(db.state.messages[1].content).toBe(GROUNDED_ANSWER);
  });

  it('streaming unsupported: NO deltas leak, persisted answer is the fallback, ticket claim is true (ST-01/ES-01)', async () => {
    const db = makeFakeDb({ rpcChunks: CHUNKS });
    const fetchImpl = mockFetch({ answer: UNGROUNDED_ANSWER });
    const deltas = [];
    const r = await runChatTurn(baseOpts({
      db, fetchImpl, conversation: existingConv(), stream: true,
      onDelta: (d) => deltas.push(d),
    }));
    expect(r.escalated).toBe(true);
    expect(r.escalation_reason).toBe('insufficient_groundedness');
    expect(deltas).toEqual([]); // draft never shown
    expect(r.answer).toContain(FALLBACK);
    expect(r.answer).toContain("I've opened a ticket");
    expect(r.ticket_id).toBeTruthy();
    expect(r.ticket_failed).toBe(false);
    const aiMsg = db.state.messages[1];
    expect(aiMsg.content).toBe(r.answer); // displayed == persisted
    expect(aiMsg.content).not.toContain('telepathy');
    const ticket = db.state.tickets[0];
    expect(ticket.metadata.draft_answer).toContain('telepathy'); // staff-only draft preserved
  });

  it('failed ticket creation: customer is NOT told a ticket exists (ES-01 critical)', async () => {
    const db = makeFakeDb({ rpcChunks: CHUNKS, failTickets: true });
    const fetchImpl = mockFetch({ answer: UNGROUNDED_ANSWER });
    const r = await runChatTurn(baseOpts({ db, fetchImpl, conversation: existingConv() }));
    expect(r.escalated).toBe(true);
    expect(r.ticket_failed).toBe(true);
    expect(r.ticket_id).toBeNull();
    expect(r.answer).not.toContain("I've opened a ticket");
    expect(r.answer).toContain("couldn't create a ticket");
  });

  it('existing open ticket is reused instead of duplicated (ES-02)', async () => {
    const db = makeFakeDb({ rpcChunks: CHUNKS, seedTickets: [{ id: 't-0', workspace_id: 'ws-1', conversation_id: 'conv-1', status: 'open' }] });
    const fetchImpl = mockFetch({ answer: UNGROUNDED_ANSWER });
    const r = await runChatTurn(baseOpts({ db, fetchImpl, conversation: existingConv() }));
    expect(r.ticket_id).toBe('t-0');
    expect(db.state.tickets).toHaveLength(1);
    expect(r.answer).toContain("I've opened a ticket"); // true: the existing ticket
  });

  it('no knowledge retrieved: escalates before any generation call, reservation released', async () => {
    const db = makeFakeDb({ rpcChunks: [] });
    const fetchImpl = mockFetch();
    const r = await runChatTurn(baseOpts({ db, fetchImpl, conversation: existingConv() }));
    expect(r.escalation_reason).toBe('no_knowledge_retrieved');
    expect(fetchImpl.calls.filter((c) => c.url.includes('/chat/completions'))).toHaveLength(0);
    expect(db.state.usage[0].type).toBe('ai_error'); // released, does not consume allowance
    expect(db.state.usage[0].metadata.reason).toBe('no_knowledge_retrieved');
  });

  it('irrelevant chunks (zero token overlap) escalate pre-generation without burning a model call', async () => {
    const db = makeFakeDb({ rpcChunks: [{ id: 'ch-x', knowledge_source_id: 'src-1', source_title: 'Zebra', chunk_index: 0, content: 'Zebra quantum flux capacitor maintenance schedule zebra.', score: 0.1, embedding_model: 'text-embedding-3-small', doc_version: 1 }] });
    const fetchImpl = mockFetch();
    const r = await runChatTurn(baseOpts({ db, fetchImpl, conversation: existingConv() }));
    expect(r.escalation_reason).toBe('no_relevant_knowledge');
    expect(fetchImpl.calls.filter((c) => c.url.includes('/chat/completions'))).toHaveLength(0);
  });

  it('Hinglish paisa-wapas question passes the relevance gate via expanded retrieval tokens', async () => {
    const db = makeFakeDb({ rpcChunks: CHUNKS });
    const fetchImpl = mockFetch();
    const r = await runChatTurn(baseOpts({ db, fetchImpl, conversation: existingConv(), question: 'Paisa wapas kab tak aayega?' }));
    expect(r.escalated).toBe(false);
    expect(r.answer).toBe(GROUNDED_ANSWER);
  });

  it('single generic shared token (number) does not pass the relevance gate', async () => {
    const db = makeFakeDb({
      rpcChunks: [
        { id: 'ch-n', knowledge_source_id: 'src-1', source_title: 'Refunds', chunk_index: 0, content: 'Share your order number or original receipt.', score: 0.5, embedding_model: 'text-embedding-3-small', doc_version: 1 },
      ],
    });
    const fetchImpl = mockFetch();
    const r = await runChatTurn(baseOpts({ db, fetchImpl, conversation: existingConv(), question: 'What is the CEO phone number?' }));
    expect(r.escalation_reason).toBe('no_relevant_knowledge');
    expect(fetchImpl.calls.filter((c) => c.url.includes('/chat/completions'))).toHaveLength(0);
  });

  it('provider 400: reservation released to ai_error, categorized error propagates', async () => {
    const db = makeFakeDb({ rpcChunks: CHUNKS });
    const fetchImpl = mockFetch({ chatStatus: 400 });
    const err = await runChatTurn(baseOpts({ db, fetchImpl, conversation: existingConv() })).catch((e) => e);
    expect(err.category).toBe('invalid_request');
    expect(db.state.usage[0].type).toBe('ai_error');
    expect(db.state.usage[0].metadata.category).toBe('invalid_request');
    expect(db.state.messages).toHaveLength(0); // nothing persisted for a failed turn
  });

  it('exhausted allowance: 402 before any retrieval or generation', async () => {
    const db = makeFakeDb({ rpcChunks: CHUNKS, reserveExhausted: true });
    const fetchImpl = mockFetch();
    const err = await runChatTurn(baseOpts({ db, fetchImpl, conversation: existingConv() })).catch((e) => e);
    expect(err).toMatchObject({ status: 402, code: 'usage_limit_exceeded' });
    expect(db.state.rpcCalls.filter((c) => c.name === 'match_knowledge_chunks')).toHaveLength(0);
    expect(fetchImpl.calls).toHaveLength(0);
  });

  it('Hindi human request escalates immediately without retrieval/generation (QU-01/ES-03)', async () => {
    const db = makeFakeDb({ rpcChunks: CHUNKS });
    const fetchImpl = mockFetch();
    const r = await runChatTurn(baseOpts({ db, fetchImpl, conversation: existingConv(), question: 'मुझे मानव से बात करनी है' }));
    expect(r.escalation_reason).toBe('customer_requested_human');
    expect(fetchImpl.calls).toHaveLength(0);
  });

  it('summary is generated once, cached on the conversation, then reused (CM-01)', async () => {
    const db = makeFakeDb({ rpcChunks: CHUNKS });
    const fetchImpl = mockFetch();
    const conv = existingConv();
    db.state.conversations.set('conv-1', conv);
    const hist = Array.from({ length: 16 }, (_, i) => ({ sender: i % 2 ? 'ai' : 'customer', content: `message ${i} about refunds and receipts` }));
    const r1 = await runChatTurn(baseOpts({ db, fetchImpl, conversation: conv, history: hist }));
    expect(r1.escalated).toBe(false);
    const cached = db.state.conversations.get('conv-1').metadata.summary_cache;
    expect(cached.covered).toBe(6);
    expect(cached.text).toContain('refund');

    const callsAfter1 = fetchImpl.calls.length;
    const hist2 = [...hist, { sender: 'customer', content: 'and the receipt?' }, { sender: 'ai', content: 'Yes, with your receipt.' }];
    const conv2 = db.state.conversations.get('conv-1');
    const r2 = await runChatTurn(baseOpts({ db, fetchImpl, conversation: conv2, history: hist2, question: 'What is your refund policy and receipt rule?' }));
    expect(r2.escalated).toBe(false);
    const turn2Texts = fetchImpl.calls.slice(callsAfter1).map((c) => JSON.stringify(c.body || ''));
    expect(turn2Texts.some((t) => t.includes('Summarize this support conversation'))).toBe(false); // cache hit: no re-summarization
    // summarization metering happened on turn 1 only
    expect(db.state.usage.filter((u) => u.type === 'summarization')).toHaveLength(1);
  });
});

describe('persistence idempotency races', () => {
  it('unique-conflict on insert resolves as deduped, not failure', async () => {
    const db = makeFakeDb({ messagesInsertError: { code: '23505', message: 'duplicate key' } });
    const r = await persistTurnMessages(db, { workspaceId: 'ws-1', conversation: { id: 'conv-1' }, question: 'q?', answer: 'a.' });
    expect(r.deduped).toBe(true);
  });
});

describe('observability privacy (OB-01)', () => {
  it('only allow-listed fields are emitted; content/secrets never reach logs', () => {
    const lines = [];
    const rec = logAiEvent('test_event', { question: 'SECRET-QUESTION', api_key: 'sk-secret', content: 'doc text', provider: 'openai', duration_ms: 42, correlation_id: 'cid-1' }, (l) => lines.push(l));
    expect(rec.question).toBeUndefined();
    expect(rec.api_key).toBeUndefined();
    expect(rec.content).toBeUndefined();
    expect(lines[0]).not.toContain('SECRET-QUESTION');
    expect(lines[0]).not.toContain('sk-secret');
    expect(rec.provider).toBe('openai');
    expect(sanitizeLogFields({ nested: { a: 1 }, chunks_count: 3 }).nested).toBeUndefined();
  });
});
