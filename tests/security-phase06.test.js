// Phase 06 defensive security regression suite (06.23).
// Covers: client-IP trust, error-message hygiene, Host-header gating,
// URL validation, SSRF guards, robots timeout, extraction caps,
// CORS preflight, in-memory limiter fallback, tenant selection,
// Stripe signature tolerance, and the static-server traversal pin.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';

import { clientIp, handleCors } from '../api/_lib/http.js';
import { enforceRateLimit } from '../api/_lib/ratelimit.js';
import { listMemberships, pickWorkspaceId } from '../api/_lib/auth.js';
import { httpsUrlOrEmpty } from '../api/_lib/validate.js';
import { billingBaseUrl } from '../api/billing.js';
import { verifyStripeSignature } from '../api/_lib/billing.js';
import {
  isPrivateIp, validateUrl, fetchUrlText, extractFileText, MAX_EXTRACTED_CHARS,
} from '../api/_lib/ingest.js';

const ENV_KEYS = ['TRUST_PROXY_HEADERS', 'VERCEL', 'APP_URL', 'APP_ALLOWED_ORIGINS'];
let savedEnv = {};
beforeEach(() => {
  savedEnv = {};
  for (const k of ENV_KEYS) { savedEnv[k] = process.env[k]; delete process.env[k]; }
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k];
  }
});

function fakeRes() {
  const headers = {};
  return {
    headers, statusCode: 200, headersSent: false, writableEnded: false,
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    end() { this.writableEnded = true; },
  };
}

describe('clientIp proxy trust (06.12)', () => {
  const req = (xff) => ({ headers: xff ? { 'x-forwarded-for': xff } : {}, socket: { remoteAddress: '203.0.113.9' } });

  it('ignores X-Forwarded-For when no trusted proxy is declared', () => {
    expect(clientIp(req('1.2.3.4, 5.6.7.8'))).toBe('203.0.113.9');
  });
  it('uses the first hop only with TRUST_PROXY_HEADERS=1', () => {
    process.env.TRUST_PROXY_HEADERS = '1';
    expect(clientIp(req('1.2.3.4, 5.6.7.8'))).toBe('1.2.3.4');
  });
  it('uses the last (edge-appended) hop on Vercel', () => {
    process.env.VERCEL = '1';
    expect(clientIp(req('1.2.3.4, 5.6.7.8'))).toBe('5.6.7.8');
  });
  it('falls back to unknown without socket or headers', () => {
    expect(clientIp({ headers: {} })).toBe('unknown');
  });
});

describe('error-message hygiene (06.21)', () => {
  it('listMemberships does not leak raw DB error text', async () => {
    const fakeDb = {
      from: () => ({
        select: () => ({
          eq: async () => ({ data: null, error: { message: 'relation "secret_table" does not exist' } }),
        }),
      }),
    };
    await expect(listMemberships(fakeDb, 'u1')).rejects.toThrow('Could not verify your workspace membership');
    await expect(listMemberships(fakeDb, 'u1')).rejects.not.toThrow(/secret_table/);
  });
});

describe('billing base URL gating (06.8)', () => {
  it('prefers APP_URL regardless of Host', () => {
    process.env.APP_URL = 'https://app.example.com/';
    expect(billingBaseUrl({ headers: { host: 'evil.example.com' } })).toBe('https://app.example.com');
  });
  it('uses an allowlisted Host origin when APP_URL is unset', () => {
    process.env.APP_ALLOWED_ORIGINS = 'https://app.example.com';
    expect(billingBaseUrl({ headers: { host: 'app.example.com', 'x-forwarded-proto': 'https' } }))
      .toBe('https://app.example.com');
  });
  it('refuses a non-allowlisted Host (no Host-header poisoning)', () => {
    expect(billingBaseUrl({ headers: { host: 'evil.example.com', 'x-forwarded-proto': 'https' } })).toBeNull();
  });
  it('returns null without a Host header', () => {
    expect(billingBaseUrl({ headers: {} })).toBeNull();
  });
});

describe('httpsUrlOrEmpty (06.8)', () => {
  it('accepts https and empty-to-clear', () => {
    expect(httpsUrlOrEmpty({ logo_url: 'https://cdn.example.com/a.png' }, 'logo_url')).toBe('https://cdn.example.com/a.png');
    expect(httpsUrlOrEmpty({ logo_url: '' }, 'logo_url')).toBe('');
    expect(httpsUrlOrEmpty({}, 'logo_url')).toBeUndefined();
  });
  it('rejects http, javascript:, whitespace and quote breakout', () => {
    for (const bad of ['http://x.example/a.png', 'javascript:alert(1)', 'https://x.example/a b.png', 'https://x.example/a".png']) {
      expect(() => httpsUrlOrEmpty({ logo_url: bad }, 'logo_url')).toThrow(/https URL/);
    }
  });
});

describe('SSRF guards (06.10)', () => {
  it('rejects non-https, credentialed, local and private targets', () => {
    const bad = [
      'http://example.com/page',
      'ftp://example.com/file',
      'https://user:pass@example.com/',
      'https://localhost/admin',
      'https://printer.local/',
      'https://db.internal/',
      'https://10.0.0.5/',
      'https://172.16.0.5/',
      'https://192.168.1.1/',
      'https://169.254.169.254/latest/meta-data/',
      'https://100.64.0.1/',
      'https://0.0.0.0/',
      'https://[::1]/',
    ];
    for (const u of bad) expect(() => validateUrl(u), u).toThrow();
  });
  it('detects IPv4-mapped IPv6 private addresses', () => {
    expect(isPrivateIp('::ffff:10.0.0.1')).toBe(true);
    expect(isPrivateIp('::ffff:8.8.8.8')).toBe(false);
    expect(isPrivateIp('8.8.8.8')).toBe(false);
    expect(isPrivateIp('224.0.0.1')).toBe(true);
    expect(isPrivateIp('fc00::1')).toBe(true);
  });
  it('accepts a normal public https URL', () => {
    expect(validateUrl('https://example.com/docs').hostname).toBe('example.com');
  });
  it('re-validates redirect targets (redirect to private IP is refused)', async () => {
    const lookup = async () => [{ address: '93.184.216.34', family: 4 }];
    const fetchImpl = async (url) => {
      if (url.includes('robots.txt')) return { ok: false, status: 404, headers: { get: () => null }, text: async () => '' };
      return { ok: false, status: 302, headers: { get: (h) => (h.toLowerCase() === 'location' ? 'https://10.0.0.1/secret' : null) } };
    };
    await expect(fetchUrlText('https://example.com/a', { fetchImpl, lookup })).rejects.toThrow();
  });
  it('time-boxes robots.txt and never follows its redirects', async () => {
    const lookup = async () => [{ address: '93.184.216.34', family: 4 }];
    let robotsOpts = null;
    const started = Date.now();
    const fetchImpl = (url, opts = {}) => {
      if (url.includes('robots.txt')) {
        robotsOpts = opts;
        return new Promise((_, reject) => {
          opts.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        });
      }
      return Promise.resolve({
        ok: true, status: 200,
        headers: { get: () => 'text/html' },
        body: null,
        arrayBuffer: async () => Buffer.from('<p>Hello docs</p>'),
      });
    };
    const out = await fetchUrlText('https://example.com/a', { fetchImpl, lookup, robotsTimeoutMs: 50 });
    expect(out.text).toContain('Hello docs');
    expect(Date.now() - started).toBeLessThan(2000);
    expect(robotsOpts.redirect).toBe('error');
    expect(robotsOpts.signal).toBeTruthy();
  });
});

describe('file extraction caps (06.9)', () => {
  it('refuses extracted text beyond MAX_EXTRACTED_CHARS', async () => {
    const buf = Buffer.from('a'.repeat(MAX_EXTRACTED_CHARS + 1));
    await expect(extractFileText('big.txt', buf)).rejects.toThrow(/split the document/);
  });
  it('still accepts normal text files', async () => {
    const out = await extractFileText('notes.md', Buffer.from('# Title\n\nbody'));
    expect(out.text).toContain('body');
  });
});

describe('CORS preflight (06.11)', () => {
  it('advertises Idempotency-Key for allowlisted origins', () => {
    process.env.APP_ALLOWED_ORIGINS = 'https://app.example.com';
    const res = fakeRes();
    const handled = handleCors({ method: 'OPTIONS', headers: { origin: 'https://app.example.com' } }, res);
    expect(handled).toBe(true);
    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-headers']).toContain('Idempotency-Key');
  });
  it('rejects preflight from unlisted origins', () => {
    const res = fakeRes();
    const handled = handleCors({ method: 'OPTIONS', headers: { origin: 'https://evil.example.com' } }, res);
    expect(handled).toBe(true);
    expect(res.statusCode).toBe(403);
  });
});

describe('rate limiter fallback (06.12)', () => {
  it('enforces the in-memory limit when the DB limiter is unavailable', async () => {
    const key = `test-rl:${Date.now()}:${Math.random()}`;
    const req = { headers: {}, socket: { remoteAddress: '198.51.100.7' } };
    await enforceRateLimit(req, fakeRes(), key, { limit: 2, windowMs: 60_000 });
    await enforceRateLimit(req, fakeRes(), key, { limit: 2, windowMs: 60_000 });
    await expect(enforceRateLimit(req, fakeRes(), key, { limit: 2, windowMs: 60_000 }))
      .rejects.toThrow(expect.objectContaining({ status: 429 }));
  });
});

describe('tenant selection isolation (06.5)', () => {
  const memberships = [{ workspace_id: '11111111-1111-1111-1111-111111111111', role: 'agent' }];
  it('refuses a workspace the user does not belong to', () => {
    expect(() => pickWorkspaceId({ headerId: '22222222-2222-2222-2222-222222222222', memberships }))
      .toThrow(/not a member/);
  });
  it('defaults to the sole membership', () => {
    expect(pickWorkspaceId({ memberships }).workspaceId).toBe('11111111-1111-1111-1111-111111111111');
  });
  it('requires an explicit id for multi-workspace users', () => {
    const multi = [...memberships, { workspace_id: '33333333-3333-3333-3333-333333333333', role: 'viewer' }];
    expect(() => pickWorkspaceId({ memberships: multi })).toThrow(/required/);
  });
});

describe('Stripe signature verification (06.14)', () => {
  const secret = 'whsec_test_secret';
  const body = '{"id":"evt_1"}';
  const sign = (t, b) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${b}`).digest('hex')}`;
  it('accepts a fresh valid signature', () => {
    const t = Math.floor(Date.now() / 1000);
    expect(verifyStripeSignature(body, sign(t, body), secret, { nowSeconds: t })).toBe(true);
  });
  it('rejects tampered bodies and stale timestamps', () => {
    const t = Math.floor(Date.now() / 1000);
    expect(verifyStripeSignature('{"id":"evt_2"}', sign(t, body), secret, { nowSeconds: t })).toBe(false);
    expect(verifyStripeSignature(body, sign(t, body), secret, { nowSeconds: t + 3600 })).toBe(false);
  });
});

describe('static server traversal pin (06.18)', () => {
  it('scripts/server.mjs uses a separator-aware dist prefix check', () => {
    const src = readFileSync(new URL('../scripts/server.mjs', import.meta.url), 'utf8');
    expect(src).toContain('distDir + path.sep');
    expect(src).not.toContain('if (!file.startsWith(distDir))');
  });
});
