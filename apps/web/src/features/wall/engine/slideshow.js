import {choose, complete, initialState, skip} from './scheduler.js';
import {assetKey} from './cache-policy.js';
import {WallAssetCache} from './asset-cache.js';
import {TIMING, computeSlideFit, eligibleItems, tickPhoto, videoStalled} from './playback-policy.js';

const DEFAULT_KEY = 'aniver-wall-preview-checkpoint-v7';
const clock = () => performance.now();

function readCheckpoint(key, allowAnyId) {
  try {
    const s = JSON.parse(sessionStorage.getItem(key));
    if (
      s &&
      Array.isArray(s.played) &&
      s.played.every((x) => typeof x === 'string') &&
      Number.isInteger(s.normalSince) &&
      s.normalSince >= 0 &&
      s.normalSince <= 30
    ) {
      const init = initialState();
      return {
        ...init,
        ...s,
        played: (allowAnyId ? s.played : s.played.filter((x) => x.startsWith('demo-'))).slice(-5000),
        specialSeen: Array.isArray(s.specialSeen) && s.specialSeen.every((x) => typeof x === 'string') ? s.specialSeen.slice(-500) : init.specialSeen,
        specialRound: Number.isInteger(s.specialRound) && s.specialRound >= 0 ? s.specialRound : init.specialRound,
        specialSeed: Number.isInteger(s.specialSeed) && s.specialSeed >= 0 ? s.specialSeed : init.specialSeed,
      };
    }
  } catch {}
  return initialState();
}

export class Slideshow {
  constructor(host, onStatus, options = {}) {
    this.host = host;
    this.onStatus = onStatus;
    this.checkpointKey = options.checkpointKey || DEFAULT_KEY;
    this.allowAnyId = Boolean(options.allowAnyId);
    this.photoMs = Math.max(3000, Math.min(30000, (Number(options.photoSeconds) || 6) * 1000));
    this.cache = new WallAssetCache({scope: options.cacheScope || 'demo-v7'});
    this.state = readCheckpoint(this.checkpointKey, this.allowAnyId);
    this.items = [];
    this.interval = 10;
    this.slotOptions = {enabled:true,unit:"media"};
    this.failures = new Map();
    this.mode = 'waiting';
    this.paused = false;
    this.active = null;
    this.pending = null;
    this.retiring = null;
    this.forcedMediaId = null;
    this.last = clock();
    this.due = true;
    this.dead = false;
    this.lastReport = 0;
    this.skips = 0;
    this.wasRunning = false;
    this.ro = null;
    if (typeof ResizeObserver !== 'undefined' && this.host) {
      this.ro = new ResizeObserver(() => this.refitAll());
      this.ro.observe(this.host);
    }
    this.timer = setInterval(() => this.tick(), 200);
  }

  applyFit(s) {
    if (!s || s.disposed || !this.host) return;
    const node = s.node;
    if (s.item.wallOnly) {
      node.style.removeProperty('aspect-ratio');
      node.removeAttribute('data-fit');
      return;
    }
    const w = node.tagName === 'VIDEO'
      ? (node.videoWidth || Number(s.item.width) || 0)
      : (node.naturalWidth || Number(s.item.width) || 0);
    const h = node.tagName === 'VIDEO'
      ? (node.videoHeight || Number(s.item.height) || 0)
      : (node.naturalHeight || Number(s.item.height) || 0);
    const hw = this.host.clientWidth || 16;
    const hh = this.host.clientHeight || 9;
    node.dataset.fit = computeSlideFit(w, h, hw, hh);
    if (w > 0 && h > 0) {
      node.style.aspectRatio = `${w} / ${h}`;
      node.dataset.orient = w >= h ? 'landscape' : 'portrait';
    }
  }

  refitAll() {
    for (const s of [this.active, this.pending, this.retiring]) {
      this.applyFit(s);
    }
  }

  setPhotoSeconds(sec) {
    const ms = Math.max(3000, Math.min(30000, (Number(sec) || 6) * 1000));
    this.photoMs = ms;
  }

  seedExisting(items) {
    if (!this.allowAnyId || this.state.played.length > 0 || !Array.isArray(items) || items.length <= 1) return;
    const bySeq = [...items].filter((x) => !x.hidden && !x.wallOnly).sort((a, b) => a.seq - b.seq);
    if (bySeq.length <= 1) return;
    this.state = {...this.state, played: bySeq.slice(0, -1).map((x) => x.id).slice(-5000)};
    this.save();
  }

  update(items, interval, slotOptions = {enabled:true,unit:"media"}) {
    this.slotOptions = slotOptions;
    this.items = items;
    this.interval = interval;
    void this.cache.reconcile(items);
    const valid = (s) => s && items.some((m) => !m.hidden && assetKey(m) === assetKey(s.item));
    if (this.active && (!valid(this.active) || (slotOptions.enabled === false && this.active.item.wallOnly && !this.active.selection.forced))) {
      this.dispose(this.active);
      this.active = null;
      this.due = true;
    }
    if (this.pending && (!valid(this.pending) || (slotOptions.enabled === false && this.pending.item.wallOnly && !this.pending.selection.forced))) {
      this.dispose(this.pending);
      this.pending = null;
    }
    if (this.retiring && !valid(this.retiring)) {
      this.dispose(this.retiring);
      this.retiring = null;
    }
    if (this.active) {
      const latest = items.find((m) => m.id === this.active.item.id && !m.hidden);
      if (latest) {
        this.active.item = latest;
        const isFeat = this.active.selection.kind === 'featured' || Boolean(latest.featured);
        this.active.node.classList.toggle('is-exclusive', Boolean(latest.wallOnly));
        this.active.node.classList.toggle('is-featured', isFeat);
      }
    }
    if (this.forcedMediaId && !items.some((m) => m.id === this.forcedMediaId && !m.hidden)) {
      this.forcedMediaId = null;
    }
    for (const id of this.failures.keys()) {
      if (!items.some((m) => m.id === id && !m.hidden)) this.failures.delete(id);
    }
    this.tick();
    this.report(clock(), true);
  }

  setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    if (mode !== 'live') {
      for (const s of [this.active, this.pending, this.retiring]) this.dispose(s);
      this.active = this.pending = this.retiring = null;
      this.due = true;
    }
    this.last = clock();
    this.tick();
    this.report(clock(), true);
  }

  setPaused(v) {
    this.paused = v;
    this.last = clock();
    for (const s of [this.active, this.pending]) {
      if (s?.node.tagName === 'VIDEO') {
        if (v) s.node.pause();
        else if ((s === this.active && !this.due) || (s === this.pending && s.starting)) {
          s.lastProgress = clock();
          s.startedAt = clock();
          this.play(s);
        }
      }
    }
    this.tick();
  }

  skipNow() {
    if (this.mode !== 'live') return;
    if (this.active && !this.due) {
      this.state = skip(this.state, this.active.selection);
      this.active.node.pause?.();
      this.due = true;
      this.save();
    }
    this.tick();
  }

  /**
   * Operator remote override: immediately display a specific eligible visible media item on the wall.
   * Clears any in-progress fade-out, respects hidden-media guards, works even when paused,
   * and leaves scheduler credits & checkpoints intact.
   */
  showNow(mediaId) {
    if (this.mode !== 'live' || typeof mediaId !== 'string' || !mediaId) return false;
    const item = this.items.find((m) => m.id === mediaId && !m.hidden);
    if (!item) return false;
    if (this.active?.item.id === mediaId && !this.due) return true;
    this.forcedMediaId = mediaId;
    this.failures.delete(mediaId);
    if (this.retiring) {
      this.dispose(this.retiring);
      this.retiring = null;
    }
    if (this.pending && this.pending.item.id !== mediaId) {
      this.dispose(this.pending);
      this.pending = null;
    }
    if (this.active && !this.due) {
      this.active.node.pause?.();
      this.due = true;
    }
    this.tick();
    return true;
  }

  save() {
    try {
      sessionStorage.setItem(
        this.checkpointKey,
        JSON.stringify({
          ...this.state,
          played: (this.allowAnyId ? this.state.played : this.state.played.filter((x) => x.startsWith('demo-'))).slice(-5000),
        })
      );
    } catch {}
  }

  play(s) {
    if (s.disposed) return;
    try {
      const p = s.node.play();
      p?.catch(() => {
        if (!s.disposed && !this.paused && this.mode === 'live') s.error = true;
      });
    } catch {
      s.error = true;
    }
  }

  dispose(s) {
    if (!s || s.disposed) return;
    s.disposed = true;
    s.node.removeAttribute('data-testid');
    s.node.removeAttribute('data-media-id');
    s.node.pause?.();
    s.node.removeAttribute('src');
    if (s.node.tagName === 'VIDEO') s.node.load();
    s.node.remove();
    s.lease?.release();
  }

  fail(s) {
    if (!s || s.disposed) return;
    this.failures.set(s.item.id, clock() + TIMING.cooldownMs);
    this.skips++;
    if (s === this.active) {
      this.state = skip(this.state, s.selection);
      this.save();
      this.active = null;
      this.due = true;
    }
    if (s === this.pending) {
      this.pending = null;
      if (this.due) {
        this.state = skip(this.state, s.selection);
        this.save();
      }
    }
    this.dispose(s);
  }

  prepare(selection) {
    const item = this.items.find((x) => x.id === selection.id && !x.hidden);
    if (!item) return;
    const node = document.createElement(item.type === 'video' ? 'video' : 'img');
    const s = {
      item,
      selection,
      node,
      ready: false,
      firstFrame: false,
      starting: false,
      ended: false,
      error: false,
      disposed: false,
      lease: null,
      created: clock(),
      remaining: this.photoMs,
      lastProgress: clock(),
      lastTime: 0,
    };
    node.className = item.wallOnly ? 'wall-buffer-layer is-exclusive' : 'wall-buffer-layer';
    node.setAttribute('aria-hidden', 'true');
    this.applyFit(s);
    if (item.type === 'video') {
      node.muted = true;
      node.playsInline = true;
      node.preload = 'auto';
      node.addEventListener('loadedmetadata', () => this.applyFit(s));
      node.addEventListener('loadeddata', () => {
        this.applyFit(s);
        s.ready = true;
        if (!s.disposed && (this.due || s.selection?.forced)) this.tick();
      });
      node.addEventListener('canplay', () => {
        s.ready = true;
        if (!s.disposed && (this.due || s.selection?.forced)) this.tick();
      });
      node.addEventListener('playing', () => {
        if (s.disposed) return;
        s.lastProgress = clock();
        if (typeof node.requestVideoFrameCallback === 'function') {
          node.requestVideoFrameCallback(() => {
            if (!s.disposed) {
              s.firstFrame = true;
              if (this.due || s.selection?.forced) this.tick();
            }
          });
        } else if (node.readyState >= 2) {
          s.firstFrame = true;
          if (this.due || s.selection?.forced) this.tick();
        }
      });
      node.addEventListener('ended', () => {
        s.ended = true;
      });
    } else {
      node.alt = '';
      node.decoding = 'async';
      node.addEventListener('load', async () => {
        try {
          if (node.decode) await node.decode();
          if (!s.disposed) {
            this.applyFit(s);
            s.ready = true;
            if (this.due || s.selection?.forced) this.tick();
          }
        } catch {
          if (!s.disposed) s.error = true;
        }
      });
    }
    node.addEventListener('error', () => {
      if (!s.disposed) s.error = true;
    });
    this.host.appendChild(node);
    this.pending = s;
    void this.cache
      .load(item)
      .then((lease) => {
        if (s.disposed || this.dead) {
          lease.release();
          return;
        }
        s.lease = lease;
        node.src = lease.src;
        if (item.type === 'video') node.load();
      })
      .catch(() => {
        if (!s.disposed) s.error = true;
      });
  }

  promote(s, now) {
    if (this.pending !== s || s.disposed) return;
    if (this.retiring) {
      this.dispose(this.retiring);
      this.retiring = null;
    }
    const old = this.active;
    this.pending = null;
    this.active = s;
    this.due = false;
    if (s.selection?.forced && this.forcedMediaId === s.item.id) {
      this.forcedMediaId = null;
    }
    s.lastProgress = now;
    s.lastTime = s.node.currentTime ?? 0;
    this.applyFit(s);
    s.node.setAttribute('data-testid', 'wall-current-media');
    s.node.setAttribute('data-media-id', s.item.id);
    void s.node.offsetWidth;
    s.node.classList.add('is-visible');
    if (s.selection.kind === 'featured' || Boolean(s.item.featured)) {
      s.node.classList.add('is-featured');
      if (s.item.wallOnly) s.node.classList.add('is-exclusive');
    }
    if (old) {
      old.node.removeAttribute('data-testid');
      old.node.pause?.();
      old.node.classList.remove('is-visible');
      old.node.classList.add('is-retiring');
      this.retiring = old;
      this.retireAt = now + TIMING.fadeMs;
    }
    this.last = now;
    this.report(now, true);
  }

  finish(s) {
    if (this.active !== s || this.due) return;
    this.state = complete(this.state, s.selection, this.items, this.interval, this.slotOptions);
    this.save();
    s.node.pause?.();
    this.due = true;
  }

  tick() {
    if (this.dead) return;
    const now = clock();
    const delta = Math.min(500, Math.max(0, now - this.last));
    this.last = now;
    if (this.retiring && now >= this.retireAt) {
      this.dispose(this.retiring);
      this.retiring = null;
    }
    if (this.mode !== 'live') {
      this.report(now);
      return;
    }
    const tabVisible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
    const running = !this.paused && tabVisible;
    const forcedActive = Boolean(this.forcedMediaId && tabVisible);
    if (running && !this.wasRunning) {
      if (this.active) this.active.lastProgress = now;
      if (this.pending) {
        this.pending.created = now;
        if (this.pending.starting) this.pending.startedAt = now;
      }
    }
    this.wasRunning = running;
    if (!running && !forcedActive) {
      if (this.active?.node.tagName === 'VIDEO') this.active.node.pause();
      if (this.pending?.starting) this.pending.node.pause?.();
      this.report(now);
      return;
    }
    if (running && this.active && !this.due) {
      const s = this.active;
      if (s.error) this.fail(s);
      else if (s.item.type === 'image') {
        s.remaining = tickPhoto(s.remaining, delta, true);
        if (s.remaining === 0) this.finish(s);
      } else {
        if (s.node.paused && !s.ended) this.play(s);
        if (s.node.currentTime > s.lastTime + 0.03) {
          s.lastTime = s.node.currentTime;
          s.lastProgress = now;
        }
        if (s.ended) this.finish(s);
        else if (videoStalled(s.lastProgress, now, true)) this.fail(s);
      }
    }
    const eligible = eligibleItems(this.items, this.failures, now);
    const forcedItem = this.forcedMediaId ? this.items.find((x) => x.id === this.forcedMediaId && !x.hidden) : null;
    if (this.forcedMediaId && !forcedItem) {
      this.forcedMediaId = null;
    }
    const predicted = this.active && !this.due ? complete(this.state, this.active.selection, this.items, this.interval, this.slotOptions) : this.state;
    const target = forcedItem
      ? {id: forcedItem.id, kind: forcedItem.featured ? 'featured' : 'normal', seq: forcedItem.seq, forced: true}
      : choose(eligible, predicted, this.interval, this.slotOptions);
    if (this.pending && (!target || this.pending.selection.id !== target.id || this.pending.selection.kind !== target.kind)) {
      this.dispose(this.pending);
      this.pending = null;
    }
    if (this.pending) {
      const s = this.pending;
      if (
        s.error ||
        (!s.ready && now - s.created >= TIMING.startupMs) ||
        (s.starting && !s.firstFrame && now - s.startedAt >= TIMING.startupMs)
      ) {
        if (s.selection?.forced && this.forcedMediaId === s.item.id) {
          this.forcedMediaId = null;
        }
        this.fail(s);
      } else if (this.due && s.ready) {
        if (s.item.type === 'image') this.promote(s, now);
        else {
          if (!s.starting) {
            s.starting = true;
            s.startedAt = now;
            this.play(s);
          } else if (s.node.paused && !s.ended) this.play(s);
          if ((s.firstFrame || s.node.currentTime > 0.03) && s.node.readyState >= 2) this.promote(s, now);
        }
      }
    }
    if (!this.pending && !this.retiring) {
      const pool = eligibleItems(this.items, this.failures, now);
      const nextForced = this.forcedMediaId ? this.items.find((x) => x.id === this.forcedMediaId && !x.hidden) : null;
      const projected = this.active && !this.due ? complete(this.state, this.active.selection, this.items, this.interval, this.slotOptions) : this.state;
      const next = nextForced
        ? {id: nextForced.id, kind: nextForced.featured ? 'featured' : 'normal', seq: nextForced.seq, forced: true}
        : choose(pool, projected, this.interval, this.slotOptions);
      if (next) this.prepare(next);
    }
    this.report(now);
  }

  report(now, force = false) {
    if (!force && now - this.lastReport < 500) return;
    this.lastReport = now;
    this.onStatus({
      current: this.active?.item.id ?? null,
      featured: Boolean(this.active?.selection.kind === 'featured' || this.active?.item.featured),
      next: this.pending?.item.id ?? null,
      ready: !!this.pending?.ready,
      skips: this.skips,
      cache: {...this.cache.metrics},
      waiting: this.due,
    });
  }

  destroy() {
    this.dead = true;
    this.ro?.disconnect();
    clearInterval(this.timer);
    for (const s of [this.active, this.pending, this.retiring]) this.dispose(s);
    this.cache.close();
  }
}

