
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

const routes = new Set(
  readdirSync(apiDir)
    .filter((f) => f.endsWith('.js'))
    .map((f) => f.replace(/\.js$/, ''))
);

export default function resolveAiApiPlugin() {
  // API handlers read process.env; Vite only injects VITE_* into
  // import.meta.env. Load ./.env here so `npm run dev` works from a
  // fresh clone (with or without a .env file) on every platform.
  loadDotEnv(path.join(apiDir, '..'));
  const cache = new Map();

  const middleware = async (req, res, next) => {
    const url = new URL(req.url || '/', 'http://localhost');

    if (!url.pathname.startsWith('/api/')) return next();

    const name = url.pathname.slice('/api/'.length).split('/')[0];

    if (!routes.has(name)) return next();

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
