import {LIMITS, assetKey, cacheAllowed, evictionPlan} from './cache-policy.js';

// Dedicated wall cache. Preview persists synthetic art only. Local files already use
// object URLs; a production caller must supply an authorized, revocable event scope.
// V19.1: Cache hits return instant ObjectURLs (<5ms, offline-ready). Cache misses return
// `{source: 'direct'}` immediately so progressive <img>/<video> rendering never stalls
// behind an 8s abort/double-download loop, while warming Cache API safely in the background.
export class WallAssetCache {
  constructor({scope = 'demo-v7', limits = LIMITS, warmTimeoutMs = 25000} = {}) {
    this.scope = scope;
    this.limits = {...limits};
    this.warmTimeoutMs = Math.max(3000, Number(warmTimeoutMs) || 25000);
    this.name = 'aniver-wall-v7-' + encodeURIComponent(scope);
    this.inflight = new Map();
    this.touched = new Map();
    this.allowed = new Set();
    this.cachedKeys = new Set();
    this.serial = Promise.resolve();
    this.metrics = {hits: 0, misses: 0, errors: 0, evicted: 0, bytes: 0, entries: 0};
    this.closed = false;
    this.epoch = 0;
    this.cache = Promise.resolve().then(async () => {
      if (!globalThis.caches) return null;
      try {
        const estimate = await globalThis.navigator?.storage?.estimate?.();
        if (Number.isFinite(estimate?.quota) && Number.isFinite(estimate?.usage)) {
          this.limits.bytes = Math.min(this.limits.bytes, Math.max(0, Math.floor((estimate.quota - estimate.usage) * 0.25)));
        }
        return await caches.open(this.name);
      } catch {
        return null;
      }
    });
  }

  key(item) {
    return new URL('/__aniver_wall_cache__/' + encodeURIComponent(assetKey(item)), location.origin).href;
  }

  /**
   * Synchronous O(1) check whether an authorized asset is currently warm in Cache API.
   */
  has(item) {
    if (!item || this.closed || !cacheAllowed(item, this.scope, location.origin)) return false;
    const key = this.key(item);
    return this.allowed.has(key) && this.cachedKeys.has(key);
  }

  enqueue(fn) {
    const run = this.serial.then(async () => {
      if (globalThis.navigator?.locks) return navigator.locks.request(this.name, fn);
      return fn();
    });
    this.serial = run.catch(() => {});
    return run;
  }

  async rows(c) {
    const rows = [];
    for (const req of await c.keys()) {
      const r = await c.match(req);
      if (!r) continue;
      const bytes = Number(r.headers.get('x-aniver-bytes'));
      const stored = Number(r.headers.get('x-aniver-stored'));
      if (!Number.isFinite(bytes) || bytes <= 0 || !Number.isFinite(stored) || Date.now() - stored > 24 * 3600000) {
        await c.delete(req);
        continue;
      }
      rows.push({key: req.url, bytes, touched: this.touched.get(req.url) ?? stored});
    }
    return rows;
  }

  async refresh(c) {
    const rows = await this.rows(c);
    this.cachedKeys = new Set(rows.map((r) => r.key));
    this.metrics.entries = rows.length;
    this.metrics.bytes = rows.reduce((n, x) => n + x.bytes, 0);
    return rows;
  }

  reconcile(items) {
    const next = new Set(items.filter((x) => cacheAllowed(x, this.scope, location.origin)).map((x) => this.key(x)));
    this.allowed = next;
    for (const [key, job] of this.inflight) {
      if (!next.has(key)) job.abort.abort();
    }
    for (const key of [...this.cachedKeys]) {
      if (!next.has(key)) this.cachedKeys.delete(key);
    }
    return this.enqueue(async () => {
      const c = await this.cache;
      if (!c) return;
      for (const req of await c.keys()) {
        if (!this.allowed.has(req.url)) {
          await c.delete(req);
          this.touched.delete(req.url);
          this.cachedKeys.delete(req.url);
        }
      }
      await this.refresh(c);
    }).catch(() => {
      this.metrics.errors++;
    });
  }

  /**
   * Non-blocking asset loader:
   * - Cache API hit => instant ObjectURL (`source: 'blob', cacheHit: true`, offline-resilient)
   * - Cache API miss => immediate `{src: item.src, source: 'direct', cacheHit: false}`.
   *   Callers may set `warmOnMiss: false` to defer `warm(item)` until after `<img>` load completes,
   *   preventing competing simultaneous downloads for the same URL on slow links.
   */
  async load(item, {warmOnMiss = true} = {}) {
    if (!cacheAllowed(item, this.scope, location.origin)) {
      return {src: item.src, release: () => {}, source: 'direct', cacheHit: false};
    }
    const key = this.key(item);
    if (!this.allowed.has(key) || this.closed) throw new Error('asset_revoked');

    try {
      const c = await this.cache;
      if (c && this.allowed.has(key) && !this.closed) {
        const existing = await c.match(key);
        if (existing && Number(existing.headers.get('x-aniver-stored')) > Date.now() - 24 * 3600000) {
          const blob = await existing.blob();
          if (blob.size > 0 && blob.size <= this.limits[item.type] && this.allowed.has(key) && !this.closed) {
            this.metrics.hits++;
            this.touched.set(key, Date.now());
            this.cachedKeys.add(key);
            const src = URL.createObjectURL(blob);
            let released = false;
            return {
              src,
              source: 'blob',
              cacheHit: true,
              release: () => {
                if (!released) {
                  released = true;
                  URL.revokeObjectURL(src);
                }
              },
            };
          }
        }
      }
    } catch {
      this.metrics.errors++;
    }

    if (!this.allowed.has(key) || this.closed) throw new Error('asset_revoked');
    this.metrics.misses++;
    if (warmOnMiss) {
      this.warm(item);
    }
    return {src: item.src, release: () => {}, source: 'direct', cacheHit: false};
  }

  /**
   * Warm an authorized asset into Cache API in the background without blocking slide display.
   * Honors same-origin, MIME, byte limits, LRU eviction, and immediate revocation on reconcile/clear.
   */
  warm(item) {
    if (!item || this.closed || !cacheAllowed(item, this.scope, location.origin)) return null;
    const key = this.key(item);
    if (!this.allowed.has(key) || this.cachedKeys.has(key)) return null;
    const existingJob = this.inflight.get(key);
    if (existingJob) return existingJob.promise;

    const abort = new AbortController();
    const job = {
      abort,
      promise: this.fetchAndStore(item, key, abort.signal, this.epoch),
    };
    this.inflight.set(key, job);
    job.promise
      .finally(() => {
        if (this.inflight.get(key) === job) this.inflight.delete(key);
      })
      .catch(() => {});
    return job.promise;
  }

  async fetchAndStore(item, key, signal, epoch) {
    const c = await this.cache;
    if (!c || this.closed || epoch !== this.epoch || !this.allowed.has(key)) return null;

    const existing = await c.match(key);
    if (existing && Number(existing.headers.get('x-aniver-stored')) > Date.now() - 24 * 3600000) {
      this.cachedKeys.add(key);
      return null;
    }

    const timer = setTimeout(() => this.inflight.get(key)?.abort.abort(), this.warmTimeoutMs);
    try {
      // Use browser HTTP revalidation (`default`) so MediaDeliveryController's
      // `Cache-Control: private, no-cache, must-revalidate` + ETag avoids duplicate downloads
      // while still revoking hidden/deleted assets immediately (404).
      const response = await fetch(item.src, {signal, cache: 'default', redirect: 'error', credentials: 'same-origin'});
      if (response.status !== 200 || response.type === 'opaque') return null;
      const mime = (response.headers.get('content-type') ?? '').split(';')[0].trim();
      if (!mime.startsWith(item.type + '/') || (!this.scope.startsWith('demo-') && mime === 'image/svg+xml')) return null;
      if (this.scope !== 'demo-v7' && response.headers.get('cache-control')?.includes('no-store')) return null;
      const max = Math.min(this.limits[item.type], this.limits.bytes);
      if (!response.body || Number(response.headers.get('content-length')) > max) {
        await response.body?.cancel();
        return null;
      }
      const reader = response.body.getReader();
      const parts = [];
      let total = 0;
      try {
        while (true) {
          const {done, value} = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > max) {
            await reader.cancel();
            return null;
          }
          parts.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      if (!total || signal.aborted || !this.allowed.has(key)) return null;
      const blob = new Blob(parts, {type: mime});
      await this.enqueue(async () => {
        if (this.closed || epoch !== this.epoch || signal.aborted || !this.allowed.has(key)) return;
        const rows = await this.rows(c);
        const plan = evictionPlan(rows, {key, bytes: total, touched: Date.now()}, this.limits);
        if (!plan.fits) return;
        for (const k of plan.remove) {
          await c.delete(k);
          this.touched.delete(k);
          this.cachedKeys.delete(k);
          this.metrics.evicted++;
        }
        await c.put(
          key,
          new Response(blob, {
            headers: {
              'content-type': mime,
              'x-aniver-bytes': String(total),
              'x-aniver-stored': String(Date.now()),
            },
          }),
        );
        if (epoch !== this.epoch || !this.allowed.has(key)) {
          await c.delete(key);
          this.cachedKeys.delete(key);
          return;
        }
        this.touched.set(key, Date.now());
        this.cachedKeys.add(key);
        await this.refresh(c);
      }).catch(() => {
        this.metrics.errors++;
      });
      return blob;
    } catch {
      if (!this.closed && this.allowed.has(key) && !signal.aborted) {
        this.metrics.errors++;
      }
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async clear() {
    this.epoch++;
    for (const job of this.inflight.values()) job.abort.abort();
    this.cachedKeys.clear();
    return this.enqueue(async () => {
      const c = await this.cache;
      if (c) {
        for (const r of await c.keys()) await c.delete(r);
      }
      this.touched.clear();
      this.cachedKeys.clear();
      this.metrics.entries = 0;
      this.metrics.bytes = 0;
    }).catch(() => {
      this.metrics.errors++;
    });
  }

  close() {
    this.closed = true;
    for (const j of this.inflight.values()) j.abort.abort();
  }
}
