import { describe, it, expect } from 'vitest';
import { rateLimit } from '../api/_lib/http.js';
import { parseProviderChain, configuredProviders } from '../api/_lib/env.js';
import { estimateCostUsd, chatWithFallback } from '../api/_lib/ai/providers.js';
import { originAllowedByWidget } from '../api/widget.js';

describe('rate limiter', () => {
  it('allows up to the limit then blocks', () => {
    const key = `test-${Date.now()}`;
    for (let i = 0; i < 3; i++) expect(rateLimit(key, { limit: 3, windowMs: 60000 }).allowed).toBe(true);
    expect(rateLimit(key, { limit: 3, windowMs: 60000 }).allowed).toBe(false);
  });
  it('keys are independent', () => {
    expect(rateLimit(`a-${Date.now()}`, { limit: 1 }).allowed).toBe(true);
    expect(rateLimit(`b-${Date.now()}`, { limit: 1 }).allowed).toBe(true);
  });
});

describe('provider chain (no fake AI)', () => {
  it('parses primary + fallbacks, dedupes, filters unknown providers', () => {
    const chain = parseProviderChain('openai', { AI_PROVIDER: 'openai', AI_FALLBACK_PROVIDERS: 'anthropic, openai, bogus, gemini' });
    expect(chain).toEqual(['openai', 'anthropic', 'gemini']);
  });
  it('chatWithFallback refuses honestly when no provider key is configured', async () => {
    const saved = { ...process.env };
    delete process.env.OPENAI_API_KEY; delete process.env.ANTHROPIC_API_KEY;
    delete process.env.GEMINI_API_KEY; delete process.env.GOOGLE_AI_API_KEY; delete process.env.AI_COMPATIBLE_API_KEY;
    try {
      expect(configuredProviders()).toEqual([]);
      await expect(chatWithFallback({ agent: {}, messages: [{ role: 'user', content: 'hi' }] })).rejects.toThrow(/not configured/i);
    } finally { Object.assign(process.env, saved); }
  });
  it('estimates cost for known models and returns null for unknown ones', () => {
    const c = estimateCostUsd('openai', 'gpt-4o-mini', { promptTokens: 1000, completionTokens: 1000 });
    expect(c).toBeCloseTo(0.00075, 6);
    expect(estimateCostUsd('openai', 'some-unknown-model', { promptTokens: 10, completionTokens: 10 })).toBeNull();
  });
});

describe('widget origin allowlist', () => {
  it('allows any origin when unrestricted, subdomains when restricted', () => {
    expect(originAllowedByWidget('https://anything.example', [])).toBe(true);
    expect(originAllowedByWidget('https://shop.example.com', ['example.com'])).toBe(true);
    expect(originAllowedByWidget('https://example.com', ['example.com'])).toBe(true);
    expect(originAllowedByWidget('https://evil.com', ['example.com'])).toBe(false);
    expect(originAllowedByWidget('https://notexample.com', ['example.com'])).toBe(false);
    expect(originAllowedByWidget(undefined, ['example.com'])).toBe(false);
  });
});
