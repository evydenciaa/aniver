#!/usr/bin/env node
/**
 * E11 / ADM15: Concurrency, burst, and sustained soak benchmark against disposable loopback stack.
 * Separates raw 300-client burst from realistic conditional (ETag/304) soak, records host environment
 * and per-endpoint p50/p95/p99, and enforces configurable latency SLO gates.
 */
import {writeFileSync} from 'node:fs';
import os from 'node:os';

const baseUrl = process.env.ANIVER_E2E_URL;
if (!baseUrl || !['127.0.0.1', 'localhost'].includes(new URL(baseUrl).hostname) || process.env.ANIVER_E2E_DISPOSABLE !== '1') {
  console.error('BLOCKED: E11 load test runs only against disposable loopback stack (ANIVER_E2E_DISPOSABLE=1).');
  process.exit(2);
}

const burstClients = Number(process.env.ANIVER_LOAD_CLIENTS || 300);
const burstRounds = Number(process.env.ANIVER_LOAD_ROUNDS || 3);
const soakClients = Number(process.env.ANIVER_SOAK_CLIENTS || 60);
const soakRounds = Number(process.env.ANIVER_SOAK_ROUNDS || 6);
const maxBurstP95 = Number(process.env.ANIVER_E11_MAX_BURST_P95_MS || 4500);
const maxBurstP99 = Number(process.env.ANIVER_E11_MAX_BURST_P99_MS || 6500);
const maxSoakP95 = Number(process.env.ANIVER_E11_MAX_SOAK_P95_MS || 1200);
const maxSoakP99 = Number(process.env.ANIVER_E11_MAX_SOAK_P99_MS || 2000);
const outPath = process.env.ANIVER_E11_OUT || '';

function summarize(latencies) {
  const sorted = [...latencies].sort((a, b) => a - b);
  const pct = (p) => Number((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0).toFixed(2));
  return {
    requests: sorted.length,
    p50_ms: pct(0.5),
    p95_ms: pct(0.95),
    p99_ms: pct(0.99),
    max_ms: Number((sorted[sorted.length - 1] ?? 0).toFixed(2)),
  };
}

function endpointFor(i) {
  if (i % 5 === 0) return {name: 'wall', path: '/api/public/wall/state'};
  if (i % 2 === 0) return {name: 'gallery', path: '/api/public/gallery/media?limit=24'};
  return {name: 'changes', path: '/api/public/changes?after=0&limit=50'};
}

// Warm up Redis versioned JSON cache once (just like real traffic before a spike)
for (const path of ['/api/public/gallery/media?limit=24', '/api/public/wall/state', '/api/public/changes?after=0&limit=50']) {
  const r = await fetch(baseUrl + path, {cache: 'no-store'});
  await r.arrayBuffer();
}

// Phase 1: Instantaneous 300-client burst
const burstLatencies = [];
const burstByEndpoint = {gallery: [], changes: [], wall: []};
let burstErrors = 0;

const burstStart = performance.now();
for (let round = 0; round < burstRounds; round++) {
  const tasks = [];
  for (let i = 0; i < burstClients; i++) {
    const ep = endpointFor(i);
    tasks.push((async () => {
      const t0 = performance.now();
      try {
        const r = await fetch(baseUrl + ep.path, {cache: 'no-store'});
        if (!r.ok) burstErrors += 1;
        await r.arrayBuffer();
      } catch {
        burstErrors += 1;
      }
      const ms = performance.now() - t0;
      burstLatencies.push(ms);
      burstByEndpoint[ep.name].push(ms);
    })());
  }
  await Promise.all(tasks);
}
const burstElapsedMs = Math.round(performance.now() - burstStart);

// Phase 2: Sustained paced soak with conditional ETag / 304 validation
const soakLatencies = [];
const soakByEndpoint = {gallery: [], changes: [], wall: []};
const etags = new Map();
let soakErrors = 0;
let soak304 = 0;

const soakStart = performance.now();
for (let round = 0; round < soakRounds; round++) {
  const tasks = [];
  for (let i = 0; i < soakClients; i++) {
    const ep = endpointFor(i);
    tasks.push((async () => {
      const headers = {};
      const knownEtag = etags.get(ep.path);
      if (knownEtag && round > 0) headers['If-None-Match'] = knownEtag;
      const t0 = performance.now();
      try {
        const r = await fetch(baseUrl + ep.path, {cache: 'no-store', headers});
        if (r.status === 304) {
          soak304 += 1;
        } else if (r.ok) {
          const et = r.headers.get('etag');
          if (et) etags.set(ep.path, et);
        } else {
          soakErrors += 1;
        }
        await r.arrayBuffer();
      } catch {
        soakErrors += 1;
      }
      const ms = performance.now() - t0;
      soakLatencies.push(ms);
      soakByEndpoint[ep.name].push(ms);
    })());
  }
  await Promise.all(tasks);
  await new Promise((r) => setTimeout(r, 150));
}
const soakElapsedMs = Math.round(performance.now() - soakStart);

const burstStats = summarize(burstLatencies);
const soakStats = summarize(soakLatencies);
const totalErrors = burstErrors + soakErrors;

const sloChecks = {
  zero_errors: totalErrors === 0,
  burst_p95_ok: burstStats.p95_ms <= maxBurstP95,
  burst_p99_ok: burstStats.p99_ms <= maxBurstP99,
  soak_p95_ok: soakStats.p95_ms <= maxSoakP95,
  soak_p99_ok: soakStats.p99_ms <= maxSoakP99,
  conditional_304_active: soak304 > 0,
};
const passed = Object.values(sloChecks).every(Boolean);

const report = {
  gate: 'E11',
  status: passed ? 'PASS' : 'FAIL',
  environment: {
    host_cpus: os.cpus().length,
    host_mem_mb: Math.round(os.totalmem() / (1024 * 1024)),
    node_version: process.version,
    target: baseUrl,
  },
  thresholds_ms: {
    burst_p95_ms: maxBurstP95,
    burst_p99_ms: maxBurstP99,
    soak_p95_ms: maxSoakP95,
    soak_p99_ms: maxSoakP99,
  },
  slo_checks: sloChecks,
  clients: burstClients,
  rounds: burstRounds,
  requests: burstStats.requests + soakStats.requests,
  errors: totalErrors,
  p50_ms: burstStats.p50_ms,
  p95_ms: burstStats.p95_ms,
  p99_ms: burstStats.p99_ms,
  burst: {
    clients: burstClients,
    rounds: burstRounds,
    errors: burstErrors,
    elapsed_ms: burstElapsedMs,
    ...burstStats,
    by_endpoint: {
      gallery: summarize(burstByEndpoint.gallery),
      changes: summarize(burstByEndpoint.changes),
      wall: summarize(burstByEndpoint.wall),
    },
  },
  soak: {
    clients: soakClients,
    rounds: soakRounds,
    errors: soakErrors,
    conditional_304: soak304,
    elapsed_ms: soakElapsedMs,
    ...soakStats,
    by_endpoint: {
      gallery: summarize(soakByEndpoint.gallery),
      changes: summarize(soakByEndpoint.changes),
      wall: summarize(soakByEndpoint.wall),
    },
  },
};

console.log(JSON.stringify(report, null, 2));
if (outPath) writeFileSync(outPath, JSON.stringify(report, null, 2));
if (!passed) process.exit(1);
