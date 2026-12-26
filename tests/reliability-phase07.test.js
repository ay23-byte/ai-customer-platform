// Phase 07.19 controlled-failure / recovery tests (local doubles only):
//  - health readiness with hanging/unreachable DB (no false "ready")
//  - chat with no provider configured fails honestly (503, no fake answer)
//  - indexing job failure: retry-pending then failed, serving version intact
//  - duplicate knowledge submission rejected (no duplicate sources)
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { FakeDb } from './fake-db.js';

const hoisted = vi.hoisted(() => ({ db: null, anonDb: null, user: { id: 'u1', email: 'owner@synthetic.test' } }));
vi.mock('../api/_lib/db.js', () => ({
  serviceDb: () => hoisted.db,
  userDb: () => hoisted.db,
  anonDb: () => hoisted.anonDb,
}));

const healthHandler = (await import('../api/health.js')).default;
const chatHandler = (await import('../api/chat.js')).default;
const knowledgeHandler = (await import('../api/knowledge.js')).default;
const { processIndexJob } = await import('../api/_lib/ai/indexing.js');

const WS = '11111111-1111-1111-1111-111111111111';
const AGENT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ENV_KEYS = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_AI_API_KEY', 'AI_PROVIDER', 'AI_FALLBACK_PROVIDERS'];
let saved = {};
beforeEach(() => {
  saved = {};
  for (const k of ENV_KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  hoisted.anonDb = { auth: { getUser: async () => ({ data: { user: hoisted.user }, error: null }) } };
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  }
});
const mkRes = () => ({
  statusCode: 200, headers: {}, body: '',
  setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
  end(c) { if (c) this.body += c; },
  json() { return JSON.parse(this.body || '{}'); },
});
const req = (over = {}) => ({ method: 'GET', headers: {}, query: {}, body: {}, ...over });

describe('health readiness under DB failure (07.19/07.25)', () => {
  it('reports database_reachable=false (but stays live) when DB hangs', async () => {
    process.env.SUPABASE_URL = 'https://proj.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon';
    hoisted.anonDb = { from: () => ({ select: () => ({ limit: () => new Promise(() => {}) }) }) };
    const started = Date.now();
    const res = mkRes();
    await healthHandler(req(), res);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(res.statusCode).toBe(200);
    const j = res.json();
    expect(j.status).toBe('ok');
    expect(j.database_configured).toBe(true);
    expect(j.database_reachable).toBe(false);
    expect(typeof j.version).toBe('string');
  }, 15000);
  it('reports database_reachable=true when the probe query succeeds', async () => {
    process.env.SUPABASE_URL = 'https://proj.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon';
    hoisted.anonDb = { from: () => ({ select: () => ({ limit: async () => ({ data: [], error: null }) }) }) };
    const res = mkRes();
    await healthHandler(req(), res);
    expect(res.json().database_reachable).toBe(true);
  });
  it('reports reachable=false without credentials (no accidental DB call)', async () => {
    const res = mkRes();
    await healthHandler(req(), res);
    const j = res.json();
    expect(j.database_configured).toBe(false);
    expect(j.database_reachable).toBe(false);
  });
  it('treats seeded .env.example placeholders as NOT configured (07.24/07.25)', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://YOUR_PROJECT.supabase.co');
    vi.stubEnv('SUPABASE_ANON_KEY', 'your-anon-key');
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_...');
    const res = mkRes();
    await healthHandler(req(), res);
    const j = res.json();
    expect(j.database_configured).toBe(false);
    expect(j.database_reachable).toBe(false);
    expect(j.billing_configured).toBe(false);
  });
});

describe('honest failure when AI provider unavailable (07.19)', () => {
  it('chat returns 503 instead of fabricating an answer', async () => {
    hoisted.db = new FakeDb({
      workspaces: [{ id: WS, name: 'Acme' }],
      workspace_members: [{ workspace_id: WS, user_id: 'u1', role: 'owner' }],
      agents: [{ id: AGENT, workspace_id: WS, name: 'Bot', status: 'online' }],
      bot_settings: [{ workspace_id: WS, escalation_threshold: 35 }],
      subscriptions: [{ workspace_id: WS, plan_name: 'trial', status: 'trialing', current_period_start: '2026-01-01T00:00:00Z', created_at: '2026-01-01T00:00:00Z' }],
      conversations: [], messages: [], knowledge_sources: [], knowledge_chunks: [], tickets: [], usage_events: [],
    });
    const res = mkRes();
    await chatHandler(req({
      method: 'POST',
      headers: { authorization: 'Bearer t', 'x-workspace-id': WS },
      body: { question: 'What is the refund window?', agent_id: AGENT },
    }), res);
    expect(res.statusCode).toBe(503);
    expect(res.body).not.toContain('30 days');
  });
});

describe('indexing job failure recovery (07.19)', () => {
  const seedJobDb = () => new FakeDb({
    knowledge_sources: [{
      id: 'src-1', workspace_id: WS, title: 'Policy', version: 1, status: 'active',
      content: 'Refunds are available within 30 days of purchase with your original receipt. Support hours are Monday to Friday.',
    }],
    knowledge_jobs: [{ id: 'job-1', workspace_id: WS, knowledge_source_id: 'src-1', status: 'running', attempts: 1, max_attempts: 3 }],
    knowledge_chunks: [],
  });
  const throwingEmbedder = async () => { throw new Error('embed boom'); };

  it('first failure returns job to pending for retry; serving version intact', async () => {
    const db = seedJobDb();
    const outcome = await processIndexJob(db, {
      id: 'job-1', workspace_id: WS, knowledge_source_id: 'src-1', attempts: 1, max_attempts: 3, payload: { doc_version: 2 },
    }, { embedder: throwingEmbedder });
    expect(outcome.ok).toBe(false);
    expect(outcome.exhausted).toBe(false);
    const src = db.rows('knowledge_sources')[0];
    expect(src.version).toBe(1); // previously valid knowledge preserved
    expect(db.rows('knowledge_jobs')[0].status).toBe('pending');
  });
  it('failure at max attempts dead-letters the job as failed', async () => {
    const db = seedJobDb();
    const outcome = await processIndexJob(db, {
      id: 'job-1', workspace_id: WS, knowledge_source_id: 'src-1', attempts: 3, max_attempts: 3, payload: { doc_version: 2 },
    }, { embedder: throwingEmbedder });
    expect(outcome.ok).toBe(false);
    expect(outcome.exhausted).toBe(true);
    expect(db.rows('knowledge_sources')[0].version).toBe(1);
    expect(db.rows('knowledge_jobs')[0].status).toBe('failed');
  });
});

describe('knowledge duplicate guard (07.7/07.19)', () => {
  it('identical content twice yields 409 and a single source row', async () => {
    hoisted.db = new FakeDb({
      workspaces: [{ id: WS, name: 'Acme' }],
      workspace_members: [{ workspace_id: WS, user_id: 'u1', role: 'owner' }],
      knowledge_sources: [], knowledge_chunks: [], event_outbox: [],
    });
    const body = { title: 'Policy', content: 'Refunds are available within 30 days of purchase with your original receipt.', type: 'document' };
    const mk = () => req({
      method: 'POST',
      headers: { authorization: 'Bearer t', 'x-workspace-id': WS },
      body,
    });
    const r1 = mkRes(); await knowledgeHandler(mk(), r1);
    expect(r1.statusCode).toBe(201);
    const r2 = mkRes(); await knowledgeHandler(mk(), r2);
    expect(r2.statusCode).toBe(409);
    expect(hoisted.db.rows('knowledge_sources')).toHaveLength(1);
  });
});
