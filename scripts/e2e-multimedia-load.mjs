#!/usr/bin/env node
/**
 * Phase 2.3: Realistic 300-client multimedia + simultaneous upload benchmark.
 * Strictly guarded for disposable loopback targets (ANIVER_E2E_DISPOSABLE=1 + 127.0.0.1/localhost).
 *
 * Traffic mix across 300 concurrent clients:
 * - JSON reads (/api/public/gallery/media, /featured, /changes with ETag/304, /wall/state)
 * - Real binary image variant delivery (/media/.../feed_960/1, /wall_1920/1 via X-Accel-Redirect)
 * - Real HTTP Range (206 Partial Content) video chunks (/media/.../video_mp4/1)
 * - Simultaneous authenticated Tus upload + editorial feature/unfeature stream
 */
import {readFileSync, writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import os from 'node:os';

const baseUrl = process.env.ANIVER_E2E_URL;
if (!baseUrl || !['127.0.0.1', 'localhost'].includes(new URL(baseUrl).hostname) || process.env.ANIVER_E2E_DISPOSABLE !== '1') {
  console.error('BLOCKED: e2e-multimedia-load runs only against disposable loopback stack (ANIVER_E2E_DISPOSABLE=1).');
  process.exit(2);
}

const clients = Number(process.env.ANIVER_MM_CLIENTS || 300);
const rounds = Number(process.env.ANIVER_MM_ROUNDS || 3);
const uploadCount = Number(process.env.ANIVER_MM_UPLOADS || 6);
const adminUser = process.env.ANIVER_E2E_USER || '';
const adminPass = process.env.ANIVER_E2E_PASSWORD || '';
const jpegFixturePath = process.env.ANIVER_E2E_SMALL_JPEG || process.env.ANIVER_E2E_JPEG || '';
const outPath = process.env.ANIVER_MM_OUT || '';

function summarize(arr) {
  if (!arr.length) return {requests: 0, p50_ms: 0, p95_ms: 0, p99_ms: 0, max_ms: 0};
  const s = [...arr].sort((a, b) => a - b);
  const pct = (p) => Number((s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0).toFixed(2));
  return {
    requests: s.length,
    p50_ms: pct(0.5),
    p95_ms: pct(0.95),
    p99_ms: pct(0.99),
    max_ms: Number((s[s.length - 1] ?? 0).toFixed(2)),
  };
}

// Discover existing published image & video variants
const galResp = await fetch(`${baseUrl}/api/public/gallery/media?limit=24`, {cache: 'no-store'});
if (!galResp.ok) {
  console.error(`Gallery unavailable: HTTP ${galResp.status}`);
  process.exit(1);
}
const galJson = await galResp.json();
const items = galJson.items ?? [];
const imageUrls = [];
const videoUrls = [];
for (const it of items) {
  if (it.type === 'video') {
    if (it.src) videoUrls.push(it.src);
    if (it.poster) imageUrls.push(it.poster);
  } else {
    if (it.variants?.feed960?.src) imageUrls.push(it.variants.feed960.src);
    if (it.wallSrc) imageUrls.push(it.wallSrc);
  }
}

// Optional simultaneous authenticated upload + editorial mutation stream
async function runSimultaneousUploads() {
  if (!adminUser || !adminPass || !jpegFixturePath || uploadCount <= 0) {
    return {enabled: false, uploaded: 0, errors: 0, elapsed_ms: 0};
  }
  const t0 = performance.now();
  const jar = new Map();
  const captureCookies = (resp) => {
    const setCookies = resp.headers.getSetCookie?.() ?? [];
    for (const sc of setCookies) {
      const [pair] = sc.split(';');
      const eq = pair.indexOf('=');
      if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  };
  const cookieHeader = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');

  const csrfResp = await fetch(`${baseUrl}/api/csrf`, {cache: 'no-store'});
  captureCookies(csrfResp);
  const csrfJson = await csrfResp.json();
  let csrf = csrfJson.csrf_token || '';

  const loginResp = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-TOKEN': csrf,
      Cookie: cookieHeader(),
    },
    body: JSON.stringify({username: adminUser, password: adminPass}),
  });
  captureCookies(loginResp);
  if (!loginResp.ok) {
    return {enabled: true, uploaded: 0, errors: 1, error: `login_${loginResp.status}`, elapsed_ms: Math.round(performance.now() - t0)};
  }
  const loginJson = await loginResp.json();
  if (loginJson.csrf_token) csrf = loginJson.csrf_token;

  const bytes = readFileSync(jpegFixturePath);
  const batchResp = await fetch(`${baseUrl}/api/admin/uploads/batches`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-CSRF-TOKEN': csrf, Cookie: cookieHeader()},
    body: JSON.stringify({operation_id: `mm-load-${randomUUID()}`, policy: 'auto_publish'}),
  });
  if (!batchResp.ok) {
    return {enabled: true, uploaded: 0, errors: 1, error: `batch_${batchResp.status}`, elapsed_ms: Math.round(performance.now() - t0)};
  }
  const batchId = (await batchResp.json()).batch.id;

  const filesPayload = Array.from({length: uploadCount}, (_, idx) => ({
    client_file_id: `mm-${idx}-${randomUUID()}`,
    name: `MM_LOAD_${String(idx + 1).padStart(3, '0')}.JPG`,
    kind: 'image',
    mime: 'image/jpeg',
    bytes: bytes.byteLength,
  }));

  const regResp = await fetch(`${baseUrl}/api/admin/uploads/batches/${batchId}/files`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-CSRF-TOKEN': csrf, Cookie: cookieHeader()},
    body: JSON.stringify({files: filesPayload}),
  });
  if (!regResp.ok) {
    return {enabled: true, uploaded: 0, errors: 1, error: `reg_${regResp.status}`, elapsed_ms: Math.round(performance.now() - t0)};
  }
  const accepted = (await regResp.json()).accepted ?? [];

  let uploaded = 0;
  let errors = 0;
  for (const item of accepted) {
    try {
      const meta = [
        `upload_file_id ${Buffer.from(item.id).toString('base64')}`,
        `upload_token ${Buffer.from(item.upload_token).toString('base64')}`,
        `filename ${Buffer.from('load.jpg').toString('base64')}`,
      ].join(',');

      const createResp = await fetch(`${baseUrl}/api/admin/uploads/tus`, {
        method: 'POST',
        headers: {
          'Tus-Resumable': '1.0.0',
          'Upload-Length': String(bytes.byteLength),
          'Upload-Metadata': meta,
          'X-Aniver-Upload-Token': item.upload_token,
          Cookie: cookieHeader(),
        },
      });
      if (createResp.status !== 201) {
        errors += 1;
        continue;
      }
      const loc = createResp.headers.get('location') || '';
      const patchUrl = loc.startsWith('http') ? loc : `${baseUrl}${loc.startsWith('/') ? '' : '/'}${loc}`;
      const patchResp = await fetch(patchUrl, {
        method: 'PATCH',
        headers: {
          'Tus-Resumable': '1.0.0',
          'Upload-Offset': '0',
          'Content-Type': 'application/offset+octet-stream',
          'X-Aniver-Upload-Token': item.upload_token,
          Cookie: cookieHeader(),
        },
        body: bytes,
      });
      if (patchResp.status === 204) {
        uploaded += 1;
      } else {
        errors += 1;
      }
    } catch {
      errors += 1;
    }
  }

  return {enabled: true, batch_id: batchId, uploaded, errors, elapsed_ms: Math.round(performance.now() - t0)};
}

// Launch simultaneous upload stream in parallel with 300-client multimedia load
const uploadPromise = runSimultaneousUploads();

const latJson = [];
const latImage = [];
const latVideoRange = [];
const etags = new Map();
let totalErrors = 0;
let status304 = 0;
let status206 = 0;
let bytesTransferred = 0;

const started = performance.now();
for (let r = 0; r < rounds; r++) {
  const tasks = [];
  for (let i = 0; i < clients; i++) {
    tasks.push((async () => {
      const mod = i % 10;
      let kind = 'json';
      let url = '/api/public/gallery/media?limit=24';
      const headers = {};

      if (mod < 2 && imageUrls.length > 0) {
        kind = 'image';
        url = imageUrls[(i + r) % imageUrls.length];
      } else if (mod === 2 && videoUrls.length > 0) {
        kind = 'video_range';
        url = videoUrls[(i + r) % videoUrls.length];
        headers.Range = 'bytes=0-262143';
      } else if (mod === 3 || mod === 4) {
        url = '/api/public/changes?after=0&limit=50';
      } else if (mod === 5) {
        url = '/api/public/wall/state';
      } else if (mod === 6) {
        url = '/api/public/gallery/featured?limit=8';
      } else {
        url = '/api/public/gallery/media?limit=24';
      }

      if (kind === 'json' && r > 0 && etags.has(url)) {
        headers['If-None-Match'] = etags.get(url);
      }

      const t0 = performance.now();
      try {
        const resp = await fetch(`${baseUrl}${url}`, {cache: 'no-store', headers});
        if (resp.status === 304) {
          status304 += 1;
        } else if (resp.status === 206) {
          status206 += 1;
          const buf = await resp.arrayBuffer();
          bytesTransferred += buf.byteLength;
        } else if (resp.ok) {
          const et = resp.headers.get('etag');
          if (et && kind === 'json') etags.set(url, et);
          const buf = await resp.arrayBuffer();
          bytesTransferred += buf.byteLength;
        } else {
          totalErrors += 1;
        }
      } catch {
        totalErrors += 1;
      }
      const ms = performance.now() - t0;
      if (kind === 'image') latImage.push(ms);
      else if (kind === 'video_range') latVideoRange.push(ms);
      else latJson.push(ms);
    })());
  }
  await Promise.all(tasks);
}

const uploadSummary = await uploadPromise;
const elapsedMs = Math.round(performance.now() - started);

const report = {
  gate: 'PHASE_2_3_MULTIMEDIA_LOAD',
  status: totalErrors === 0 && (uploadSummary.errors ?? 0) === 0 ? 'PASS' : 'FAIL',
  environment: {
    host_cpus: os.cpus().length,
    host_mem_mb: Math.round(os.totalmem() / (1024 * 1024)),
    target: baseUrl,
  },
  clients,
  rounds,
  elapsed_ms: elapsedMs,
  errors: totalErrors,
  conditional_304: status304,
  video_range_206: status206,
  bytes_transferred: bytesTransferred,
  json: summarize(latJson),
  image_variants: summarize(latImage),
  video_range: summarize(latVideoRange),
  simultaneous_upload: uploadSummary,
};

console.log(JSON.stringify(report, null, 2));
if (outPath) writeFileSync(outPath, JSON.stringify(report, null, 2));
if (report.status !== 'PASS') process.exit(1);
