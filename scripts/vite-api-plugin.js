
 // Local-dev adapter: mounts the Vercel-style api/*.js handlers under Vite
// so `npm run dev` exercises the exact same server code as production.
// On Vercel these files are deployed as serverless functions instead.

import { readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { loadDotEnv } from './env-file.mjs';

const apiDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'api'
);

// Recursive discovery mirrors scripts/server.mjs (Phase 05 nested routes).
function discoverRoutes(dir, prefix = '') {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('_')) continue;
    if (entry.isDirectory()) out.push(...discoverRoutes(path.join(dir, entry.name), `${prefix}${entry.name}/`));
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(`${prefix}${entry.name.replace(/\.js$/, '')}`);
  }
  return out;
}
const routes = discoverRoutes(apiDir).sort((a, b) => b.length - a.length);
function matchRoute(pathname) {
  const rest = pathname.slice('/api/'.length);
  return routes.find((r) => rest === r || rest.startsWith(`${r}/`)) || null;
}

export default function resolveAiApiPlugin() {
  // API handlers read process.env; Vite only injects VITE_* into
  // import.meta.env. Load ./.env here so `npm run dev` works from a
  // fresh clone (with or without a .env file) on every platform.
  loadDotEnv(path.join(apiDir, '..'));
  const cache = new Map();

  const middleware = async (req, res, next) => {
    const url = new URL(req.url || '/', 'http://localhost');

    if (!url.pathname.startsWith('/api/')) return next();

    const name = matchRoute(url.pathname);

    if (!name) return next();

    req.query = Object.fromEntries(url.searchParams.entries());

    try {
      if (!cache.has(name)) {
        const modulePath = path.join(apiDir, `${name}.js`);
        const moduleUrl = pathToFileURL(modulePath).href;

        cache.set(name, await import(moduleUrl));
      }

      const mod = cache.get(name);
      await mod.default(req, res);

    } catch (e) {
      console.error(`[dev-api] ${name} failed`, e);

      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');

        res.end(JSON.stringify({
          error: {
            code: 'internal_error',
            message: 'Internal server error (dev adapter)'
          }
        }));
      }
    }
  };

  return {
    name: 'resolveai-api-dev',

    configureServer(server) {
      server.middlewares.use(middleware);
    },

    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
