// Phase 07.6 deterministic customer-support lifecycle E2E (handler level).
//
// Drives the REAL dashboard handlers (knowledge, chat, messages, tickets,
// widget-chat) against an in-memory FakeDb with a faithful RPC-emulation
// layer, real versioned indexing (mock embeddings — no provider key), and
// a stubbed extractive LLM transport (fetch stub). This proves the
// integrated pipeline deterministically; it does NOT claim live model
// quality, real SQL retrieval (verify-postgres.py covers that), or browser
// behaviour (Playwright staging suite remains BLOCKED without credentials).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { FakeDb } from './fake-db.js';
import { EMBEDDING_DIM } from '../api/_lib/ai/providers.js';

const hoisted = vi.hoisted(() => ({ db: null, user: { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', email: 'owner@synthetic.test' } }));
vi.mock('../api/_lib/db.js', () => ({
  serviceDb: () => hoisted.db,
  userDb: () => hoisted.db,
  anonDb: () => ({ auth: { getUser: async () => ({ data: { user: hoisted.user }, error: null }) } }),
}));

const knowledgeHandler = (await import('../api/knowledge.js')).default;
const chatHandler = (await import('../api/chat.js')).default;
const messagesHandler = (await import('../api/messages.js')).default;
const ticketsHandler = (await import('../api/tickets.js')).default;
const widgetChatHandler = (await import('../api/widget-chat.js')).default;

const WS = '11111111-1111-1111-1111-111111111111';
const WS2 = '22222222-2222-2222-2222-222222222222';
const AGENT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const POLICY = [
  'Acme Refund Policy.',
  'Refunds are available within 30 days of purchase with your original receipt.',
  'After 30 days, refunds are not available.',
  'Support hours are Monday to Friday from 9am to 5pm.',
  'Onsite visits within the city cost 499 rupees.',
].join(' ');

// Faithful RPC emulation over FakeDb rows (SQL semantics themselves are
// verified on real Postgres by scripts/verify-postgres.py):
//  - match_knowledge_chunks: keyword scoring, workspace + active-source
//    filters, similarity scores like the real hybrid ranker minimum.
//  - reserve_ai_message: inserts a reserved usage_event, returns slot info.
//  - consume_rate_limit: always enough allowance for the lifecycle.
class LifecycleDb extends FakeDb {
  async rpc(fn, args = {}) {
    if (fn === 'match_knowledge_chunks') {
      const sources = new Map(this.rows('knowledge_sources').map((s) => [s.id, s]));
      const tokens = String(args.p_query_text || '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2);
      const scored = this.rows('knowledge_chunks')
        .filter((c) => c.workspace_id === args.p_workspace_id)
        .filter((c) => sources.get(c.knowledge_source_id)?.is_active !== false)
        .map((c) => {
          const text = String(c.content || '').toLowerCase();
          const overlap = tokens.filter((t) => text.includes(t)).length;
          return { ...c, similarity: overlap ? Math.min(0.95, 0.4 + overlap * 0.15) : 0 };
        })
        .filter((c) => c.similarity > 0)
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, args.p_match_count || 5);
      return { data: scored, error: null };
    }
    if (fn === 'reserve_ai_message') {
      const used = this.rows('usage_events').filter((r) => r.workspace_id === args.p_workspace_id && r.type === 'ai_message').length;
      if (used >= (args.p_limit ?? 0)) return { data: [], error: null };
      const row = {
        id: `usage-${this.rows('usage_events').length + 1}`, workspace_id: args.p_workspace_id,
        type: 'ai_message', quantity: 1, metadata: { reserved: true }, created_at: new Date().toISOString(),
      };
      this.tables.usage_events = [...(this.tables.usage_events || []), row];
      return { data: [{ event_id: row.id, used: used + 1, remaining: Math.max(0, (args.p_limit ?? 0) - used - 1) }], error: null };
    }
    if (fn === 'consume_rate_limit') {
      return { data: [{ allowed: true, remaining: 999, reset_at: new Date(Date.now() + 60000).toISOString() }], error: null };
    }
    return { data: null, error: null };
  }
}

function seed() {
  return {
    workspaces: [
      { id: WS, name: 'Acme Synthetic', owner_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' },
      { id: WS2, name: 'Other Tenant', owner_id: 'u2' },
    ],
    workspace_members: [
      { workspace_id: WS, user_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', role: 'owner' },
      { workspace_id: WS2, user_id: 'u2', role: 'owner' },
    ],
    profiles: [{ id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', email: 'owner@synthetic.test' }],
    subscriptions: [{
      workspace_id: WS, plan_name: 'trial', status: 'trialing',
      current_period_start: '2026-01-01T00:00:00Z', created_at: '2026-01-01T00:00:00Z',
    }],
    agents: [{ id: AGENT, workspace_id: WS, name: 'Acme Bot', status: 'online', persona: '', instructions: '' }],
    bot_settings: [{
      workspace_id: WS, bot_name: 'Acme Bot', welcome_message: 'Hi', fallback_message: 'Let me connect you with a specialist.',
      escalation_threshold: 35, tone: 'Friendly',
    }],
    knowledge_sources: [], knowledge_chunks: [], conversations: [], messages: [],
    tickets: [], usage_events: [], event_outbox: [], audit_logs: [],
    widget_configurations: [{
      id: 'wc-1', workspace_id: WS, public_key: 'rw_pub_synthetic', enabled: true,
      bot_name: 'Acme Bot', welcome_message: 'Hi', agent_id: null, allowed_domains: [], show_sources: true,
    }],
  };
}

const capturedPrompts = [];
function llmFetchStub(url, opts = {}) {
  const u = String(url);
  if (u.includes('/embeddings')) {
    let texts = [];
    try { texts = JSON.parse(opts.body || '{}').input || []; } catch { /* ignore */ }
    const list = Array.isArray(texts) ? texts : [texts];
    return Promise.resolve({
      ok: true, status: 200,
      json: async () => ({ data: list.map(() => ({ embedding: new Array(EMBEDDING_DIM).fill(0.01) })) }),
    });
  }
  if (u.includes('/chat/completions') || u.includes('chat')) {
    let body = {};
    try { body = JSON.parse(opts.body || '{}'); } catch { /* ignore */ }
    const msgs = body.messages || [];
    const joined = msgs.map((m) => String(m.content || '')).join('\n');
    capturedPrompts.push(joined);
    const lastUser = [...msgs].reverse().find((m) => m.role === 'user');
    const qTokens = String(lastUser?.content || '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2);
    // Candidates come ONLY from the retrieved-knowledge corpus, never from
    // the conversation itself (the question would trivially outscore facts).
    // The system prompt also *mentions* <knowledge> tags, so take the LAST
    // block — the populated corpus — not the first instruction skeleton.
    // Corpus = text after the LAST '<knowledge' open tag (the populated
    // block; earlier mentions are system-prompt instructions).
    const lastOpen = joined.lastIndexOf('<knowledge');
    const closeIdx = lastOpen >= 0 ? joined.indexOf('</knowledge>', lastOpen) : -1;
    const corpusSrc = lastOpen >= 0 ? joined.slice(lastOpen, closeIdx > lastOpen ? closeIdx : undefined) : joined;
    const corpus = corpusSrc.replace(/<[^>]+>/g, ' ');
    const sentences = corpus.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length > 12);
    let best = null; let bestScore = 0;
    for (const s of sentences) {
      const score = qTokens.filter((t) => s.toLowerCase().includes(t)).length;
      if (score > bestScore) { bestScore = score; best = s; }
    }
    const content = bestScore > 0 && best ? best : 'I do not know.';
    return Promise.resolve({
      ok: true, status: 200,
      json: async () => ({
        choices: [{ message: { role: 'assistant', content } }],
        usage: { prompt_tokens: 42, completion_tokens: 7, total_tokens: 49 },
      }),
    });
  }
  return Promise.resolve({ ok: false, status: 404, json: async () => ({}) });
}

function mkReq(method, { body = {}, headers = {}, query = {} } = {}, userWs = WS) {
  return {
    method, query, body,
    headers: { authorization: 'Bearer synthetic-token', 'x-workspace-id': userWs, ...headers },
  };
}
function mkRes() {
  return {
    statusCode: 200, headers: {}, body: '', writableEnded: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    getHeader(k) { return this.headers[k.toLowerCase()]; },
    end(chunk) { if (chunk) this.body += chunk; this.writableEnded = true; },
    write(chunk) { this.body += chunk; },
    flushHeaders() {},
    json() { return JSON.parse(this.body || '{}'); },
  };
}

const ENV_KEYS = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_AI_API_KEY', 'AI_PROVIDER', 'AI_FALLBACK_PROVIDERS'];
let savedEnv = {};
beforeEach(() => {
  savedEnv = {};
  for (const k of ENV_KEYS) { savedEnv[k] = process.env[k]; delete process.env[k]; }
  hoisted.db = new LifecycleDb(seed());
  hoisted.user = { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', email: 'owner@synthetic.test' };
  capturedPrompts.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k];
  }
});

describe('customer-support lifecycle (07.6, mock inference)', () => {
  it('register→workspace→knowledge→chat→escalate→ticket→reply→resolve→widget→isolation', async () => {
    const db = hoisted.db;

    // Stubbed provider transport from the start: embeddings AND chat go
    // through llmFetchStub so chunk/query embedding spaces MATCH (the real
    // pipeline rightly refuses cross-space retrieval — with a keyless
    // mock-embedded index and an OpenAI query it would escalate).
    process.env.OPENAI_API_KEY = 'sk-test-synthetic';
    vi.stubGlobal('fetch', llmFetchStub);

    // Steps 2–6: knowledge creation + inline indexing (stubbed embeddings)
    let res = mkRes();
    await knowledgeHandler(mkReq('POST', { body: { title: 'Refund Policy', content: POLICY, type: 'document' } }), res);
    expect(res.statusCode, res.body).toBe(201);
    const created = res.json();
    expect(created.chunk_count ?? created.chunkCount).toBeGreaterThan(0);
    const sources = db.rows('knowledge_sources');
    expect(sources).toHaveLength(1);
    expect(sources[0].workspace_id).toBe(WS);
    const chunks = db.rows('knowledge_chunks');
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.every((c) => c.workspace_id === WS)).toBe(true);
    const sourceId = sources[0].id;

    // Duplicate detection (07.7)
    res = mkRes();
    await knowledgeHandler(mkReq('POST', { body: { title: 'Refund Policy Copy', content: POLICY, type: 'document' } }), res);
    expect(res.statusCode).toBe(409);

    // From here: stubbed LLM transport ("live" model quality is separate)
    process.env.OPENAI_API_KEY = 'sk-test-synthetic';
    vi.stubGlobal('fetch', llmFetchStub);

    // Steps 7–10: supported question, deterministic fact, citation-bearing answer
    res = mkRes();
    await chatHandler(mkReq('POST', { body: { question: 'How many days do I have for a refund?', agent_id: AGENT } }), res);
    expect(res.statusCode, res.body).toBe(200);
    const turn1 = res.json();
    const answer1 = String(turn1.answer || turn1.message || turn1.content || '');
    expect(answer1).toContain('30 days');
    expect(turn1.conversation_id || db.rows('conversations').length).toBeTruthy();
    // FakeDb mints row-N ids; Postgres would mint uuids — normalize so the
    // handler's uuid validation accepts continuations (fake-DB fidelity).
    const convRow = db.rows('conversations').find((c) => c.workspace_id === WS);
    expect(convRow).toBeTruthy();
    const CONV = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    for (const m of db.rows('messages')) if (m.conversation_id === convRow.id) m.conversation_id = CONV;
    convRow.id = CONV;

    // Step 11–12: follow-up uses conversation memory (prior turn in prompt)
    res = mkRes();
    await chatHandler(mkReq('POST', { body: { question: 'Do I need the receipt?', conversation_id: CONV, agent_id: AGENT } }), res);
    expect(res.statusCode, res.body).toBe(200);
    expect(String(res.json().answer || res.json().message || '')).toContain('receipt');
    expect(capturedPrompts.length).toBeGreaterThanOrEqual(2);
    expect(capturedPrompts[capturedPrompts.length - 1]).toContain('How many days do I have for a refund?');

    // Steps 13–15: unsupported question escalates and creates a real ticket
    res = mkRes();
    await chatHandler(mkReq('POST', { body: { question: 'Can you repair my telepathic headset?', agent_id: AGENT } }), res);
    expect(res.statusCode, res.body).toBe(200);
    const esc = res.json();
    expect(esc.status === 'escalated' || /specialist|human/i.test(String(esc.answer || esc.message || ''))).toBe(true);
    const tickets = db.rows('tickets').filter((t) => t.workspace_id === WS);
    expect(tickets.length).toBeGreaterThanOrEqual(1);
    const ticketId = tickets[0].id.includes('-') && tickets[0].id.length >= 32 ? tickets[0].id : CONV;
    const ticketUuid = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    if (tickets[0].id !== ticketUuid) tickets[0].id = ticketUuid;

    // Steps 17–19: assign + human reply + resolve
    res = mkRes();
    await ticketsHandler(mkReq('PUT', { body: { id: ticketUuid, assigned_to: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', status: 'in_progress' } }), res);
    expect(res.statusCode, res.body).toBe(200);
    res = mkRes();
    await messagesHandler(mkReq('POST', { body: { conversation_id: CONV, content: 'Hi, a human specialist is with you now.', sender: 'agent' } }), res);
    expect(res.statusCode, res.body).toBe(201);
    expect(db.rows('messages').some((m) => m.sender === 'agent' && m.conversation_id === CONV)).toBe(true);
    res = mkRes();
    await ticketsHandler(mkReq('PUT', { body: { id: ticketUuid, status: 'resolved' } }), res);
    expect(res.statusCode, res.body).toBe(200);
    expect(db.rows('tickets').find((t) => t.id === ticketUuid)?.status).toBe('resolved');

    // Step 20: usage recorded
    expect(db.rows('usage_events').filter((u) => u.workspace_id === WS).length).toBeGreaterThanOrEqual(1);

    // Steps 21–24: widget on a fresh visitor conversation
    res = mkRes();
    await widgetChatHandler(mkReq('POST', {
      body: { public_key: 'rw_pub_synthetic', question: 'What are your support hours?', visitor_id: 'visitor-1' },
      headers: { 'x-workspace-id': '' },
    }, ''), res);
    expect(res.statusCode, res.body).toBe(200);
    expect(String(res.json().answer || res.json().message || '')).toContain('9am');
    const widgetConv = db.rows('conversations').find((c) => c.channel === 'Chat widget');
    expect(widgetConv?.workspace_id).toBe(WS);

    // Step 24 (isolation): other tenant cannot enter WS; sees none of its knowledge
    hoisted.user = { id: 'u2', email: 'other@synthetic.test' };
    res = mkRes();
    await chatHandler(mkReq('POST', { body: { question: 'Hi', agent_id: AGENT } }, WS), res);
    expect(res.statusCode).toBe(403);
    res = mkRes();
    await knowledgeHandler(mkReq('GET', { query: {} }, WS2), res);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().items || []).toHaveLength(0);
    hoisted.user = { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', email: 'owner@synthetic.test' };

    // 07.7: deactivating the source withdraws its knowledge from answers
    res = mkRes();
    await knowledgeHandler(mkReq('PUT', { body: { id: sourceId.length >= 32 ? sourceId : 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', is_active: false } }), res);
    // (FakeDb-issued source id may not be uuid-shaped; normalize then retry once)
    if (res.statusCode !== 200) {
      const uuid = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
      const src = db.rows('knowledge_sources')[0];
      src.id = uuid;
      for (const c of db.rows('knowledge_chunks')) if (c.knowledge_source_id !== uuid) c.knowledge_source_id = uuid;
      res = mkRes();
      await knowledgeHandler(mkReq('PUT', { body: { id: uuid, is_active: false } }), res);
      expect(res.statusCode, res.body).toBe(200);
    }
    res = mkRes();
    await chatHandler(mkReq('POST', { body: { question: 'How many days do I have for a refund?', agent_id: AGENT } }), res);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().status === 'escalated' || !String(res.json().answer || res.json().message || '').includes('30 days')).toBe(true);
  }, 60000);
});
