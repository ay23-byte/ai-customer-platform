// Real-browser, credential-free preview regression. Does not test live auth.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const port = '5198';
const origin = 'http://127.0.0.1:' + port;
const server = spawn(process.execPath, ['scripts/server.mjs'], {
  env: { ...process.env, PORT: port }, stdio: 'inherit',
});
let browser;
try {
  let ready = false;
  for (let i = 0; i < 50; i++) {
    if (server.exitCode !== null) throw new Error('Standalone server exited');
    try {
      const res = await fetch(origin + '/api/health');
      if (res.ok) { ready = true; break; }
    } catch { /* startup */ }
    await delay(200);
  }
  if (!ready) throw new Error('Standalone server did not start');
  browser = await chromium.launch();
  await mkdir('test-results/sample-preview', { recursive: true });
  for (const [width, height] of [[390, 844], [768, 1024], [1440, 900]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    const api = [];
    const errors = [];
    page.on('request', (r) => {
      if (new URL(r.url()).pathname.startsWith('/api/')) api.push(r.url());
    });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(origin + '/?preview=demo');
    await page.getByText(/synthetic sample data for evaluation/i).waitFor();
    await page.getByText('Refund policy for unused items').waitFor();
    const sizes = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    if (api.length || errors.length || sizes.scroll > sizes.client) {
      throw new Error(JSON.stringify({ width, api, errors, sizes }));
    }
    await page.screenshot({ path: 'test-results/sample-preview/preview-' + width + '.png', fullPage: true });
    await page.getByRole('link', { name: 'Back to application' }).click();
    await page.getByText('Authentication is not configured').waitFor();
    console.log('PASS', width, 'px: preview has no API traffic or overflow; normal auth gate remains active');
    await page.close();
  }
} finally {
  await browser?.close();
  if (server.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
}
