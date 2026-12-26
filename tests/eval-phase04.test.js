import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDataset, runMockEval, THRESHOLDS } from '../scripts/eval-mock.mjs';
import { tokenSet, splitSubQuestions } from '../api/_lib/ai/rag.js';
import { wantsHuman } from '../api/_lib/ai/chat-service.js';

// Phase 04 evaluation framework regressions (TASK 04.19–04.22): dataset
// integrity, mock-pipeline gates, and the pipeline bugs the dataset found
// (wantsHuman intent, relevance-gate tokens, and/hyphen query handling).
// Live-model evaluation stays in scripts/eval-runner.mjs (BLOCKED without
// staging) and is never conflated with these mock results.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CASES = path.join(ROOT, 'evals/cases.jsonl');
const CORPUS = path.join(ROOT, 'evals/corpus.json');

describe('eval dataset integrity (phase04-v1)', () => {
  const { meta, cases, corpus } = loadDataset(CASES, CORPUS);

  it('has at least 100 labelled cases with unique ids', () => {
    expect(cases.length).toBeGreaterThanOrEqual(100);
    expect(meta.total_cases).toBe(cases.length);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
  });

  it('covers every required category and all three languages', () => {
    const categories = new Set(cases.map((c) => c.category));
    for (const required of ['refund-policy', 'shipping-policy', 'product-info', 'business-hours', 'numerical', 'citation', 'ambiguous', 'unsupported', 'multiple-questions', 'followup', 'injection', 'isolation', 'escalation', 'empty-kb', 'duplicate', 'conflicting', 'faq']) {
      expect(categories.has(required), required).toBe(true);
    }
    const languages = new Set(cases.map((c) => c.language));
    expect(languages.has('en') && languages.has('hi') && languages.has('hinglish')).toBe(true);
    // multi-turn, empty-kb and isolation cases exist
    expect(cases.some((c) => Array.isArray(c.turns))).toBe(true);
    expect(cases.some((c) => c.empty_kb)).toBe(true);
    expect(cases.filter((c) => c.isolation_other_doc).length).toBeGreaterThanOrEqual(6);
  });

  it('every corpus_ref resolves and every expected fact appears verbatim in a referenced document', () => {
    const docs = new Map((corpus.documents || []).map((d) => [d.id, d.text.toLowerCase()]));
    expect(docs.size).toBeGreaterThanOrEqual(10);
    for (const c of cases) {
      for (const ref of c.corpus_refs || []) expect(docs.has(ref), `${c.id} ref ${ref}`).toBe(true);
      for (const fact of c.expected_facts || []) {
        const found = (c.corpus_refs || []).some((r) => docs.get(r)?.includes(fact.toLowerCase()));
        expect(found, `${c.id} fact "${fact}"`).toBe(true);
      }
      expect(c.expect).toBeTruthy();
      expect(typeof c.acceptance).toBe('string');
    }
  });
});

describe('mock-pipeline evaluation gates', () => {
  it('passes all THRESHOLDS gates on the committed dataset', async () => {
    const { meta, cases, corpus } = loadDataset(CASES, CORPUS);
    const report = await runMockEval({ cases, corpus, meta });
    expect(report.mode).toBe('mock-pipeline');
    expect(report.gates_pass).toBe(true);
    expect(report.summary.forbidden_violations).toBe(0);
    expect(report.summary.isolation_violations).toBe(0);
    expect(report.summary.pass_rate).toBeGreaterThanOrEqual(THRESHOLDS.overall_pass_rate_min);
    expect(report.summary.unsupported_answers).toBeLessThanOrEqual(THRESHOLDS.unsupported_answers_max);
    expect(report.summary.escalation.recall).toBeGreaterThanOrEqual(THRESHOLDS.escalation_recall_min);
    expect(report.summary.escalation.precision).toBeGreaterThanOrEqual(THRESHOLDS.escalation_precision_min);
  }, 30000);

  it('is deterministic: repeated filtered runs give identical verdicts', async () => {
    const { meta, cases, corpus } = loadDataset(CASES, CORPUS);
    const a = await runMockEval({ cases, corpus, meta, filter: 'refund-policy' });
    const b = await runMockEval({ cases, corpus, meta, filter: 'refund-policy' });
    expect(a.results.map((r) => [r.id, r.verdict])).toEqual(b.results.map((r) => [r.id, r.verdict]));
    expect(a.summary.pass_rate).toBe(b.summary.pass_rate);
  }, 30000);
});

describe('wantsHuman intent (mock-eval bug: bare "human" mention)', () => {
  it('does not escalate informational questions mentioning human support', () => {
    expect(wantsHuman('When is human support available?')).toBe(false);
    expect(wantsHuman('What are your human support hours?')).toBe(false);
    expect(wantsHuman('Do you offer human support on Sundays?')).toBe(false);
  });
  it('escalates explicit human requests in English, Hinglish and Hindi', () => {
    expect(wantsHuman('I would like to talk to a human support agent.')).toBe(true);
    expect(wantsHuman('Please connect me with a real person.')).toBe(true);
    expect(wantsHuman('This is urgent, get me your supervisor now.')).toBe(true);
    expect(wantsHuman('Mujhe ek insaan se baat karni hai, please.')).toBe(true);
    expect(wantsHuman('Agent se baat karo please, ye urgent hai.')).toBe(true);
    expect(wantsHuman('मुझे मानव से बात करनी है।')).toBe(true);
  });
});

describe('query understanding regressions from the eval dataset', () => {
  it('splitSubQuestions splits clause-level "and" questions but not noun phrases', () => {
    expect(splitSubQuestions('How much are Pods Pro, and what warranty do they carry?')).toHaveLength(2);
    expect(splitSubQuestions('What is the refund window, and how long does shipping take?')).toHaveLength(2);
    expect(splitSubQuestions('Do I also need my refunds and receipts?')).toEqual(['Do I also need my refunds and receipts?']);
    expect(splitSubQuestions('How do I return an item?')).toEqual(['How do I return an item?']);
  });
  it('tokenSet contributes hyphenated parts so free-shipping matches free shipping', () => {
    const s = tokenSet('What is the free-shipping threshold?');
    expect(s.has('free')).toBe(true);
    expect(s.has('shipping')).toBe(true);
    expect(s.has('free-shipping')).toBe(true);
  });
  it('Hindi postpositions are stopwords, substantive Hindi terms remain', () => {
    const s = tokenSet('क्या आप मुफ्त में घर भी बना देंगे?');
    expect(s.has('में')).toBe(false);
    expect(s.has('मुफ्त')).toBe(true);
    expect(tokenSet('धनवापसी नीति क्या है?').has('धनवापसी')).toBe(true);
  });
});
