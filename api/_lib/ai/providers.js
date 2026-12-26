import { createHash } from 'node:crypto';
import { providerConfig, configuredProviders, parseProviderChain } from '../env.js';
import { notConfigured } from '../http.js';

// ---------------------------------------------------------------------------
// Provider abstraction (Phase 04 / TASK 04.2 + 04.15).
// One internal interface for chat / streaming / embeddings across adapters.
// Errors are NORMALIZED into categories with safe, user-facing messages;
// raw provider detail is kept in `error.detail` for server-side diagnostics
// only and is never sent to clients (handlers use safeProviderMessage()).
// ---------------------------------------------------------------------------

export const EMBEDDING_DIM = 1536; // matches vector(1536) in migrations
export const EMBEDDING_VERSION = 1; // bump when embedding inputs/preprocessing change

// Known embedding model dimensions. Used to reject mismatches BEFORE storing
// vectors: a model whose dimension isn't listed is validated against the
// store dimension by tryEmbed() instead. Equal dimensions do NOT imply equal
// spaces — see embeddingSpaceKey() and docs/EMBEDDING_COMPATIBILITY.md.
export const EMBEDDING_DIMS = {
  'text-embedding-3-small': 1536,
  'text-embedding-3-large': 3072,
  'text-embedding-ada-002': 1536,
  'text-embedding-004': 768,
  'gemini-embedding-001': 768,
  'embedding-001': 768,
};
export function expectedEmbeddingDim(model) {
  return EMBEDDING_DIMS[String(model || '')] ?? null;
}
export function embeddingSpaceKey(provider, model, version = EMBEDDING_VERSION) {
  return `${provider || 'unknown'}:${model || 'unknown'}:v${version}`;
}

const SAFE_MESSAGES = {
  timeout: 'The AI provider timed out — please try again.',
  rate_limited: 'The AI provider is rate-limited right now — please retry in a moment.',
  unavailable: 'The AI provider is temporarily unavailable — please try again.',
  auth_error: 'The AI provider rejected our server credentials — an administrator has been notified.',
  invalid_request: 'The AI request was rejected as invalid — please rephrase and retry.',
  invalid_response: 'The AI provider returned an unusable response — please retry.',
  unsupported: 'This provider does not support that capability.',
  not_configured: 'No AI provider is configured on this server.',
};

export class ProviderError extends Error {
  constructor(provider, message, status, { category = 'unavailable', retryable = false, fallbackEligible = true, detail = null } = {}) {
    super(message);
    this.provider = provider;
    this.status = status;
    this.category = category;
    this.retryable = retryable;
    this.fallbackEligible = fallbackEligible;
    this.detail = detail ?? message;
    this.code = category === 'not_configured' ? 'ai_provider_not_configured' : 'ai_provider_error';
  }
}

/** Category + retry/fallback policy for an HTTP status (see ledger PV-01/04). */
export function categorizeStatus(status) {
  if (status === 408) return { category: 'timeout', retryable: true, fallbackEligible: true };
  if (status === 429) return { category: 'rate_limited', retryable: true, fallbackEligible: true };
  if (status === 401 || status === 403) return { category: 'auth_error', retryable: false, fallbackEligible: true };
  if (status === 404) return { category: 'invalid_request', retryable: false, fallbackEligible: true };
  if (status === 501) return { category: 'unsupported', retryable: false, fallbackEligible: true };
  if (status >= 500) return { category: 'unavailable', retryable: true, fallbackEligible: true };
  if (status >= 400) return { category: 'invalid_request', retryable: false, fallbackEligible: false };
  return { category: 'unavailable', retryable: false, fallbackEligible: true };
}

export function providerErrorFromStatus(provider, status, detail) {
  const c = categorizeStatus(status);
  return new ProviderError(provider, SAFE_MESSAGES[c.category], status, { ...c, detail: detail || `provider responded ${status}` });
}

export function isNotConfiguredError(e) {
  return Boolean(e) && (e.category === 'not_configured' || /not_configured$/.test(String(e.code || '')));
}

/** Generic, leak-free message safe to show API clients for any AI failure. */
export function safeProviderMessage(e) {
  if (e instanceof ProviderError) return SAFE_MESSAGES[e.category] || SAFE_MESSAGES.unavailable;
  if (isNotConfiguredError(e)) return SAFE_MESSAGES.not_configured;
  if (e && typeof e.status === 'number' && e.status >= 400) return SAFE_MESSAGES[categorizeStatus(e.status).category];
  return SAFE_MESSAGES.unavailable;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseRetryAfterMs(res, capMs = 5000) {
  try {
    const v = res?.headers?.get?.('retry-after');
    if (!v) return null;
    const secs = Number(v);
    if (Number.isFinite(secs)) return Math.min(Math.max(secs, 0) * 1000, capMs);
    const when = Date.parse(v);
    if (Number.isFinite(when)) return Math.min(Math.max(when - Date.now(), 0), capMs);
  } catch { /* mocked headers may be absent */ }
  return null;
}

async function readBodySafe(res, cap = 300) {
  try { return (await res.text()).slice(0, cap); } catch { return ''; }
}

/** Fetch with timeout + bounded retries on 429/5xx/network errors.
 * Retries never exceed `retries` (default 2) and honour Retry-After (capped). */
async function fetchWithRetry(url, options, { timeoutMs = 30000, retries = 2, provider = 'unknown', fetchImpl = fetch, sleepImpl = sleep } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { ...options, signal: ctrl.signal });
      clearTimeout(t);
      if (!res || typeof res.status !== 'number') {
        throw new ProviderError(provider, SAFE_MESSAGES.invalid_response, 502, { category: 'invalid_response', retryable: attempt < retries, fallbackEligible: true, detail: 'fetch returned no HTTP response object' });
      }
      if (res.status === 429 || res.status >= 500) {
        const detail = await readBodySafe(res).catch(() => '');
        if (attempt < retries) {
          await sleepImpl(parseRetryAfterMs(res) ?? (300 * 2 ** attempt + Math.random() * 200));
          continue;
        }
        throw providerErrorFromStatus(provider, res.status, `HTTP ${res.status}: ${detail}`);
      }
      return res;
    } catch (e) {
      clearTimeout(t);
      if (e instanceof ProviderError) {
        if (e.retryable && attempt < retries) { await sleepImpl(300 * 2 ** attempt); continue; }
        throw e;
      }
      lastErr = e;
      const category = e?.name === 'AbortError' ? 'timeout' : 'unavailable';
      if (attempt < retries) { await sleepImpl(300 * 2 ** attempt); continue; }
      throw new ProviderError(provider, SAFE_MESSAGES[category], undefined, {
        category, retryable: true, fallbackEligible: true,
        detail: e?.name === 'AbortError' ? 'provider request timed out' : `provider request failed: ${e?.message || 'network error'}`,
      });
    }
  }
  throw lastErr;
}

// Approximate public list prices (USD per 1K tokens). Override via
// AI_PRICE_PER_1K_JSON={"openai:gpt-4o-mini":{"prompt":0.00015,"completion":0.0006}}
// so operators can keep estimates aligned with their contracts.
const DEFAULT_PRICES = {
  'openai:gpt-4o-mini': { prompt: 0.00015, completion: 0.0006 },
  'openai:gpt-4o': { prompt: 0.0025, completion: 0.01 },
  'anthropic:claude-3-5-haiku-latest': { prompt: 0.0008, completion: 0.004 },
  'anthropic:claude-3-5-sonnet-latest': { prompt: 0.003, completion: 0.015 },
  'gemini:gemini-2.0-flash': { prompt: 0.0001, completion: 0.0004 },
  'gemini:gemini-2.5-flash': { prompt: 0.0003, completion: 0.0025 },
};
export function estimateCostUsd(provider, model, usage = {}) {
  let table = {};
  try { table = JSON.parse(process.env.AI_PRICE_PER_1K_JSON || '{}'); } catch { table = {}; }
  const price = table[`${provider}:${model}`] || DEFAULT_PRICES[`${provider}:${model}`] || null;
  if (!price || !usage) return null;
  return ((usage.promptTokens || 0) / 1000) * price.prompt + ((usage.completionTokens || 0) / 1000) * price.completion;
}

function assertConfigured(testOverrides = {}) {
  const available = configuredProviders();
  if (!available.length && !testOverrides.force) throw notConfigured('AI provider (set OPENAI_API_KEY, ANTHROPIC_API_KEY or GEMINI_API_KEY)');
  return available;
}
export { assertConfigured };

/** Merge leading assistant turns into the first user turn. Anthropic and
 * Gemini require conversations to start with a user message; history splits
 * can otherwise produce assistant-first payloads that those APIs reject. */
export function ensureStartsWithUser(messages) {
  const convo = (messages || []).filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content ?? '') }));
  if (convo.length && convo[0].role === 'assistant') {
    const lead = [];
    while (convo.length && convo[0].role === 'assistant') lead.push(convo.shift().content);
    const joined = lead.join('\n');
    if (convo.length && convo[0].role === 'user') convo[0] = { role: 'user', content: `${joined}\n${convo[0].content}` };
    else convo.unshift({ role: 'user', content: joined });
  }
  return convo;
}

function invalidResponse(provider, detail) {
  return new ProviderError(provider, SAFE_MESSAGES.invalid_response, 502, { category: 'invalid_response', retryable: false, fallbackEligible: true, detail });
}

async function requireOk(res, provider) {
  if (!res?.ok) {
    const status = typeof res?.status === 'number' ? res.status : 502;
    throw providerErrorFromStatus(provider, status, `HTTP ${status}: ${await readBodySafe(res)}`);
  }
}

async function parseJsonSafe(res, provider) {
  try { return await res.json(); }
  catch { throw invalidResponse(provider, 'provider returned non-JSON body'); }
}

function requireUsableText(provider, text, detail) {
  if (typeof text !== 'string') throw invalidResponse(provider, detail || 'provider returned non-text completion');
  if (!text.trim()) throw invalidResponse(provider, detail || 'provider returned an empty completion');
  return text;
}

/**
 * Non-streaming chat completion across providers.
 * messages: [{role:'system'|'user'|'assistant', content}]
 * Returns { text, usage:{promptTokens,completionTokens,totalTokens}, model, provider, costUsd }
 */
export async function chat({ provider, model, messages, temperature = 0.2, maxTokens = 700, timeoutMs = 30000, retries = 2, fetchImpl = fetch, sleepImpl } = {}) {
  const conf = providerConfig(provider, { model });
  if (!conf || !conf.apiKey) throw notConfigured(`AI provider '${provider || 'openai'}'`);
  if (conf.name === 'anthropic') return chatAnthropic(conf, { messages, temperature, maxTokens, timeoutMs, retries, fetchImpl, sleepImpl });
  if (conf.name === 'gemini') return chatGemini(conf, { messages, temperature, maxTokens, timeoutMs, retries, fetchImpl, sleepImpl });

  const res = await fetchWithRetry(`${conf.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${conf.apiKey}` },
    body: JSON.stringify({ model: conf.model, messages, temperature, max_tokens: maxTokens }),
  }, { timeoutMs, retries, provider: conf.name, fetchImpl, sleepImpl });
  await requireOk(res, conf.name);
  const j = await parseJsonSafe(res, conf.name);
  if (!Array.isArray(j?.choices)) throw invalidResponse(conf.name, 'openai-compatible response missing choices array');
  const text = requireUsableText(conf.name, j.choices?.[0]?.message?.content, 'openai-compatible completion content missing');
  const usage = { promptTokens: j.usage?.prompt_tokens || 0, completionTokens: j.usage?.completion_tokens || 0, totalTokens: j.usage?.total_tokens || 0 };
  return { text, usage, model: j.model || conf.model, provider: conf.name, costUsd: estimateCostUsd(conf.name, conf.model, usage) };
}

async function chatAnthropic(conf, { messages, temperature, maxTokens, timeoutMs, retries, fetchImpl, sleepImpl }) {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const convo = ensureStartsWithUser(messages);
  const res = await fetchWithRetry(`${conf.baseUrl}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': conf.apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: conf.model, max_tokens: maxTokens, temperature, system, messages: convo }),
  }, { timeoutMs, retries, provider: 'anthropic', fetchImpl, sleepImpl });
  await requireOk(res, 'anthropic');
  const j = await parseJsonSafe(res, 'anthropic');
  if (!Array.isArray(j?.content)) throw invalidResponse('anthropic', 'anthropic response missing content array');
  const text = requireUsableText('anthropic', (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(''), 'anthropic completion had no text blocks');
  const usage = { promptTokens: j.usage?.input_tokens || 0, completionTokens: j.usage?.output_tokens || 0, totalTokens: (j.usage?.input_tokens || 0) + (j.usage?.output_tokens || 0) };
  return { text, usage, model: j.model || conf.model, provider: 'anthropic', costUsd: estimateCostUsd('anthropic', conf.model, usage) };
}

async function chatGemini(conf, { messages, temperature, maxTokens, timeoutMs, retries, fetchImpl, sleepImpl }) {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const contents = ensureStartsWithUser(messages).map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }],
  }));
  const res = await fetchWithRetry(`${conf.baseUrl}/models/${conf.model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': conf.apiKey },
    body: JSON.stringify({ contents, systemInstruction: system ? { parts: [{ text: system }] } : undefined, generationConfig: { temperature, maxOutputTokens: maxTokens } }),
  }, { timeoutMs, retries, provider: 'gemini', fetchImpl, sleepImpl });
  await requireOk(res, 'gemini');
  const j = await parseJsonSafe(res, 'gemini');
  const text = requireUsableText('gemini', j.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '', 'gemini completion had no text parts');
  const usage = { promptTokens: j.usageMetadata?.promptTokenCount || 0, completionTokens: j.usageMetadata?.candidatesTokenCount || 0, totalTokens: j.usageMetadata?.totalTokenCount || 0 };
  return { text, usage, model: conf.model, provider: 'gemini', costUsd: estimateCostUsd('gemini', conf.model, usage) };
}

/** Parse an SSE fetch Response body into {event, data, raw} objects.
 * Tolerates LF, CRLF and CR framing (some providers emit CRLF). `onActivity`
 * fires per network chunk so callers can implement idle timeouts. */
export async function* sseEvents(res, { provider = 'unknown', onActivity = null } = {}) {
  if (!res?.body || typeof res.body.getReader !== 'function') {
    throw invalidResponse(provider, 'provider stream has no readable body');
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const parseBlock = (block) => {
    let event = null; const dataLines = [];
    for (const line of block.split(/\r\n|\r|\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    const raw = dataLines.join('\n');
    let data = null;
    try { data = JSON.parse(raw); } catch { /* keep raw */ }
    return { event, data, raw };
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    onActivity?.();
    buf += decoder.decode(value, { stream: true });
    let m;
    const boundary = /\r\n\r\n|\n\n|\r\r/;
    while ((m = boundary.exec(buf)) !== null) {
      const block = buf.slice(0, m.index);
      buf = buf.slice(m.index + m[0].length);
      yield parseBlock(block);
    }
  }
  if (buf.trim()) yield parseBlock(buf);
}

/**
 * Streaming chat (OpenAI-compatible SSE + Anthropic SSE; Gemini via SSE too).
 * Yields text deltas; final event via callback {usage, model} if provided.
 * `timeoutMs` is the IDLE timeout (reset on every network chunk); the whole
 * stream is additionally capped at `overallTimeoutMs` (default 5 minutes).
 * Throws a categorized ProviderError for unusable streams.
 */
export async function* streamChat({ provider, model, messages, temperature = 0.2, maxTokens = 700, timeoutMs = 60000, overallTimeoutMs = 300_000, onFinal, fetchImpl = fetch } = {}) {
  const conf = providerConfig(provider, { model });
  if (!conf || !conf.apiKey) throw notConfigured(`AI provider '${provider || 'openai'}'`);
  const ctrl = new AbortController();
  let idleTimer; let overallTimer; let abortReason = null;
  const armTimers = () => {
    clearTimeout(idleTimer); clearTimeout(overallTimer);
    idleTimer = setTimeout(() => { abortReason = 'timeout'; ctrl.abort(); }, timeoutMs);
    overallTimer = setTimeout(() => { abortReason = 'timeout'; ctrl.abort(); }, overallTimeoutMs);
  };
  armTimers();
  const onActivity = () => { clearTimeout(idleTimer); idleTimer = setTimeout(() => { abortReason = 'timeout'; ctrl.abort(); }, timeoutMs); };
  try {
    if (conf.name === 'anthropic') {
      const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
      const convo = ensureStartsWithUser(messages);
      const res = await fetchImpl(`${conf.baseUrl}/messages`, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-api-key': conf.apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: conf.model, max_tokens: maxTokens, temperature, system, messages: convo, stream: true }),
      }).catch((e) => { throw streamFetchError('anthropic', e, abortReason); });
      await requireOk(res, 'anthropic');
      let usage;
      for await (const ev of sseEvents(res, { provider: 'anthropic', onActivity })) {
        if (ev.event === 'content_block_delta' && ev.data?.delta?.text) yield ev.data.delta.text;
        if (ev.event === 'message_start') usage = { promptTokens: ev.data?.message?.usage?.input_tokens || 0, completionTokens: 0, totalTokens: 0 };
        if (ev.event === 'message_delta' && ev.data?.usage) usage = { ...(usage || {}), completionTokens: ev.data.usage.output_tokens || 0 };
      }
      if (usage) usage.totalTokens = (usage.promptTokens || 0) + (usage.completionTokens || 0);
      onFinal?.({ usage: usage || {}, model: conf.model, provider: 'anthropic' });
      return;
    }
    if (conf.name === 'gemini') {
      const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
      const contents = ensureStartsWithUser(messages).map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
      const res = await fetchImpl(`${conf.baseUrl}/models/${conf.model}:streamGenerateContent?alt=sse`, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': conf.apiKey },
        body: JSON.stringify({ contents, systemInstruction: system ? { parts: [{ text: system }] } : undefined, generationConfig: { temperature, maxOutputTokens: maxTokens } }),
      }).catch((e) => { throw streamFetchError('gemini', e, abortReason); });
      await requireOk(res, 'gemini');
      let last;
      for await (const ev of sseEvents(res, { provider: 'gemini', onActivity })) {
        last = ev;
        const text = ev.data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
        if (text) yield text;
      }
      const um = last?.data?.usageMetadata;
      onFinal?.({ usage: { promptTokens: um?.promptTokenCount || 0, completionTokens: um?.candidatesTokenCount || 0, totalTokens: um?.totalTokenCount || 0 }, model: conf.model, provider: 'gemini' });
      return;
    }
    const res = await fetchImpl(`${conf.baseUrl}/chat/completions`, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${conf.apiKey}` },
      body: JSON.stringify({ model: conf.model, messages, temperature, max_tokens: maxTokens, stream: true, stream_options: { include_usage: true } }),
    }).catch((e) => { throw streamFetchError(conf.name, e, abortReason); });
    await requireOk(res, conf.name);
    let usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
    for await (const ev of sseEvents(res, { provider: conf.name, onActivity })) {
      if (ev.raw === '[DONE]') break;
      const d = ev.data?.choices?.[0]?.delta?.content;
      if (d) yield d;
      if (ev.data?.usage) usage = { promptTokens: ev.data.usage.prompt_tokens || 0, completionTokens: ev.data.usage.completion_tokens || 0, totalTokens: ev.data.usage.total_tokens || 0 };
    }
    onFinal?.({ usage, model: conf.model, provider: conf.name });
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    throw streamFetchError(conf.name, e, abortReason);
  } finally { clearTimeout(idleTimer); clearTimeout(overallTimer); }
}

function streamFetchError(provider, e, abortReason) {
  if (e instanceof ProviderError) return e;
  const category = abortReason === 'timeout' || e?.name === 'AbortError' ? 'timeout' : 'unavailable';
  return new ProviderError(provider, SAFE_MESSAGES[category], undefined, {
    category, retryable: true, fallbackEligible: true,
    detail: e?.name === 'AbortError' ? 'provider stream timed out' : `provider stream failed: ${e?.message || 'network error'}`,
  });
}

/** Validate an embedding batch: exact count, consistent dimension matching
 * `expectedDim` (the model's registered native dimension, or the dimension
 * explicitly requested from a truncating API), all finite numbers. */
export function validateVectors(provider, model, texts, vectors, { expectedDim = null } = {}) {
  if (!Array.isArray(vectors) || vectors.length !== texts.length) {
    throw invalidResponse(provider, `embedding provider returned ${Array.isArray(vectors) ? vectors.length : 'no'} vectors for ${texts.length} texts`);
  }
  const expected = expectedDim ?? expectedEmbeddingDim(model);
  for (const v of vectors) {
    if (!Array.isArray(v) || !v.length || !v.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      throw invalidResponse(provider, 'embedding provider returned a malformed vector');
    }
    if (expected !== null && v.length !== expected) {
      throw invalidResponse(provider, `embedding dimension mismatch for model ${model}: expected ${expected}, got ${v.length}`);
    }
  }
  return vectors;
}

/** Embeddings. Anthropic has no embeddings API -> throws ProviderError so
 * callers fall back to keyword retrieval (documented in AI_EVALUATION). */
export async function embed({ provider, model, texts, timeoutMs = 30000, retries = 2, fetchImpl = fetch, sleepImpl } = {}) {
  if (!texts?.length) return [];
  const conf = providerConfig(provider, { model });
  if (!conf || !conf.apiKey) throw notConfigured(`AI provider '${provider || 'openai'}' (embeddings)`);
  if (conf.name === 'anthropic') {
    throw new ProviderError('anthropic', SAFE_MESSAGES.unsupported, 501, { category: 'unsupported', retryable: false, fallbackEligible: true, detail: 'Anthropic does not offer an embeddings API — use keyword retrieval or another embedding provider' });
  }
  if (conf.name === 'gemini') {
    const res = await fetchWithRetry(`${conf.baseUrl}/models/${conf.embeddingModel}:batchEmbedContents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': conf.apiKey },
      body: JSON.stringify({ requests: texts.map((text) => ({ model: `models/${conf.embeddingModel}`, content: { parts: [{ text }] }, outputDimensionality: EMBEDDING_DIM })) }),
    }, { timeoutMs, retries, provider: 'gemini', fetchImpl, sleepImpl });
    await requireOk(res, 'gemini');
    const j = await parseJsonSafe(res, 'gemini');
    if (!Array.isArray(j?.embeddings)) throw invalidResponse('gemini', 'gemini embedding response missing embeddings array');
    // We request outputDimensionality=EMBEDDING_DIM; truncating models
    // (gemini-embedding-001) honour it, so validate against the REQUESTED
    // dimension, not the model's native dimension.
    return validateVectors('gemini', conf.embeddingModel, texts, (j.embeddings || []).map((e) => e.values || []), { expectedDim: EMBEDDING_DIM });
  }
  const res = await fetchWithRetry(`${conf.baseUrl}/embeddings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${conf.apiKey}` },
    body: JSON.stringify({ model: conf.embeddingModel, input: texts }),
  }, { timeoutMs, retries, provider: conf.name, fetchImpl, sleepImpl });
  await requireOk(res, conf.name);
  const j = await parseJsonSafe(res, conf.name);
  if (!Array.isArray(j?.data)) throw invalidResponse(conf.name, 'embedding response missing data array');
  const sorted = [...j.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  return validateVectors(conf.name, conf.embeddingModel, texts, sorted.map((d) => d.embedding || []));
}

/** Deterministic mock embeddings for tests/local rehearsal. Same text ->
 * same vector, always `dim` long, unit-normalized. Never a production path
 * unless an operator explicitly wires it (tests, eval mock mode). */
export function mockEmbeddings(texts, dim = EMBEDDING_DIM) {
  return (texts || []).map((text) => {
    const out = new Array(dim);
    let counter = 0;
    let buf = [];
    let pos = 0;
    const nextFloat = () => {
      if (pos >= buf.length) { buf = createHash('sha256').update(`${text}:${counter++}`).digest(); pos = 0; }
      return buf[pos++] / 127.5 - 1;
    };
    let norm = 0;
    for (let i = 0; i < dim; i++) { const v = nextFloat(); out[i] = v; norm += v * v; }
    const scale = norm > 0 ? 1 / Math.sqrt(norm) : 1;
    return out.map((v) => v * scale);
  });
}

/**
 * Try the provider chain in order. agent: {ai_provider, ai_model} from DB
 * (server-stored config). Returns chat result augmented with attempts[].
 * The chain advances only on fallback-eligible failures (timeout, rate
 * limit, unavailable, auth, empty/invalid responses, not-configured);
 * a definitive bad-request stops immediately instead of burning calls
 * against every remaining provider (ledger PV-04).
 */
export async function chatWithFallback({ agent, messages, temperature, maxTokens, fetchImpl = fetch, sleepImpl } = {}) {
  const chain = parseProviderChain(agent?.ai_provider || undefined);
  const available = chain.filter((p) => configuredProviders().includes(p));
  if (!available.length) throw notConfigured('AI provider (no configured provider key on server)');
  let lastErr;
  const attempts = [];
  for (const p of available) {
    try {
      const r = await chat({ provider: p, model: p === (agent?.ai_provider || chain[0]) ? agent?.ai_model : undefined, messages, temperature, maxTokens, fetchImpl, sleepImpl });
      return { ...r, attempts, fallbackUsed: attempts.length > 0 };
    } catch (e) {
      attempts.push({ provider: p, category: e?.category || (isNotConfiguredError(e) ? 'not_configured' : 'unknown'), error: e?.detail || e?.message });
      lastErr = e;
      if (e instanceof ProviderError && !e.fallbackEligible) throw e;
      if (isNotConfiguredError(e)) continue;
      if (e instanceof ProviderError) continue;
      // Unknown error type: treat as transient provider failure and advance.
    }
  }
  throw lastErr || notConfigured('AI provider');
}
