import { providerConfig, configuredProviders, parseProviderChain } from '../env.js';
import { notConfigured } from '../http.js';

export class ProviderError extends Error {
  constructor(provider, message, status) { super(message); this.provider = provider; this.status = status; this.code = 'ai_provider_error'; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Fetch with timeout + bounded retries on 429/5xx/network errors. */
async function fetchWithRetry(url, options, { timeoutMs = 30000, retries = 2, provider = 'unknown', fetchImpl = fetch } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { ...options, signal: ctrl.signal });
      clearTimeout(t);
      if (res.status === 429 || res.status >= 500) {
        if (attempt < retries) { await sleep(300 * 2 ** attempt + Math.random() * 200); continue; }
        throw new ProviderError(provider, `Provider responded ${res.status}`, res.status);
      }
      return res;
    } catch (e) {
      clearTimeout(t);
      if (e instanceof ProviderError) throw e;
      lastErr = e;
      if (attempt < retries) { await sleep(300 * 2 ** attempt); continue; }
      throw new ProviderError(provider, e.name === 'AbortError' ? 'Provider request timed out' : `Provider request failed: ${e.message}`);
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

/**
 * Non-streaming chat completion across providers.
 * messages: [{role:'system'|'user'|'assistant', content}]
 * Returns { text, usage:{promptTokens,completionTokens,totalTokens}, model, provider, costUsd }
 */
export async function chat({ provider, model, messages, temperature = 0.2, maxTokens = 700, timeoutMs = 30000, retries = 2, fetchImpl = fetch }) {
  const conf = providerConfig(provider, { model });
  if (!conf || !conf.apiKey) throw notConfigured(`AI provider '${provider || 'openai'}'`);
  const url = `${conf.baseUrl}/chat/completions`;
  if (conf.name === 'openai' || conf.name === 'openai-compatible' || conf.name === 'openai') { /* fallthrough */ }
  if (conf.name === 'anthropic') return chatAnthropic(conf, { messages, temperature, maxTokens, timeoutMs, retries, fetchImpl });
  if (conf.name === 'gemini') return chatGemini(conf, { messages, temperature, maxTokens, timeoutMs, retries, fetchImpl });

  const res = await fetchWithRetry(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${conf.apiKey}` },
    body: JSON.stringify({ model: conf.model, messages, temperature, max_tokens: maxTokens }),
  }, { timeoutMs, retries, provider: conf.name, fetchImpl });
  if (!res.ok) throw new ProviderError(conf.name, `Provider responded ${res.status}: ${(await res.text()).slice(0, 300)}`, res.status);
  const j = await res.json();
  const text = j.choices?.[0]?.message?.content || '';
  const usage = { promptTokens: j.usage?.prompt_tokens || 0, completionTokens: j.usage?.completion_tokens || 0, totalTokens: j.usage?.total_tokens || 0 };
  return { text, usage, model: j.model || conf.model, provider: conf.name, costUsd: estimateCostUsd(conf.name, conf.model, usage) };
}

async function chatAnthropic(conf, { messages, temperature, maxTokens, timeoutMs, retries, fetchImpl }) {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const convo = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: m.content }));
  const res = await fetchWithRetry(`${conf.baseUrl}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': conf.apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: conf.model, max_tokens: maxTokens, temperature, system, messages: convo }),
  }, { timeoutMs, retries, provider: 'anthropic', fetchImpl });
  if (!res.ok) throw new ProviderError('anthropic', `Provider responded ${res.status}: ${(await res.text()).slice(0, 300)}`, res.status);
  const j = await res.json();
  const text = (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  const usage = { promptTokens: j.usage?.input_tokens || 0, completionTokens: j.usage?.output_tokens || 0, totalTokens: (j.usage?.input_tokens || 0) + (j.usage?.output_tokens || 0) };
  return { text, usage, model: j.model || conf.model, provider: 'anthropic', costUsd: estimateCostUsd('anthropic', conf.model, usage) };
}

async function chatGemini(conf, { messages, temperature, maxTokens, timeoutMs, retries, fetchImpl }) {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const contents = messages.filter((m) => m.role !== 'system').map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }],
  }));
  const res = await fetchWithRetry(`${conf.baseUrl}/models/${conf.model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': conf.apiKey },
    body: JSON.stringify({ contents, systemInstruction: system ? { parts: [{ text: system }] } : undefined, generationConfig: { temperature, maxOutputTokens: maxTokens } }),
  }, { timeoutMs, retries, provider: 'gemini', fetchImpl });
  if (!res.ok) throw new ProviderError('gemini', `Provider responded ${res.status}: ${(await res.text()).slice(0, 300)}`, res.status);
  const j = await res.json();
  const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  const usage = { promptTokens: j.usageMetadata?.promptTokenCount || 0, completionTokens: j.usageMetadata?.candidatesTokenCount || 0, totalTokens: j.usageMetadata?.totalTokenCount || 0 };
  return { text, usage, model: conf.model, provider: 'gemini', costUsd: estimateCostUsd('gemini', conf.model, usage) };
}

/**
 * Streaming chat (OpenAI-compatible SSE + Anthropic SSE; Gemini via SSE too).
 * Yields text deltas; final event via callback {usage, model} if provided.
 * Throws ProviderError for providers/keys that cannot stream.
 */
export async function* streamChat({ provider, model, messages, temperature = 0.2, maxTokens = 700, timeoutMs = 60000, onFinal, fetchImpl = fetch }) {
  const conf = providerConfig(provider, { model });
  if (!conf || !conf.apiKey) throw notConfigured(`AI provider '${provider || 'openai'}'`);
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    if (conf.name === 'anthropic') {
      const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
      const convo = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: m.content }));
      const res = await fetchImpl(`${conf.baseUrl}/messages`, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-api-key': conf.apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: conf.model, max_tokens: maxTokens, temperature, system, messages: convo, stream: true }),
      });
      if (!res.ok) throw new ProviderError('anthropic', `Provider responded ${res.status}`, res.status);
      let usage;
      for await (const ev of sseEvents(res)) {
        if (ev.event === 'content_block_delta' && ev.data?.delta?.text) yield ev.data.delta.text;
        if (ev.event === 'message_start') usage = { promptTokens: ev.data?.message?.usage?.input_tokens || 0, completionTokens: 0, totalTokens: 0 };
        if (ev.event === 'message_delta' && ev.data?.usage) usage = { ...(usage || {}), completionTokens: ev.data.usage.output_tokens || 0 };
      }
      onFinal?.({ usage: usage || {}, model: conf.model, provider: 'anthropic' });
      return;
    }
    if (conf.name === 'gemini') {
      const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
      const contents = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
      const res = await fetchImpl(`${conf.baseUrl}/models/${conf.model}:streamGenerateContent?alt=sse`, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': conf.apiKey },
        body: JSON.stringify({ contents, systemInstruction: system ? { parts: [{ text: system }] } : undefined, generationConfig: { temperature, maxOutputTokens: maxTokens } }),
      });
      if (!res.ok) throw new ProviderError('gemini', `Provider responded ${res.status}`, res.status);
      let last;
      for await (const ev of sseEvents(res)) {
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
    });
    if (!res.ok) throw new ProviderError(conf.name, `Provider responded ${res.status}`, res.status);
    let usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
    for await (const ev of sseEvents(res)) {
      if (ev.raw === '[DONE]') break;
      const d = ev.data?.choices?.[0]?.delta?.content;
      if (d) yield d;
      if (ev.data?.usage) usage = { promptTokens: ev.data.usage.prompt_tokens || 0, completionTokens: ev.data.usage.completion_tokens || 0, totalTokens: ev.data.usage.total_tokens || 0 };
    }
    onFinal?.({ usage, model: conf.model, provider: conf.name });
  } finally { clearTimeout(t); }
}

/** Parse an SSE fetch Response body into {event, data, raw} objects. */
async function* sseEvents(res) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, idx); buf = buf.slice(idx + 2);
      let event = null; const dataLines = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      const raw = dataLines.join('\n');
      let data = null;
      try { data = JSON.parse(raw); } catch { /* keep raw */ }
      yield { event, data, raw };
    }
  }
}

/** Embeddings. Anthropic has no embeddings API -> throws ProviderError so
 * callers fall back to keyword retrieval (documented in AI_EVALUATION). */
export async function embed({ provider, model, texts, timeoutMs = 30000, fetchImpl = fetch }) {
  if (!texts?.length) return [];
  const conf = providerConfig(provider, { model });
  if (!conf || !conf.apiKey) throw notConfigured(`AI provider '${provider || 'openai'}' (embeddings)`);
  if (conf.name === 'anthropic') throw new ProviderError('anthropic', 'Anthropic does not offer an embeddings API â€” use keyword retrieval or another embedding provider', 501);
  if (conf.name === 'gemini') {
    const res = await fetchWithRetry(`${conf.baseUrl}/models/${conf.embeddingModel}:batchEmbedContents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': conf.apiKey },
      body: JSON.stringify({ requests: texts.map((text) => ({ model: `models/${conf.embeddingModel}`, content: { parts: [{ text }] }, outputDimensionality: EMBEDDING_DIM })) }),
    }, { timeoutMs, provider: 'gemini', fetchImpl });
    if (!res.ok) throw new ProviderError('gemini', `Provider responded ${res.status}`, res.status);
    const j = await res.json();
    return (j.embeddings || []).map((e) => e.values || []);
  }
  const res = await fetchWithRetry(`${conf.baseUrl}/embeddings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${conf.apiKey}` },
    body: JSON.stringify({ model: conf.embeddingModel, input: texts }),
  }, { timeoutMs, provider: conf.name, fetchImpl });
  if (!res.ok) throw new ProviderError(conf.name, `Provider responded ${res.status}`, res.status);
  const j = await res.json();
  return (j.data || []).sort((a, b) => a.index - b.index).map((d) => d.embedding || []);
}
export const EMBEDDING_DIM = 1536; // matches vector(1536) in migrations; providers must match or keyword fallback is used

/**
 * Try the provider chain in order. agent: {ai_provider, ai_model} from DB
 * (server-stored config). Returns chat result augmented with attempts[].
 */
export async function chatWithFallback({ agent, messages, temperature, maxTokens, fetchImpl = fetch }) {
  const chain = parseProviderChain(agent?.ai_provider || undefined);
  const available = chain.filter((p) => configuredProviders().includes(p));
  if (!available.length) throw notConfigured('AI provider (no configured provider key on server)');
  let lastErr;
  const attempts = [];
  for (const p of available) {
    try {
      const r = await chat({ provider: p, model: p === (agent?.ai_provider || chain[0]) ? agent?.ai_model : undefined, messages, temperature, maxTokens, fetchImpl });
      return { ...r, attempts, fallbackUsed: attempts.length > 0 };
    } catch (e) {
      attempts.push({ provider: p, error: e.message });
      lastErr = e;
      if (e.code === 'ai_provider_not_configured') continue;
    }
  }
  throw lastErr || notConfigured('AI provider');
}

