import { describe, it, expect } from 'vitest';
import { sanitizeSearch } from '../api/_lib/validate.js';

describe('sanitizeSearch', () => {
  it('passes plain terms through and collapses whitespace', () => {
    expect(sanitizeSearch('refund policy')).toBe('refund policy');
    expect(sanitizeSearch('  hello   world  ')).toBe('hello world');
  });
  it('strips PostgREST filter syntax and ilike wildcards', () => {
    expect(sanitizeSearch('a,b(c)d*e%f_g\\h')).toBe('a b c d e f g h');
    expect(sanitizeSearch('status.eq.escalated,workspace_id.eq.x')).not.toContain(',');
  });
  it('handles empty/null and caps length', () => {
    expect(sanitizeSearch('')).toBe('');
    expect(sanitizeSearch(null)).toBe('');
    expect(sanitizeSearch(undefined)).toBe('');
    expect(sanitizeSearch('x'.repeat(200), 80)).toHaveLength(80);
  });
});
