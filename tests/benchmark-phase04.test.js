import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBenchmarks } from '../scripts/benchmark-mock.mjs';

// TASK 04.21 mock benchmarks: scenarios must complete deterministically in
// the sandbox (fake DB + mock provider). Numbers are regression signals
// only — live latency verification remains BLOCKED (see AI_PERFORMANCE_REPORT).

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('mock benchmarks (04.21)', () => {
  it('chunking, retrieval, sequential/concurrent chat, long conversation and provider-failure scenarios complete', async () => {
    const corpus = JSON.parse(readFileSync(path.join(ROOT, 'evals/corpus.json'), 'utf8'));
    const report = await runBenchmarks({ corpus, chatTurns: 6, retrievalQueries: 24 });
    expect(report.mode).toBe('mock-benchmark');
    const s = report.scenarios;
    expect(s.chunking_large_doc.chunks).toBeGreaterThan(50);
    expect(s.chunking_large_doc.input_chars).toBeGreaterThan(100_000);
    expect(s.retrieval_keyword.failures).toBe(0);
    expect(s.retrieval_keyword.count).toBe(24);
    expect(s.chat_sequential.failures).toBe(0);
    expect(s.chat_concurrent.failures).toBe(0);
    expect(s.chat_concurrent.usage_events).toBe(6); // one settled reservation per turn
    expect(s.chat_long_conversation.failures).toBe(0);
    expect(s.provider_failure_400.category).toBe('invalid_request');
    expect(s.provider_failure_400.released_to_ai_error).toBe(true);
  }, 30000);
});

describe('public widget interrupted stream (ST-02)', () => {
  it('never leaves partial streamed text as the final answer', () => {
    const src = readFileSync(path.join(ROOT, 'public/widget.js'), 'utf8');
    // Stream end without a done payload must surface an interruption error
    // (caught by the widget's error renderer) instead of rendering the
    // accumulated partial text as complete.
    expect(src).toContain('this response was interrupted before it finished');
    expect(src).toContain('if (!donePayload)');
  });
});
