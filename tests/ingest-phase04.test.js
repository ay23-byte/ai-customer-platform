import { describe, it, expect } from 'vitest';
import { parseCsv, csvToText, htmlToText, MAX_URL_BYTES } from '../api/_lib/ingest.js';

describe('parseCsv / csvToText (IN-03)', () => {
  it('handles quoted commas, escaped quotes and embedded newlines', () => {
    const csv = 'question,answer\n"Where, exactly, are you?","Everywhere, ""really"" everywhere"\n"Line one\nLine two",Plain';
    const rows = parseCsv(csv);
    expect(rows).toHaveLength(3);
    expect(rows[1][0]).toBe('Where, exactly, are you?');
    expect(rows[1][1]).toBe('Everywhere, "really" everywhere');
    expect(rows[2][0]).toBe('Line one\nLine two');
    const text = csvToText(csv);
    expect(text).toContain('question: Where, exactly, are you?');
    expect(text).toContain('question: Line one');
  });
  it('handles CRLF and single-column files', () => {
    expect(parseCsv('a,b\r\n1,2\r\n3,4')).toHaveLength(3);
    expect(csvToText('only\none\ntwo')).toBe('one\ntwo');
  });
});

describe('htmlToText structure preservation (IN-04)', () => {
  it('keeps headings, list items and table rows readable', () => {
    const html = '<h2>Shipping</h2><p>We ship worldwide.</p><ul><li>Standard 3 days</li><li>Express 1 day</li></ul>'
      + '<table><tr><th>Plan</th><th>Price</th></tr><tr><td>Pro</td><td>₹499</td></tr></table>';
    const text = htmlToText(html);
    expect(text).toContain('## Shipping');
    expect(text).toContain('- Standard 3 days');
    expect(text).toContain('Pro | ₹499');
  });
  it('decodes named and numeric entities', () => {
    const text = htmlToText('<p>Tom &amp; Jerry &mdash; caf&#233; &#x2603; &ldquo;hi&rdquo;</p>');
    expect(text).toContain('Tom & Jerry — café ☃ “hi”');
  });
});

describe('MAX_URL_BYTES bound exists for capped streaming reads (IN-08)', () => {
  it('declares a 2MB cap', () => {
    expect(MAX_URL_BYTES).toBe(2 * 1024 * 1024);
  });
});
