#!/usr/bin/env node
// Controlled local load test (07.16) — loopback only, hard caps, abortable.
//
// Boots scripts/server.mjs (DB-less env) and drives closed-loop workers at
// concurrency levels 1/10/25/50 (100 only with LOAD_MAX_VU=100 — the
// sandbox/CI default cap is 50). A level aborts early if its error rate
// exceeds 20% (safety threshold) — results are marked `aborted: true`.
//
// Usage: node scripts/load-test.mjs [--port 8472] [--levels 1,10,25,50]
//        LOAD_MAX_VU=100 node scripts/load-test.mjs --levels 100
// Output: docs/evidence-phase07/load.json (+ console summary)
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const argVal = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const PORT = Number(argVal('--port', '8472'));
const MAX_VU = Number(process.env.LOAD_MAX_VU || '50');
const LEVELS = String(argVal('--levels', '1,10,25,50'))
  .split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0 && n <= MAX_VU);
const BASE = `http://127.0.0.1:${PORT}`;
const PER_VU_REQUESTS = 20;
const ABORT_ERROR_RATE = 0.2;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (sorted, p) => {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[Math.max(0, idx)] * 100) / 100;
};

async function waitHealthy(deadlineMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < deadlineMs) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return true; } catch { /* retry */ }
    await sleep(150);
  }
  return false;
}

async function runLevel(vu) {
  const total = vu * PER_VU_REQUESTS;
  const samples = [];
  let errors = 0; let done = 0; let aborted = false;
  const t0 = performance.now();
  async function worker() {
    for (let i = 0; i < PER_VU_REQUESTS; i++) {
      if (aborted) return;
      const s = performance.now();
      try {
        const r = await fetch(`${BASE}/api/health`);
        samples.push(performance.now() - s);
        if (r.status >= 500) errors++;
        await r.arrayBuffer();
      } catch { errors++; samples.push(performance.now() - s); }
      done++;
      if (done >= 20 && errors / Math.max(1, done) > ABORT_ERROR_RATE) aborted = true;
    }
  }
  await Promise.all(Array.from({ length: vu }, () => worker()));
  const elapsed = (performance.now() - t0) / 1000;
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    concurrency: vu,
    requests: done,
    planned_requests: total,
    aborted,
    errors,
    error_rate: Math.round((errors / Math.max(1, done)) * 10000) / 10000,
    throughput_rps: Math.round((done / elapsed) * 100) / 100,
    p50_ms: pct(sorted, 50), p95_ms: pct(sorted, 95), p99_ms: pct(sorted, 99),
    max_ms: sorted.length ? Math.round(sorted[sorted.length - 1] * 100) / 100 : null,
  };
}

const env = { ...process.env, PORT: String(PORT) };
for (const k of Object.keys(env)) {
  if (/^(SUPABASE_|VITE_SUPABASE_|OPENAI_|ANTHROPIC_|GEMINI_|STRIPE_|AI_PROVIDER|AI_FALLBACK)/.test(k)) delete env[k];
}
const child = spawn(process.execPath, ['scripts/server.mjs'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });

try {
  if (!(await waitHealthy())) throw new Error(`server did not become healthy on :${PORT}`);
  const levels = [];
  for (const vu of LEVELS) {
    const r = await runLevel(vu);
    levels.push(r);
    console.log(`VU=${String(vu).padStart(3)} req=${r.requests}/${r.planned_requests} rps=${r.throughput_rps} p50=${r.p50_ms}ms p95=${r.p95_ms}ms p99=${r.p99_ms}ms err=${r.error_rate}${r.aborted ? ' ABORTED(safety)' : ''}`);
  }
  const evidence = {
    tool: 'scripts/load-test.mjs',
    mode: 'local loopback closed-loop against GET /api/health (DB-less); app-overhead only, not a capacity claim',
    max_vu_cap: MAX_VU,
    per_vu_requests: PER_VU_REQUESTS,
    abort_error_rate_threshold: ABORT_ERROR_RATE,
    measured_at: new Date().toISOString(),
    commit_sha: (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim(); } catch { return null; } })(),
    levels,
  };
  const outDir = path.join(root, 'docs/evidence-phase07');
  mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'load.json');
  writeFileSync(outPath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`\nEvidence: ${path.relative(root, outPath)}`);
} finally {
  child.kill('SIGTERM');
  await new Promise((r) => {
    const t = setTimeout(() => { child.kill('SIGKILL'); r(); }, 6000);
    child.once('exit', () => { clearTimeout(t); r(); });
  });
}
