import dns from 'node:dns/promises';
import net from 'node:net';
import { badRequest } from './http.js';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_URL_BYTES = 2 * 1024 * 1024;
export const MAX_EXTRACTED_CHARS = 10_000_000;
const ALLOWED_EXT = ['pdf', 'docx', 'txt', 'md', 'markdown', 'csv'];

export function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 169 && b === 254) return true; // link-local incl. cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a >= 224) return true; // multicast/reserved
    return false;
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === '::1' || v === '::') return true;
    if (v.startsWith('fe80:') || v.startsWith('fec0:')) return true; // link-local
    if (v.startsWith('fc') || v.startsWith('fd')) return true; // unique local (fc00::/7 approx)
    if (v.startsWith('ff')) return true; // multicast
    if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
    if (v.startsWith('2001:db8:')) return true; // documentation
    return false;
  }
  return true; // unparseable treated as unsafe
}

/** Validate a user-supplied URL before any fetch (SSRF guard). */
export function validateUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw badRequest('source URL is not a valid URL'); }
  if (u.protocol !== 'https:') throw badRequest('Only https:// URLs can be ingested');
  if (u.username || u.password) throw badRequest('URLs with embedded credentials are not allowed');
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw badRequest('Local/internal hosts cannot be ingested');
  }
  // URL.hostname keeps brackets on IPv6 literals ('[::1]'); strip them or
  // net.isIP() misses the literal entirely.
  const bareHost = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (net.isIP(bareHost) && isPrivateIp(bareHost)) throw badRequest('Private/reserved IP addresses cannot be ingested');
  return u;
}

async function assertHostResolvesPublicly(hostname, lookup = dns.lookup) {
  const bare = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  if (net.isIP(bare)) {
    if (isPrivateIp(bare)) throw badRequest('Private/reserved IP addresses cannot be ingested');
    return;
  }
  const records = await lookup(hostname, { all: true }).catch(() => { throw badRequest('Could not resolve URL host'); });
  if (!records.length || records.some((r) => isPrivateIp(r.address))) {
    throw badRequest('URL host resolves to a private/reserved address');
  }
}

function safeCodePoint(cp) {
  if (!Number.isInteger(cp) || cp < 0 || cp > 0x10FFFF) return '�';
  try { return String.fromCodePoint(cp); } catch { return '�'; }
}

export function htmlToText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|section|article|header|footer|main|blockquote|pre)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<h[1-6][^>]*>/gi, '\n\n## ')
    .replace(/<\/h[1-6]>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<tr[^>]*>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&apos;/gi, "'")
    .replace(/&mdash;/gi, '—').replace(/&ndash;/gi, '–')
    .replace(/&lsquo;/gi, '‘').replace(/&rsquo;/gi, '’')
    .replace(/&ldquo;/gi, '“').replace(/&rdquo;/gi, '”')
    .replace(/&hellip;/gi, '…').replace(/&copy;/gi, '©').replace(/&reg;/gi, '®').replace(/&trade;/gi, '™')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => safeCodePoint(Number(dec)))
    .replace(/[ \t]+/g, ' ')
    .replace(/ +\n/g, '\n')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

/** RFC-4180-style CSV parser: quoted fields, escaped "" quotes, commas and
 * newlines inside quoted fields, CRLF or LF line endings. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const s = String(text || '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

export function csvToText(csv) {
  const rows = parseCsv(csv);
  if (rows.length < 2) return String(csv || '').trim();
  const headers = rows[0].map((h) => String(h).trim());
  if (headers.length === 1) return rows.slice(1).map((r) => String(r[0] ?? '')).join('\n');
  return rows.slice(1).map((cells) =>
    headers.map((h, i) => `${h}: ${String(cells[i] ?? '').trim()}`).join('; ')
  ).join('\n');
}

export function fileExtension(filename) {
  const m = /\.([a-z0-9]+)$/i.exec(String(filename || ''));
  return m ? m[1].toLowerCase() : '';
}
function magic(buffer, ext) {
  if (ext === 'pdf') return buffer.subarray(0, 5).toString() === '%PDF-';
  if (ext === 'docx') return buffer[0] === 0x50 && buffer[1] === 0x4b; // ZIP
  return true; // text formats verified by decode below
}

/** Bound extracted text so a decompression-expanding document (e.g. a
 * crafted DOCX) cannot push unbounded content into storage/prompts. */
function capExtracted(text) {
  if (text.length > MAX_EXTRACTED_CHARS) {
    throw badRequest(`Extracted text exceeds ${MAX_EXTRACTED_CHARS / 1_000_000} million characters — split the document into smaller files`);
  }
  return text;
}

/** Extract plain text from an uploaded file buffer. Throws HttpError(400)
 * with a user-facing reason on unsupported/corrupt input. Size already
 * enforced by caller; double-checked here. */
export async function extractFileText(filename, buffer) {
  const ext = fileExtension(filename);
  if (!ALLOWED_EXT.includes(ext)) throw badRequest(`Unsupported file type '.${ext || '?'}' — allowed: ${ALLOWED_EXT.join(', ')}`);
  if (!buffer?.length) throw badRequest('Uploaded file is empty');
  if (buffer.length > MAX_FILE_BYTES) throw badRequest(`File exceeds ${MAX_FILE_BYTES / 1024 / 1024}MB limit`);
  if (!magic(buffer, ext)) throw badRequest('File content does not match its extension');
  if (ext === 'pdf') {
    let parsed;
    try {
      const { default: pdfParse } = await import('pdf-parse/lib/pdf-parse.js');
      // Normalize to an exact-size Uint8Array: pdf.js (v1.10.100 bundled
      // with pdf-parse) intermittently throws "bad XRef entry" on pooled
      // Buffer views with byteOffset != 0 (07.7 finding). Upload parsers
      // may hand us pooled slices; the copy is bounded by MAX_FILE_BYTES.
      parsed = await pdfParse(new Uint8Array(buffer));
    } catch { throw badRequest('Could not extract text from this PDF — the file may be corrupt or encrypted'); }
    if (!parsed.text?.trim()) throw badRequest('No extractable text found in PDF (scanned PDFs need OCR)');
    return {
      text: capExtracted(parsed.text), type: 'document',
      meta: { pages: parsed.numpages ?? null, pdf_title: parsed.info?.Title || null, pdf_author: parsed.info?.Author || null },
    };
  }
  if (ext === 'docx') {
    let html = ''; let warnings = 0;
    try {
      const mammoth = await import('mammoth');
      // HTML conversion preserves headings/lists/tables far better than raw
      // text; our htmlToText then keeps that structure as markdown-ish text.
      const converted = await mammoth.convertToHtml({ buffer });
      html = converted.value || '';
      warnings = (converted.messages || []).filter((m) => m.type === 'warning').length;
      if (!html.trim()) {
        const raw = await mammoth.extractRawText({ buffer });
        html = raw.value || '';
      }
    } catch { throw badRequest('Could not extract text from this DOCX — the file may be corrupt'); }
    const text = capExtracted(htmlToText(html));
    if (!text.trim()) throw badRequest('No extractable text found in DOCX');
    return { text, type: 'document', meta: { warnings } };
  }
  const text = buffer.toString('utf8');
  if (text.includes('\u0000')) throw badRequest('File appears to be binary, not text');
  return { text: capExtracted(ext === 'csv' ? csvToText(text) : text), type: 'document' };
}

/** Read a response body with a hard byte cap enforced DURING streaming
 * (IN-08 hardening: never buffer an unbounded page in memory first). */
async function readBodyCapped(res, capBytes) {
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > capBytes) {
        try { await reader.cancel(); } catch { /* noop */ }
        throw badRequest(`Page exceeds ${capBytes / 1024 / 1024}MB limit`);
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > capBytes) throw badRequest(`Page exceeds ${capBytes / 1024 / 1024}MB limit`);
  return buf;
}

/** Fetch a public web page as text: SSRF-guarded, size/time capped,
 * redirects re-validated, robots.txt honoured (best effort). */
export async function fetchUrlText(rawUrl, { timeoutMs = 10000, robotsTimeoutMs = 5000, fetchImpl = fetch, lookup = dns.lookup } = {}) {
  let current = validateUrl(rawUrl);
  let robotsChecked = false;
  for (let hop = 0; hop <= 3; hop++) {
    await assertHostResolvesPublicly(current.hostname, lookup);
    if (!robotsChecked) {
      robotsChecked = true;
      const disallowed = await robotsDisallows(current, fetchImpl, robotsTimeoutMs).catch(() => false);
      if (disallowed) throw badRequest('The site\'s robots.txt disallows crawling this URL');
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetchImpl(current.toString(), {
        redirect: 'manual', signal: ctrl.signal,
        headers: { 'User-Agent': 'ResolveAI-KnowledgeIngestion/1.0 (+https://resolveai.app)', Accept: 'text/html,text/plain,text/markdown' },
      });
    } catch (e) {
      clearTimeout(t);
      // Generic text: upstream/network error details must not leak to clients.
      throw badRequest(e.name === 'AbortError' ? 'Could not fetch URL: timed out' : 'Could not fetch URL (network error)');
    }
    clearTimeout(t);
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = validateUrl(new URL(res.headers.get('location'), current).toString());
      continue;
    }
    if (!res.ok) throw badRequest(`URL responded with HTTP ${res.status}`);
    const ctype = res.headers.get('content-type') || '';
    if (!/(text\/html|text\/plain|text\/markdown|application\/xhtml)/i.test(ctype)) {
      throw badRequest(`Unsupported content type '${ctype || 'unknown'}' — only HTML/plain pages can be ingested from URLs`);
    }
    const buf = await readBodyCapped(res, MAX_URL_BYTES);
    const body = buf.toString('utf8');
    return { text: /html/i.test(ctype) ? htmlToText(body) : body, url: current.toString() };
  }
  throw badRequest('Too many redirects');
}

async function robotsDisallows(url, fetchImpl, timeoutMs = 5000) {
  // robots.txt comes from the same untrusted host: time-box it and never
  // follow redirects (a redirect could bounce the fetch to an internal host).
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(new URL('/robots.txt', url).toString(), { headers: { 'User-Agent': 'ResolveAI-KnowledgeIngestion/1.0' }, redirect: 'error', signal: ctrl.signal });
  } catch { return false; } finally { clearTimeout(t); }
  if (!res.ok) return false;
  const txt = await res.text();
  let applies = false; const rules = [];
  for (const line of txt.split(/\r?\n/)) {
    const m = /^([^#]+):\s*(.*)$/.exec(line.trim());
    if (!m) continue;
    const k = m[1].toLowerCase(); const v = m[2].trim();
    if (k === 'user-agent') applies = /resolveai|^\*$/i.test(v); // new group resets applicability
    else if (k === 'disallow' && applies && v) rules.push(v);
  }
  return rules.some((r) => url.pathname.startsWith(r));
}
export { assertHostResolvesPublicly };
