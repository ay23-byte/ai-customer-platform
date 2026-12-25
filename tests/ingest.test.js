import { describe, it, expect } from 'vitest';
import { isPrivateIp, validateUrl, htmlToText, csvToText, extractFileText, fetchUrlText } from '../api/_lib/ingest.js';

describe('SSRF guard: isPrivateIp', () => {
  it('blocks loopback, private, link-local and metadata addresses', () => {
    for (const ip of ['127.0.0.1', '10.0.0.5', '192.168.1.1', '172.16.0.1', '172.31.255.255', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', 'ff02::1']) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
  });
  it('allows public addresses', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.32.0.1', '2606:4700:4700::1111']) {
      expect(isPrivateIp(ip), ip).toBe(false);
    }
  });
});

describe('SSRF guard: validateUrl', () => {
  it('rejects non-https, credentials, localhost and metadata hosts', () => {
    expect(() => validateUrl('http://example.com/page')).toThrow();
    expect(() => validateUrl('https://user:pass@example.com/')).toThrow();
    expect(() => validateUrl('https://localhost/admin')).toThrow();
    expect(() => validateUrl('https://169.254.169.254/latest/meta-data')).toThrow();
    expect(() => validateUrl('https://127.0.0.1/')).toThrow();
    expect(() => validateUrl('ftp://example.com/file')).toThrow();
    expect(() => validateUrl('not a url')).toThrow();
  });
  it('accepts normal public https URLs', () => {
    expect(validateUrl('https://example.com/help/refunds').hostname).toBe('example.com');
  });
});

describe('fetchUrlText redirect handling', () => {
  it('re-validates redirects and rejects a hop to a metadata IP', async () => {
    const fetchImpl = async (url) => {
      if (String(url).includes('robots.txt')) return { ok: false, status: 404, text: async () => '', headers: { get: () => null } };
      return { ok: true, status: 302, headers: { get: (h) => (h === 'location' ? 'https://169.254.169.254/latest' : null) }, arrayBuffer: async () => new ArrayBuffer(0), text: async () => '' };
    };
    const lookup = async () => [{ address: '93.184.216.34', family: 4 }];
    await expect(fetchUrlText('https://example.com/start', { fetchImpl, lookup })).rejects.toThrow();
  });
  it('blocks hosts resolving to private addresses (DNS rebinding shape)', async () => {
    const lookup = async () => [{ address: '10.1.2.3', family: 4 }];
    const fetchImpl = async () => { throw new Error('must not be called'); };
    await expect(fetchUrlText('https://sneaky.example.com/', { fetchImpl, lookup })).rejects.toThrow(/private/i);
  });
});

describe('text extraction', () => {
  it('strips scripts/styles/tags from HTML', () => {
    const html = '<html><head><style>x{}</style><script>alert(1)</script></head><body><h1>Refunds</h1><p>30 days</p></body></html>';
    const text = htmlToText(html);
    expect(text).toContain('Refunds');
    expect(text).not.toContain('alert(1)');
  });
  it('converts CSV rows to labelled text', () => {
    const text = csvToText('question,answer\nWhere are you?,Everywhere\n');
    expect(text).toContain('question: Where are you?');
    expect(text).toContain('answer: Everywhere');
  });
  it('extracts txt and rejects fake binaries / unsupported types', async () => {
    const ok = await extractFileText('notes.txt', Buffer.from('Hello knowledge'));
    expect(ok.text).toContain('Hello knowledge');
    await expect(extractFileText('evil.exe', Buffer.from('MZ'))).rejects.toThrow(/Unsupported/);
    await expect(extractFileText('fake.pdf', Buffer.from('not a pdf'))).rejects.toThrow(/does not match/);
    await expect(extractFileText('bin.txt', Buffer.from([0x00, 0x01, 0x02]))).rejects.toThrow(/binary/);
  });
});
