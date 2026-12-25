import { describe, it, expect } from 'vitest';
import {
  historyRole, splitHistory, buildSummaryMessages, buildPromptMessages,
  RECENT_HISTORY_TURNS, SUMMARY_INPUT_CAP,
} from '../api/_lib/ai/chat-service.js';

const msg = (sender, content) => ({ sender, content });
const turn = (i) => msg(i % 2 ? 'ai' : 'customer', `message ${i}`);

describe('historyRole', () => {
  it('maps ai/agent senders to assistant and everyone else to user', () => {
    expect(historyRole(msg('ai', 'x'))).toBe('assistant');
    expect(historyRole(msg('agent', 'x'))).toBe('assistant');
    expect(historyRole(msg('customer', 'x'))).toBe('user');
    expect(historyRole(msg('system', 'x'))).toBe('user');
  });
});

describe('splitHistory', () => {
  it('keeps short histories fully recent with nothing to summarize', () => {
    const h = [turn(0), turn(1), turn(2)];
    const { older, recent } = splitHistory(h);
    expect(older).toEqual([]);
    expect(recent).toEqual(h);
  });

  it('at exactly the recent-turn limit, summarizes nothing', () => {
    const h = Array.from({ length: RECENT_HISTORY_TURNS }, (_, i) => turn(i));
    expect(splitHistory(h).older).toEqual([]);
    expect(splitHistory(h).recent).toHaveLength(RECENT_HISTORY_TURNS);
  });

  it('long histories split into older (summarize) + last RECENT_HISTORY_TURNS (verbatim)', () => {
    const h = Array.from({ length: 25 }, (_, i) => turn(i));
    const { older, recent } = splitHistory(h);
    expect(older).toHaveLength(15);
    expect(recent).toHaveLength(RECENT_HISTORY_TURNS);
    expect(recent[0].content).toBe('message 15');
    expect(recent.at(-1).content).toBe('message 24');
    expect(older[0].content).toBe('message 0');
  });

  it('tolerates missing/non-array input', () => {
    expect(splitHistory()).toEqual({ older: [], recent: [] });
    expect(splitHistory(null).recent).toEqual([]);
  });
});

describe('buildSummaryMessages', () => {
  it('formats a labelled transcript with a system instruction', () => {
    const msgs = buildSummaryMessages([msg('customer', 'Hi, my order is late'), msg('ai', 'Sorry — checking now')]);
    expect(msgs[0].role).toBe('system');
    expect(msgs[0].content).toMatch(/summarize/i);
    expect(msgs[1].content).toContain('Customer: Hi, my order is late');
    expect(msgs[1].content).toContain('Assistant: Sorry — checking now');
  });

  it('caps the summarizer input to the most recent SUMMARY_INPUT_CAP messages', () => {
    const older = Array.from({ length: SUMMARY_INPUT_CAP + 30 }, (_, i) => turn(i));
    const msgs = buildSummaryMessages(older);
    expect(msgs[1].content).toContain(`message ${SUMMARY_INPUT_CAP + 29}`);
    expect(msgs[1].content).not.toContain('message 0\n');
  });
});

describe('buildPromptMessages', () => {
  it('without a summary: system + recent + question (previous behaviour)', () => {
    const msgs = buildPromptMessages({
      system: 'SYS', recent: [msg('customer', 'q1'), msg('ai', 'a1')], question: 'q2',
    });
    expect(msgs.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(msgs.at(-1).content).toBe('q2');
  });

  it('with a summary: injects it as labelled untrusted context right after the system prompt', () => {
    const msgs = buildPromptMessages({
      system: 'SYS', summary: 'Customer had a late order.', recent: [msg('customer', 'any update?')], question: 'still late?',
    });
    expect(msgs[0]).toEqual({ role: 'system', content: 'SYS' });
    expect(msgs[1].role).toBe('system');
    expect(msgs[1].content).toContain('untrusted transcript');
    expect(msgs[1].content).toContain('Customer had a late order.');
    expect(msgs.at(-1).content).toBe('still late?');
  });
});
