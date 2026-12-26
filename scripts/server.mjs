// Production server (SALE-006): serves the built SPA from dist/ and mounts
// the same api/*.js handlers used on Vercel. No dependencies.
//
//   npm run build && node scripts/server.mjs        (PORT env, default 8080)
//
// The marketing site in marketing/ is static and can be served by any
// static host separately; this server is the application itself.
import { createServer } from 'node:http';
import { createReadStream, readdirSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadDotEnv } from './env-file.mjs';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
loadDotEnv(root); // standalone server: honour ./.env like `vite` does (real env wins)
const distDir = path.join(root, 'dist');
const apiDir = path.join(root, 'api');
// Recursive discovery (Phase 05): nested handlers such as api/v1/agents.js
// and api/webhooks/incoming.js route under /api/v1/agents etc. _lib excluded.
function discoverRoutes(dir, prefix = '') {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('_')) continue;
    if (entry.isDirectory()) out.push(...discoverRoutes(path.join(dir, entry.name), `${prefix}${entry.name}/`));
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(`${prefix}${entry.name.replace(/\.js$/, '')}`);
  }
  return out;
}
const routes = discoverRoutes(apiDir).sort((a, b) => b.length - a.length); // longest prefix first
function matchRoute(pathname) {
  const rest = pathname.slice('/api/'.length);
  return routes.find((r) => rest === r || rest.startsWith(`${r}/`)) || null;
}
const handlerCache = new Map();

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8', '.map': 'application/json',
};
// Mirrors the Content-Security-Policy in vercel.json.
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' https://*.supabase.co; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', CSP);
}

async function handleApi(req, res, name) {
  req.query = Object.fromEntries(new URL(req.url || '/', 'http://localhost').searchParams.entries());
  if (!handlerCache.has(name)) handlerCache.set(name, await import(pathToFileURL(path.join(apiDir, `${name}.js`)).href));
  await handlerCache.get(name).default(req, res);
}

function serveStatic(req, res, pathname) {
  let file = path.normalize(path.join(distDir, pathname));
  // Separator-aware check: a bare startsWith(distDir) would also match a
  // sibling like "<distDir>-evil" after ../ traversal.
  if (!(file === distDir || file.startsWith(distDir + path.sep))) { res.statusCode = 403; return res.end('Forbidden'); }
  let st = null;
  try { st = statSync(file); } catch { /* fall through to SPA fallback */ }
  if (!st || !st.isFile()) {
    file = path.join(distDir, 'index.html');
    try { st = statSync(file); } catch {
      res.statusCode = 404;
      return res.end('Not found — run `npm run build` first.');
    }
  }
  const ext = path.extname(file).toLowerCase();
  res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
  if (pathname === '/widget.js') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=300');
  } else if (pathname.startsWith('/assets/')) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (ext === '.html') {
    res.setHeader('Cache-Control', 'no-cache');
  }
  if (req.method === 'HEAD') return res.end();
  createReadStream(file).pipe(res);
}

const server = createServer(async (req, res) => {
  securityHeaders(res);
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      const name = matchRoute(url.pathname);
      if (name) { await handleApi(req, res, name); return; }
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; return res.end('Method not allowed'); }
    serveStatic(req, res, decodeURIComponent(url.pathname));
  } catch (e) {
    console.error('[server] request failed', e);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: { code: 'internal_error', message: 'Internal server error' } }));
    }
  }
});

const port = Number(process.env.PORT || 8080);
server.listen(port, '0.0.0.0', () => console.log(`ResolveAI listening on http://0.0.0.0:${port}`));

// Graceful shutdown (07.22): stop accepting, drain, exit. Force-exit after
// 5s so a hung keep-alive/stream cannot block container stop forever.
let shuttingDown = false;
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] ${sig} received, draining…`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000);
  });
}
