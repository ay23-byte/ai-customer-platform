#!/usr/bin/env node
// Backend latency benchmark (07.15/07.17) — local, disposable, DB-less mode.
//
// Boots scripts/server.mjs on loopback with NO Supabase/AI/Stripe env, so
// it measures application overhead for liveness, static delivery, and
// auth-rejection paths. Database-backed CRUD latencies require a real
// Postgres and are measured by scripts/verify-postgres.py semantics +
// staging runs (see docs/PERFORMANCE_REPORT.md) — never extrapolated here.
//
// Usage: node scripts/perf-benchmark.mjs [--requests 200] [--port 8471]
// Output: docs/evidence-phase07/perf.json (+ console summary)
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const argVal = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const N = Number(argVal('--requests', '200'));
const PORT = Number(argVal('--port', '8471'));
const BASE = `http://127.0.0.1:${PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function pct(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[Math.max(0, idx)] * 100) / 100;
}
function stats(samples) {
  const s = [...samples].sort((a, b) => a - b);
  return {
    count: s.length,
    p50_ms: pct(s, 50), p95_ms: pct(s, 95), p99_ms: pct(s, 99),
    max_ms: s.length ? Math.round(s[s.length - 1] * 100) / 100 : null,
    mean_ms: s.length ? Math.round((s.reduce((a, b) => a + b, 0) / s.length) * 100) / 100 : null,
  };
}

async function waitHealthy(deadlineMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < deadlineMs) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return true;
    } catch { /* not up yet */ }
    await sleep(150);
  }
  return false;
}

async function measure(label, method, urlPath, body) {
  // warmup
  for (let i = 0; i < 10; i++) {
    await fetch(`${BASE}${urlPath}`, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body });
  }
  const samples = [];
  let errors = 0;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) {
    const s = performance.now();
    try {
      const r = await fetch(`${BASE}${urlPath}`, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body });
      samples.push(performance.now() - s);
      if (r.status >= 500) errors++;
      await r.arrayBuffer();
    } catch { errors++; }
  }
  const elapsed = (performance.now() - t0) / 1000;
  return { endpoint: label, ...stats(samples), errors, throughput_rps: Math.round((N / elapsed) * 100) / 100 };
}

const env = { ...process.env, PORT: String(PORT) };
for (const k of Object.keys(env)) {
  if (/^(SUPABASE_|VITE_SUPABASE_|OPENAI_|ANTHROPIC_|GEMINI_|STRIPE_|AI_PROVIDER|AI_FALLBACK)/.test(k)) delete env[k];
}
const child = spawn(process.execPath, ['scripts/server.mjs'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
child.stdout.on('data', (d) => { serverLog += d; });
child.stderr.on('data', (d) => { serverLog += d; });

try {
  if (!(await waitHealthy())) throw new Error(`server did not become healthy on :${PORT}\n${serverLog.slice(-500)}`);
  const results = [];
  results.push(await measure('GET /api/health', 'GET', '/api/health'));
  results.push(await measure('GET /api/openapi', 'GET', '/api/openapi'));
  results.push(await measure('GET / (SPA html)', 'GET', '/'));
  results.push(await measure('GET /widget.js', 'GET', '/widget.js'));
  results.push(await measure('GET /api/widget (unknown key → 404)', 'GET', '/api/widget?key=rw_pub_missing'));
  results.push(await measure('GET /api/me (unauthenticated → 401)', 'GET', '/api/me'));
  results.push(await measure('POST /api/widget-chat (unknown key → 404)', 'POST', '/api/widget-chat', JSON.stringify({ public_key: 'rw_pub_missing', question: 'hi' })));

  const evidence = {
    tool: 'scripts/perf-benchmark.mjs',
    mode: 'local loopback, no DB/provider env (application overhead only)',
    requests_per_endpoint: N,
    measured_at: new Date().toISOString(),
    commit_sha: null,
    results,
  };
  try {
    const { execFileSync } = await import('node:child_process');
    evidence.commit_sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim();
  } catch { /* evidence still valid without sha */ }
  const outDir = path.join(root, 'docs/evidence-phase07');
  mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'perf.json');
  writeFileSync(outPath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`\nPERF BENCHMARK (n=${N} per endpoint, loopback, DB-less)\n`);
  for (const r of results) {
    console.log(`${r.endpoint.padEnd(48)} p50=${r.p50_ms}ms p95=${r.p95_ms}ms p99=${r.p99_ms}ms max=${r.max_ms}ms rps=${r.throughput_rps} err=${r.errors}`);
  }
  console.log(`\nEvidence: ${path.relative(root, outPath)}`);
} finally {
  child.kill('SIGTERM');
  await new Promise((r) => {
    const t = setTimeout(() => { child.kill('SIGKILL'); r(); }, 6000);
    child.once('exit', () => { clearTimeout(t); r(); });
  });
}
