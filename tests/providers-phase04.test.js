import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  chat, chatWithFallback, streamChat, embed, mockEmbeddings,
  categorizeStatus, safeProviderMessage, ensureStartsWithUser, EMBEDDING_DIM,
} from '../api/_lib/ai/providers.js';
import { tryEmbed } from '../api/_lib/ai/rag.js';

const AI_KEYS = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_AI_API_KEY',
  'AI_COMPATIBLE_API_KEY', 'AI_PROVIDER', 'AI_FALLBACK_PROVIDERS', 'OPENAI_EMBEDDING_MODEL', 'GEMINI_EMBEDDING_MODEL'];
let savedEnv;
beforeEach(() => { savedEnv = { ...process.env }; for (const k of AI_KEYS) delete process.env[k]; });
afterEach(() => { for (const k of AI_KEYS) delete process.env[k]; Object.assign(process.env, savedEnv); });

const noSleep = async () => {};
const jsonRes = (obj, status = 200, headers = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const textRes = (txt, status = 200, headers = {}) =>
  new Response(txt, { status, headers: { 'Content-Type': 'text/plain', ...headers } });
const sseRes = (txt, status = 200) =>
  new Response(txt, { status, headers: { 'Content-Type': 'text/event-stream' } });

const OPENAI_OK = { choices: [{ message: { content: 'Hello from OpenAI' } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }, model: 'gpt-4o-mini' };
const ANTHROPIC_OK = { content: [{ type: 'text', text: 'Hello from Anthropic' }], usage: { input_tokens: 7, output_tokens: 3 }, model: 'claude-3-5-haiku-latest' };
const vec1536 = () => Array(EMBEDDING_DIM).fill(0.01);

async function collect(gen) { const out = []; for await (const d of gen) out.push(d); return out; }

describe('error normalization (PV-01)', () => {
  it('maps HTTP statuses to categories with sane retry/fallback policy', () => {
    expect(categorizeStatus(401).category).toBe('auth_error');
    expect(categorizeStatus(429)).toMatchObject({ category: 'rate_limited', retryable: true, fallbackEligible: true });
    expect(categorizeStatus(500)).toMatchObject({ category: 'unavailable', retryable: true });
    expect(categorizeStatus(400)).toMatchObject({ category: 'invalid_request', fallbackEligible: false });
    expect(categorizeStatus(501).category).toBe('unsupported');
    expect(categorizeStatus(408).category).toBe('timeout');
  });

  it('401 from provider: safe message to clients, raw detail server-side only', async () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    const fetchImpl = async () => textRes('SECRET-DETAIL invalid api key for org xyz', 401);
    const err = await chat({ provider: 'openai', messages: [{ role: 'user', content: 'hi' }], retries: 0, fetchImpl }).catch((e) => e);
    expect(err.category).toBe('auth_error');
    expect(err.detail).toContain('SECRET-DETAIL');
    expect(safeProviderMessage(err)).not.toContain('SECRET-DETAIL');
    expect(safeProviderMessage(err)).toMatch(/credentials/i);
  });

  it('429 honours Retry-After inside bounded retries', async () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    const delays = [];
    let calls = 0;
    const fetchImpl = async () => { calls++; return calls === 1 ? textRes('slow down', 429, { 'Retry-After': '2' }) : jsonRes(OPENAI_OK); };
    const r = await chat({ provider: 'openai', messages: [{ role: 'user', content: 'hi' }], retries: 1, fetchImpl, sleepImpl: async (ms) => { delays.push(ms); } });
    expect(r.text).toBe('Hello from OpenAI');
    expect(delays).toEqual([2000]);
    expect(calls).toBe(2);
  });

  it('persistent 500 exhausts bounded retries as unavailable', async () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    let calls = 0;
    const fetchImpl = async () => { calls++; return textRes('boom', 500); };
    const err = await chat({ provider: 'openai', messages: [{ role: 'user', content: 'hi' }], retries: 1, fetchImpl, sleepImpl: noSleep }).catch((e) => e);
    expect(err.category).toBe('unavailable');
    expect(calls).toBe(2);
  });
});

describe('response validation (PV-03)', () => {
  it('rejects empty completions as invalid_response', async () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    const fetchImpl = async () => jsonRes({ choices: [{ message: { content: '   ' } }] });
    const err = await chat({ provider: 'openai', messages: [{ role: 'user', content: 'hi' }], retries: 0, fetchImpl }).catch((e) => e);
    expect(err.category).toBe('invalid_response');
    expect(err.fallbackEligible).toBe(true);
  });

  it('rejects malformed shapes and non-JSON bodies', async () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    const noChoices = async () => jsonRes({ unexpected: true });
    await expect(chat({ provider: 'openai', messages: [{ role: 'user', content: 'hi' }], retries: 0, fetchImpl: noChoices })).rejects.toMatchObject({ category: 'invalid_response' });
    const notJson = async () => textRes('<html>nope</html>');
    await expect(chat({ provider: 'openai', messages: [{ role: 'user', content: 'hi' }], retries: 0, fetchImpl: notJson })).rejects.toMatchObject({ category: 'invalid_response' });
  });
});

describe('fallback policy (PV-04)', () => {
  it('bad-request (400) stops the chain without burning other providers', async () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    process.env.ANTHROPIC_API_KEY = 'sk-ant';
    process.env.AI_FALLBACK_PROVIDERS = 'anthropic';
    let anthropicCalls = 0;
    const fetchImpl = async (url) => {
      if (url.includes('anthropic')) { anthropicCalls++; return jsonRes(ANTHROPIC_OK); }
      return textRes('unknown model', 400);
    };
    const err = await chatWithFallback({ agent: { ai_provider: 'openai' }, messages: [{ role: 'user', content: 'hi' }], fetchImpl, sleepImpl: noSleep }).catch((e) => e);
    expect(err.category).toBe('invalid_request');
    expect(anthropicCalls).toBe(0);
  });

  it('transient 500 advances to the next provider and reports fallbackUsed', async () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    process.env.ANTHROPIC_API_KEY = 'sk-ant';
    process.env.AI_FALLBACK_PROVIDERS = 'anthropic';
    const fetchImpl = async (url) => (url.includes('anthropic') ? jsonRes(ANTHROPIC_OK) : textRes('boom', 500));
    // chat() inside the chain uses default retries=2; sleepImpl keeps it fast.
    const r = await chatWithFallback({ agent: { ai_provider: 'openai' }, messages: [{ role: 'user', content: 'hi' }], fetchImpl, sleepImpl: noSleep });
    expect(r.text).toBe('Hello from Anthropic');
    expect(r.fallbackUsed).toBe(true);
    expect(r.attempts[0]).toMatchObject({ provider: 'openai', category: 'unavailable' });
  });
});

describe('adapter conversation shaping (PV-07)', () => {
  it('ensureStartsWithUser merges leading assistant turns', () => {
    const out = ensureStartsWithUser([
      { role: 'system', content: 'S' },
      { role: 'assistant', content: 'old answer' },
      { role: 'user', content: 'new question' },
    ]);
    expect(out[0].role).toBe('user');
    expect(out[0].content).toContain('old answer');
    expect(out[0].content).toContain('new question');
  });

  it('anthropic adapter never sends an assistant-first conversation', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant';
    let sentBody = null;
    const fetchImpl = async (url, opts) => { sentBody = JSON.parse(opts.body); return jsonRes(ANTHROPIC_OK); };
    await chat({
      provider: 'anthropic',
      messages: [
        { role: 'system', content: 'S' },
        { role: 'assistant', content: 'previous answer' },
        { role: 'user', content: 'follow-up?' },
      ],
      retries: 0, fetchImpl,
    });
    expect(sentBody.messages[0].role).toBe('user');
    expect(sentBody.messages[0].content).toContain('previous answer');
  });
});

describe('streaming (PV-05/PV-06)', () => {
  it('parses CRLF-framed OpenAI SSE and reports usage', async () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    const sse = [
      'data: {"choices":[{"delta":{"content":"Hel"}}]}',
      'data: {"choices":[{"delta":{"content":"lo"}}]}',
      'data: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":1,"total_tokens":4}}',
      'data: [DONE]',
    ].join('\r\n\r\n') + '\r\n\r\n';
    let final = null;
    const parts = await collect(streamChat({
      provider: 'openai', messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: async () => sseRes(sse), onFinal: (f) => { final = f; },
    }));
    expect(parts.join('')).toBe('Hello');
    expect(final.usage).toEqual({ promptTokens: 3, completionTokens: 1, totalTokens: 4 });
  });

  it('anthropic stream totals tokens (prompt + completion)', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant';
    const sse = [
      'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":11,"output_tokens":0}}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi"}}',
      'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":4}}',
      'event: message_stop\ndata: {"type":"message_stop"}',
    ].join('\n\n') + '\n\n';
    let final = null;
    const parts = await collect(streamChat({
      provider: 'anthropic', messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: async () => sseRes(sse), onFinal: (f) => { final = f; },
    }));
    expect(parts.join('')).toBe('Hi');
    expect(final.usage).toEqual({ promptTokens: 11, completionTokens: 4, totalTokens: 15 });
  });

  it('stream without a readable body is invalid_response, not a crash', async () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    const fetchImpl = async () => ({ ok: true, status: 200, body: null });
    const err = await collect(streamChat({ provider: 'openai', messages: [{ role: 'user', content: 'hi' }], fetchImpl })).catch((e) => e);
    expect(err.category).toBe('invalid_response');
  });
});

describe('embeddings (EM-02/EM-03)', () => {
  it('rejects vectors whose dimension disagrees with the registered model dimension', async () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    const fetchImpl = async () => jsonRes({ data: [{ index: 0, embedding: [0.1, 0.2, 0.3] }] });
    const err = await embed({ provider: 'openai', texts: ['hello'], retries: 0, fetchImpl }).catch((e) => e);
    expect(err.category).toBe('invalid_response');
    expect(err.detail).toMatch(/dimension mismatch/);
  });

  it('rejects count mismatches and accepts a well-formed 1536 batch', async () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    const short = async () => jsonRes({ data: [{ index: 0, embedding: vec1536() }] });
    await expect(embed({ provider: 'openai', texts: ['a', 'b'], retries: 0, fetchImpl: short })).rejects.toMatchObject({ category: 'invalid_response' });
    const ok = async () => jsonRes({ data: [{ index: 1, embedding: vec1536() }, { index: 0, embedding: vec1536() }] });
    const vectors = await embed({ provider: 'openai', texts: ['a', 'b'], retries: 0, fetchImpl: ok });
    expect(vectors).toHaveLength(2);
    expect(vectors[0]).toHaveLength(EMBEDDING_DIM);
  });

  it('tryEmbed advances past a dimension-mismatched provider and stamps the space', async () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    process.env.GEMINI_API_KEY = 'g-test';
    // gemini-embedding-001 supports outputDimensionality truncation to the
    // 1536-dim store dimension; the default text-embedding-004 (768) cannot
    // feed this schema and keyword fallback applies instead.
    process.env.GEMINI_EMBEDDING_MODEL = 'gemini-embedding-001';
    const fetchImpl = async (url, opts) => {
      if (url.includes('batchEmbedContents')) {
        const n = JSON.parse(opts.body).requests.length;
        return jsonRes({ embeddings: Array.from({ length: n }, () => ({ values: vec1536() })) });
      }
      return jsonRes({ data: [{ index: 0, embedding: [1, 2, 3] }] }); // openai: wrong dim
    };
    const r = await tryEmbed(['hello'], { fetchImpl });
    expect(r.provider).toBe('gemini');
    expect(r.model).toBeTruthy();
    expect(r.dim).toBe(EMBEDDING_DIM);
    expect(r.space).toMatch(/^gemini:/);
    expect(r.vectors[0]).toHaveLength(EMBEDDING_DIM);
  });
});

describe('mockEmbeddings (deterministic test double)', () => {
  it('is deterministic, correctly sized and unit-normalized', () => {
    const a = mockEmbeddings(['hello']);
    const b = mockEmbeddings(['hello']);
    const c = mockEmbeddings(['different']);
    expect(a).toEqual(b);
    expect(a[0]).toHaveLength(EMBEDDING_DIM);
    expect(a[0]).not.toEqual(c[0]);
    const norm = Math.sqrt(a[0].reduce((s, n) => s + n * n, 0));
    expect(norm).toBeCloseTo(1, 6);
  });
});
