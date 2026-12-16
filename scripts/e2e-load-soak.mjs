#!/usr/bin/env node
/**
 * E11: Concurrency & scale benchmark against disposable local stack.
 * Measures p50/p95/p99 latency for 300 simulated concurrent clients polling gallery/changes/wall.
 */
import {writeFileSync} from 'node:fs';

const baseUrl = process.env.ANIVER_E2E_URL;
if (!baseUrl || !['127.0.0.1', 'localhost'].includes(new URL(baseUrl).hostname) || process.env.ANIVER_E2E_DISPOSABLE !== '1') {
  console.error('BLOCKED: E11 load test runs only against disposable loopback stack (ANIVER_E2E_DISPOSABLE=1).');
  process.exit(2);
}

const clients = Number(process.env.ANIVER_LOAD_CLIENTS || 300);
const rounds = Number(process.env.ANIVER_LOAD_ROUNDS || 3);
const outPath = process.env.ANIVER_E11_OUT || '';

const latencies = [];
let errors = 0;

async function hit(path) {
  const t0 = performance.now();
  try {
    const r = await fetch(baseUrl + path, {cache: 'no-store'});
    if (!r.ok) errors += 1;
    await r.arrayBuffer();
  } catch {
    errors += 1;
  }
  latencies.push(performance.now() - t0);
}

const started = performance.now();
for (let round = 0; round < rounds; round++) {
  const tasks = [];
  for (let i = 0; i < clients; i++) {
    const endpoint = i % 5 === 0
      ? '/api/public/wall/state'
      : i % 2 === 0
        ? '/api/public/gallery/media?limit=24'
        : '/api/public/changes?after=0&limit=50';
    tasks.push(hit(endpoint));
  }
  await Promise.all(tasks);
}
const elapsedMs = Math.round(performance.now() - started);

latencies.sort((a, b) => a - b);
const pct = (p) => Number((latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))] ?? 0).toFixed(2));

const report = {
  gate: 'E11',
  status: errors === 0 ? 'PASS' : 'FAIL',
  clients,
  rounds,
  requests: latencies.length,
  errors,
  elapsed_ms: elapsedMs,
  p50_ms: pct(0.5),
  p95_ms: pct(0.95),
  p99_ms: pct(0.99),
};

console.log(JSON.stringify(report, null, 2));
if (outPath) writeFileSync(outPath, JSON.stringify(report, null, 2));
if (errors > 0) process.exit(1);
