import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Every serverless entrypoint and shared lib must at least *load* — this
// catches broken import graphs in CI without needing any credentials,
// because all clients/env access in api/_lib is lazy.
const apiDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'api');
const entries = readdirSync(apiDir).filter((f) => f.endsWith('.js'));
const libs = readdirSync(path.join(apiDir, '_lib')).filter((f) => f.endsWith('.js'))
  .flatMap((f) => [`_lib/${f}`]);
const aiLibs = readdirSync(path.join(apiDir, '_lib', 'ai')).filter((f) => f.endsWith('.js'))
  .flatMap((f) => [`_lib/ai/${f}`]);

describe('api module graph loads without credentials', () => {
  for (const file of [...entries, ...libs, ...aiLibs]) {
    it(`imports api/${file}`, async () => {
      const mod = await import(`../api/${file}`);
      expect(mod).toBeTruthy();
      if (entries.includes(file)) expect(typeof mod.default).toBe('function');
    });
  }
});
