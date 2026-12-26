#!/usr/bin/env node
/**
 * Phase 04 mock performance benchmarks (TASK 04.21).
 *
 * Deterministic in-sandbox measurements over the REAL pipeline components
 * (chunkDocument, retrieveChunks keyword path, runChatTurn) with the same
 * fake DB + extractive mock provider as scripts/eval-mock.mjs. These are
 * mock-environment numbers for regression detection — NOT live latencies
 * (no provider network, no real PostgreSQL). Live performance verification
 * remains BLOCKED until staging exists.
 *
 * Usage: node scripts/benchmark-mock.mjs [--json evals/results/benchmark-phase04-v1.json]
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chunkDocument, retrieveChunks } from '../api/_lib/ai/rag.js';
import { runChatTurn } from '../api/_lib/ai/chat-service.js';
import { buildChunkRows, makeFakeDb, makeMockFetch } from './eval-mock.mjs';

const WS = 'ws-eval';
const AGENT = { id: 'agent-bench', name: 'Northwind Assistant', ai_provider: 'openai', ai_model: undefined, escalation_threshold: 35, fallback_message: 'Let me connect you with a specialist.' };
const QUERIES = [
  'What is your refund policy?', 'How long does shipping take?', 'Pods Pro battery life?',
  'धनवापसी कब मिलेगी?', 'Paisa wapas kab tak aayega?', 'What payment methods do you accept?',
  'Warranty kitne mahine ki hai?', 'When is human support available?',
];

function gitSha() {
  try { return execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim(); } catch { return 'unknown'; }
}
function stats(samples) {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  return {
    count: samples.length,
    p50_ms: Math.round(at(0.5) * 10) / 10,
    p95_ms: Math.round(at(0.95) * 10) / 10,
    max_ms: Math.round(sorted[sorted.length - 1] * 10) / 10,
    mean_ms: Math.round((samples.reduce((a, b) => a + b, 0) / samples.length) * 10) / 10,
  };
}
const nowMs = () => performance.now();

export async function runBenchmarks({ corpus, chatTurns = 20, retrievalQueries = 100 } = {}) {
  const savedEnv = { ...process.env };
  process.env.OPENAI_API_KEY = 'sk-mock-bench';
  delete process.env.ANTHROPIC_API_KEY; delete process.env.GEMINI_API_KEY; delete process.env.GOOGLE_AI_API_KEY;
  delete process.env.AI_FALLBACK_PROVIDERS; delete process.env.AI_PROVIDER;
  const realLog = console.log;
  console.log = () => {}; // silence per-turn observability JSON
  try {
    const scenarios = {};

    // 1) Chunking a large document (~200 KB of repeated policy text).
    {
      const base = (corpus.documents || []).map((d) => d.text).join('\n\n');
      const large = base.repeat(Math.ceil(200_000 / base.length));
      const t0 = nowMs();
      const chunks = chunkDocument(large);
      scenarios.chunking_large_doc = {
        input_chars: large.length, chunks: chunks.length,
        ...stats([nowMs() - t0]),
      };
    }

    const { rows, sources } = buildChunkRows(corpus, {});
    const freshDb = () => makeFakeDb(rows, sources);

    // 2) Keyword retrieval latency over the corpus.
    {
      const db = freshDb();
      const samples = []; let failures = 0;
      for (let i = 0; i < retrievalQueries; i++) {
        const q = QUERIES[i % QUERIES.length];
        const t0 = nowMs();
        try { await retrieveChunks(db, { workspaceId: WS, query: q, queryEmbedding: null, embeddingModel: null, agentId: AGENT.id, limit: 5 }); }
        catch { failures++; }
        samples.push(nowMs() - t0);
      }
      scenarios.retrieval_keyword = { ...stats(samples), failures };
    }

    const freshTurn = (db) => runChatTurn({
      db, fetchImpl: makeMockFetch(),
      workspace: { id: WS }, agent: AGENT, settings: {},
      question: 'What is your refund policy?',
      history: [], conversation: null, channel: 'BenchmarkMock', stream: false,
    });

    // 3) Sequential chat turns (full pipeline, mock provider).
    {
      const samples = []; let failures = 0;
      for (let i = 0; i < chatTurns; i++) {
        const t0 = nowMs();
        try { const r = await freshTurn(freshDb()); if (r.escalated) failures++; }
        catch { failures++; }
        samples.push(nowMs() - t0);
      }
      scenarios.chat_sequential = { ...stats(samples), failures };
    }

    // 4) Concurrent chat turns against one shared (fake) DB instance.
    {
      const db = freshDb();
      const t0 = nowMs();
      const settled = await Promise.allSettled(Array.from({ length: chatTurns }, () => freshTurn(db)));
      const wall = nowMs() - t0;
      scenarios.chat_concurrent = {
        turns: chatTurns, wall_ms: Math.round(wall * 10) / 10,
        failures: settled.filter((s) => s.status === 'rejected' || s.value?.escalated).length,
        usage_events: db.state.usage.length,
      };
    }

    // 5) Long conversation turn (80 history messages → summary path).
    {
      const db = freshDb();
      const history = Array.from({ length: 80 }, (_, i) => ({
        sender: i % 2 ? 'ai' : 'customer',
        content: `message ${i}: asking about refunds, shipping times and receipts in detail`,
      }));
      const t0 = nowMs();
      let failures = 0; let escalated = null;
      try {
        const r = await runChatTurn({
          db, fetchImpl: makeMockFetch(),
          workspace: { id: WS }, agent: AGENT, settings: {},
          question: 'And how long do refunds take?', history, conversation: null,
          channel: 'BenchmarkMock', stream: false,
        });
        escalated = r.escalated;
      } catch { failures++; }
      scenarios.chat_long_conversation = { ...stats([nowMs() - t0]), failures, escalated, history_messages: history.length };
    }

    // 6) Provider failure handling: HTTP 400 must surface as a categorized
    //    ProviderError promptly, with the reservation released (ai_error).
    {
      const db = freshDb();
      const failingFetch = async (url, opts = {}) => {
        const u = String(url);
        if (u.includes('/embeddings')) return new Response(JSON.stringify({ error: { message: 'mock embeddings disabled' } }), { status: 401, headers: { 'Content-Type': 'application/json' } });
        if (u.includes('/chat/completions')) return new Response('bad request', { status: 400 });
        return makeMockFetch()(url, opts);
      };
      const t0 = nowMs();
      let category = null; let status = null;
      try {
        await runChatTurn({
          db, fetchImpl: failingFetch,
          workspace: { id: WS }, agent: AGENT, settings: {},
          question: 'What is your refund policy?', history: [], conversation: null,
          channel: 'BenchmarkMock', stream: false,
        });
      } catch (e) { category = e?.category || null; status = e?.status || null; }
      scenarios.provider_failure_400 = {
        ...stats([nowMs() - t0]), category, status,
        released_to_ai_error: db.state.usage.some((u) => u.type === 'ai_error'),
      };
    }

    return {
      mode: 'mock-benchmark',
      note: 'In-sandbox mock measurements (fake DB + extractive mock provider). NOT live latencies; no provider network or real PostgreSQL involved.',
      commit_sha: gitSha(),
      at: new Date().toISOString(),
      corpus_documents: (corpus.documents || []).length,
      corpus_chunks: rows.length,
      scenarios,
    };
  } finally {
    console.log = realLog;
    for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_AI_API_KEY', 'AI_FALLBACK_PROVIDERS', 'AI_PROVIDER']) delete process.env[k];
    Object.assign(process.env, savedEnv);
  }
}

const isMain = (() => {
  try { return path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url); } catch { return false; }
})();

if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const corpus = JSON.parse(readFileSync(path.join(root, 'evals/corpus.json'), 'utf8'));
  const report = await runBenchmarks({ corpus });
  const outIdx = process.argv.indexOf('--json');
  const out = outIdx > 0 && process.argv[outIdx + 1] ? process.argv[outIdx + 1] : 'evals/results/benchmark-phase04-v1.json';
  const dest = path.resolve(root, out);
  mkdirSync(path.dirname(dest), { recursive: true });
  writeFileSync(dest, JSON.stringify(report, null, 2) + '\n');
  for (const [name, s] of Object.entries(report.scenarios)) {
    console.log(`${name}: ${JSON.stringify(s)}`);
  }
  console.log(`wrote ${dest}`);
}
