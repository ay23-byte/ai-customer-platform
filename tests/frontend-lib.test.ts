/**
 * TASK 03.23 — pure frontend validation helpers (node env).
 * These mirror server-authoritative rules (ingest limits, widget config
 * validators); the server re-validates everything regardless.
 */
import { describe, expect, it } from 'vitest';
import { validateKnowledgeFile, MAX_KB_FILE_BYTES } from '../src/lib/knowledge';
import { validateWidgetConfig } from '../src/lib/widget';

describe('validateKnowledgeFile', () => {
  it('accepts supported types under the limit', () => {
    expect(validateKnowledgeFile({ name: 'policy.pdf', size: 1024 })).toBeNull();
    expect(validateKnowledgeFile({ name: 'faq.MD', size: MAX_KB_FILE_BYTES })).toBeNull();
    expect(validateKnowledgeFile({ name: 'data.csv', size: 1 })).toBeNull();
  });
  it('rejects unsupported extensions', () => {
    expect(validateKnowledgeFile({ name: 'photo.png', size: 10 })).toContain('Unsupported file type');
    expect(validateKnowledgeFile({ name: 'noext', size: 10 })).toContain('Unsupported file type');
  });
  it('rejects empty and oversized files', () => {
    expect(validateKnowledgeFile({ name: 'a.txt', size: 0 })).toContain('empty');
    expect(validateKnowledgeFile({ name: 'a.txt', size: MAX_KB_FILE_BYTES + 1 })).toContain('10MB');
  });
});

describe('validateWidgetConfig', () => {
  it('accepts a clean config', () => {
    expect(validateWidgetConfig({ primary_color: '#7c3aed', logo_url: 'https://x/logo.png' }, 'shop.example.com\nhelp.example.com', 'Q1?\nQ2?')).toEqual([]);
  });
  it('flags bad hex, http logo, invalid domains and >6 questions', () => {
    const errs = validateWidgetConfig(
      { primary_color: 'purple', logo_url: 'http://insecure/logo.png' },
      'https://bad.example/path',
      '1\n2\n3\n4\n5\n6\n7',
    );
    expect(errs.length).toBe(4);
    expect(errs.join(' ')).toContain('hex');
    expect(errs.join(' ')).toContain('https');
    expect(errs.join(' ')).toContain('hostnames');
    expect(errs.join(' ')).toContain('maximum 6');
  });
  it('allows empty optional fields', () => {
    expect(validateWidgetConfig({}, '', '')).toEqual([]);
  });
});
