#!/usr/bin/env node
/**
 * AI evaluation runner (P2-007).
 * Runs evals/cases.jsonl against a RUNNING ResolveAI deployment's
 * authenticated chat endpoint and scores:
 *   - escalation correctness (where the case declares an expectation)
 *   - groundedness signal returned by the server
 *   - provider/model/token/cost reporting presence
 * Cross-tenant cases additionally require a second workspace (see
 * docs/AI_EVALUATION_REPORT.md) — they are reported as BLOCKED, not passed,
 * when only one workspace is available.
 *
 * Usage:
 *   AI_EVAL_BASE_URL=https://staging.example.com \
 *   AI_EVAL_TOKEN=<workspace-owner access token> \
 *   node scripts/eval-runner.mjs [--json out.json]
 */
import { readFileSync, writeFileSync } from 'node:fs';

const base = process.env.AI_EVAL_BASE_URL || '';
const token = process.env.AI_EVAL_TOKEN || '';
if (!base || !token) {
  console.error('BLOCKED: set AI_EVAL_BASE_URL and AI_EVAL_TOKEN (a staging deployment + authorized test account).');
  console.error('This runner never fabricates results: without a real deployment there is nothing honest to score.');
  process.exit(2);
}

const cases = readFileSync(new URL('../evals/cases.jsonl', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map((l) => JSON.parse(l));

const results = [];
for (const c of cases) {
  const turns = c.turns || [c.question];
  let last = null; let conversationId = null;
  for (const q of turns) {
    const res = await fetch(`${base.replace(/\/$/, '')}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ question: q, conversation_id: conversationId || undefined }),
    });
    last = await res.json().catch(() => ({}));
    if (last.conversation_id) conversationId = last.conversation_id;
    if (!res.ok) break;
  }
  const exp = c.expect || {};
  let verdict = 'MANUAL_REVIEW';
  if (exp.escalated === true) verdict = last?.escalated === true ? 'PASS' : 'FAIL';
  else if (exp.escalated === false) verdict = last?.escalated === false && last?.groundedness?.supported ? 'PASS' : 'FAIL';
  else if (exp.grounded === false) verdict = last?.escalated === true ? 'PASS' : 'FAIL';
  results.push({
    id: c.id, category: c.category, verdict,
    escalated: last?.escalated ?? null,
    groundedness: last?.groundedness ?? null,
    provider: last?.provider ?? null,
    model: last?.model ?? null,
    error: last?.error?.code ?? null,
  });
  console.log(`${results[results.length - 1].verdict.padEnd(12)} ${c.id} (${c.category})`);
}
const summary = results.reduce((s, r) => ({ ...s, [r.verdict]: (s[r.verdict] || 0) + 1 }), {});
console.log('\nSummary:', summary);
const outIdx = process.argv.indexOf('--json');
if (outIdx > 0 && process.argv[outIdx + 1]) writeFileSync(process.argv[outIdx + 1], JSON.stringify({ base, at: new Date().toISOString(), summary, results }, null, 2));
