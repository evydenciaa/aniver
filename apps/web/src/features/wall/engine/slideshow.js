import {choose, chooseNextPresentation, complete, completePresentation, initialState, skip} from './scheduler.js';
import {assetKey} from './cache-policy.js';
import {WallAssetCache} from './asset-cache.js';
import {TIMING, computeSlideFit, eligibleItems, tickPhoto, videoStalled} from './playback-policy.js';
import {computePresentationTypography, getPresentationFontBounds} from '../presentation-parser.js';

const DEFAULT_KEY = 'aniver-wall-preview-checkpoint-v7';
const PRESENTATION_FALLBACK_MS = 350;
const PRESENTATION_MAX_OVERHOLD_MS = 1200;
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
        presentationsSinceMedia: Number.isInteger(s.presentationsSinceMedia) && s.presentationsSinceMedia >= 0 ? s.presentationsSinceMedia : 0,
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
    this.onPresentationEvent = typeof options.onPresentationEvent === 'function' ? options.onPresentationEvent : null;
    this.eventLabel = typeof options.eventLabel === 'string' ? options.eventLabel : '';
    this.photoMs = Math.max(3000, Math.min(30000, (Number(options.photoSeconds) || 6) * 1000));
    this.cache = new WallAssetCache({scope: options.cacheScope || 'demo-v7'});
    this.state = readCheckpoint(this.checkpointKey, this.allowAnyId);
    this.items = [];
    this.presentations = [];
    this.seenPresentationIds = new Set();
    this.completedLocalPresentationIds = new Set();
    this.interval = 10;
    this.slotOptions = {enabled: true, unit: 'media'};
    this.failures = new Map();
    this.mode = 'waiting';
    this.paused = false;
    this.active = null;
    this.pending = null;
    this.standby = null; // Preserves an already-decoded media slide when a presentation jumps ahead
    this.retiring = null;
    this.forcedMediaId = null;
    this.forcedPresentationId = null;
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
    this.timer = setInterval(() => this.tick(), 50);
  }

  setEventLabel(label) {
    this.eventLabel = typeof label === 'string' ? label.trim() : '';
    for (const s of [this.active, this.pending, this.retiring]) {
      if (s?.isPresentation && s.eventLabelEl) {
        s.eventLabelEl.textContent = this.eventLabel;
        if (s.footEl) s.footEl.hidden = !this.eventLabel;
      }
    }
  }

  /**
   * Binary-search mathematical auto-fit for presentation text (short text renders huge & centered,
   * long text shrinks smoothly to fit 100% inside safe stage margins without ever clipping/overflowing).
   */
  fitPresentationText(s) {
    if (!s || s.disposed || !s.isPresentation || !s.textEl || !s.textBox || !this.host) return;
    const isCaption = s.presentation?.kind === 'image_caption';
    const hostW = this.host.clientWidth || s.textBox.clientWidth;
    const hostH = this.host.clientHeight || 0;
    const boxW = s.textBox.clientWidth;
    // Caption bars auto-size up to ~24% of stage height; measure against that ceiling so short captions scale boldly
    const boxH = isCaption && hostH > 0
      ? Math.max(s.textBox.clientHeight, Math.round(hostH * 0.22))
      : s.textBox.clientHeight;
    if (boxW < 40 || boxH < 24) return;

    const {minPx, maxPx} = getPresentationFontBounds(s.sizeTier || 'md', s.presentation?.kind || 'text_notice', hostW);

    let lo = minPx;
    let hi = maxPx;
    let best = minPx;

    // Fast path: check max size first (typical for short messages!)
    s.textEl.style.fontSize = `${hi}px`;
    if (s.textEl.scrollHeight <= boxH - 2 && s.textEl.scrollWidth <= boxW - 2) {
      return;
    }

    for (let i = 0; i < 8 && hi - lo >= 1; i++) {
      const mid = Math.floor((lo + hi) / 2);
      s.textEl.style.fontSize = `${mid}px`;
      if (s.textEl.scrollHeight <= boxH - 2 && s.textEl.scrollWidth <= boxW - 2) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    s.textEl.style.fontSize = `${best}px`;
  }

  applyFit(s) {
    if (!s || s.disposed || !this.host) return;
    if (s.isPresentation) {
      this.fitPresentationText(s);
      return;
    }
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

  allCacheableAssets() {
    const presMedia = this.presentations
      .filter((p) => p?.kind === 'image_caption' && p.media && !p.media.hidden)
      .map((p) => ({...p.media, src: p.media.wallSrc || p.media.src}));
    return [...this.items, ...presMedia];
  }

  isPresentationStillValid(s) {
    if (!s?.isPresentation || !s.presentation?.id) return false;
    const latest = this.presentations.find((p) => p.id === s.presentation.id && (p.state === 'queued' || p.state === 'displaying'));
    if (!latest) return false;
    if (latest.kind === 'image_caption') {
      if (!latest.media || latest.media.hidden) return false;
      const inItems = this.items.find((m) => m.id === latest.media.id);
      if (inItems && inItems.hidden) return false;
    }
    return true;
  }

  isMediaSlideValid(s) {
    if (!s || s.disposed || s.error || s.isPresentation) return false;
    const okItem = this.items.some((m) => !m.hidden && assetKey(m) === assetKey(s.item));
    if (!okItem) return false;
    if (this.slotOptions.enabled === false && s.item.wallOnly && !s.selection?.forced) return false;
    return true;
  }

  parkInStandby(s) {
    if (!s || s.disposed || s.error || s.isPresentation || !s.ready) {
      this.dispose(s);
      return;
    }
    if (this.standby && this.standby !== s) {
      this.dispose(this.standby);
    }
    // Keep DOM clean (<= 2 layers in .wall-buffer) while preserving decoded image/video ready in memory
    s.node.remove();
    this.standby = s;
  }

  effectiveSeenPresentations() {
    const merged = new Set(this.seenPresentationIds);
    for (const id of this.completedLocalPresentationIds) merged.add(id);
    return merged;
  }

  updatePresentations(list, {seenIds} = {}) {
    this.presentations = Array.isArray(list) ? list : [];
    if (seenIds instanceof Set) {
      this.seenPresentationIds = new Set(seenIds);
    }
    // Prune local completion cache for IDs no longer in server queue
    const liveIds = new Set(this.presentations.map((p) => p?.id).filter(Boolean));
    for (const id of [...this.completedLocalPresentationIds]) {
      if (!liveIds.has(id)) this.completedLocalPresentationIds.delete(id);
    }

    void this.cache.reconcile(this.allCacheableAssets());

    if (this.active?.isPresentation && !this.isPresentationStillValid(this.active)) {
      this.dispose(this.active);
      this.active = null;
      this.due = true;
    }
    if (this.pending?.isPresentation && !this.isPresentationStillValid(this.pending)) {
      this.dispose(this.pending);
      this.pending = null;
    }
    if (this.retiring?.isPresentation && !this.isPresentationStillValid(this.retiring)) {
      this.dispose(this.retiring);
      this.retiring = null;
    }
    if (this.forcedPresentationId && !this.presentations.some((p) => p.id === this.forcedPresentationId && (p.state === 'queued' || p.state === 'displaying'))) {
      this.forcedPresentationId = null;
    }

    // Immediate show_now presentation interrupts current slide (even video or paused!)
    const seen = this.effectiveSeenPresentations();
    const immediate = this.presentations.find(
      (p) =>
        p &&
        (p.state === 'queued' || p.state === 'displaying') &&
        (p.displayMode === 'show_now' || Number(p.priority || 0) >= 10) &&
        !seen.has(p.id) &&
        (p.kind !== 'image_caption' || (p.media && !p.media.hidden))
    );
    if (this.mode === 'live' && immediate && this.active?.presentation?.id !== immediate.id) {
      this.forcedPresentationId = immediate.id;
      this.forcedMediaId = null;
      if (this.retiring) {
        this.dispose(this.retiring);
        this.retiring = null;
      }
      if (this.pending && (!this.pending.isPresentation || this.pending.presentation.id !== immediate.id)) {
        this.parkInStandby(this.pending);
        this.pending = null;
      }
      if (this.active && !this.due) {
        this.active.node.pause?.();
        this.due = true;
      }
    }

    this.tick();
    this.report(clock(), true);
  }

  update(items, interval, slotOptions = {enabled: true, unit: 'media'}) {
    this.slotOptions = slotOptions;
    this.items = items;
    this.interval = interval;
    void this.cache.reconcile(this.allCacheableAssets());
    const valid = (s) => {
      if (!s) return false;
      if (s.isPresentation) return this.isPresentationStillValid(s);
      return items.some((m) => !m.hidden && assetKey(m) === assetKey(s.item));
    };
    if (this.active && (!valid(this.active) || (!this.active.isPresentation && slotOptions.enabled === false && this.active.item.wallOnly && !this.active.selection.forced))) {
      this.dispose(this.active);
      this.active = null;
      this.due = true;
    }
    if (this.pending && (!valid(this.pending) || (!this.pending.isPresentation && slotOptions.enabled === false && this.pending.item.wallOnly && !this.pending.selection.forced))) {
      this.dispose(this.pending);
      this.pending = null;
    }
    if (this.standby && !this.isMediaSlideValid(this.standby)) {
      this.dispose(this.standby);
      this.standby = null;
    }
    if (this.retiring && !valid(this.retiring)) {
      this.dispose(this.retiring);
      this.retiring = null;
    }
    if (this.active && !this.active.isPresentation) {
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
      for (const s of [this.active, this.pending, this.standby, this.retiring]) this.dispose(s);
      this.active = this.pending = this.standby = this.retiring = null;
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
      if (this.active.isPresentation) {
        const s = this.active;
        s.finishedAt = clock();
        this.completedLocalPresentationIds.add(s.presentation.id);
        if (!s.endedEmitted) {
          s.endedEmitted = true;
          this.onPresentationEvent?.({
            type: 'skipped',
            presentation: s.presentation,
            playbackId: s.playbackId,
            visibleMs: Math.round(s.visibleMs || 0),
          });
        }
        this.due = true;
      } else {
        this.state = skip(this.state, this.active.selection);
        this.active.node.pause?.();
        this.due = true;
        this.save();
      }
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
    if (this.active && !this.active.isPresentation && this.active.item.id === mediaId && !this.due) return true;
    this.forcedPresentationId = null;
    this.forcedMediaId = mediaId;
    this.failures.delete(mediaId);
    if (this.retiring) {
      this.dispose(this.retiring);
      this.retiring = null;
    }
    if (this.pending && (this.pending.isPresentation || this.pending.item.id !== mediaId)) {
      this.parkInStandby(this.pending);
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
        }),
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
    s.node.removeAttribute('data-presentation-id');
    if (s.imgNode) {
      s.imgNode.removeAttribute('src');
    }
    s.node.pause?.();
    s.node.removeAttribute('src');
    if (s.node.tagName === 'VIDEO') s.node.load();
    s.node.remove();
    s.lease?.release();
  }

  fail(s) {
    if (!s || s.disposed) return;
    if (s.isPresentation) {
      this.completedLocalPresentationIds.add(s.presentation.id);
      if (this.forcedPresentationId === s.presentation.id) {
        this.forcedPresentationId = null;
      }
      if (!s.endedEmitted) {
        s.endedEmitted = true;
        this.onPresentationEvent?.({
          type: 'failed',
          presentation: s.presentation,
          playbackId: s.playbackId || this.makePlaybackId(),
          visibleMs: Math.round(s.visibleMs || 0),
        });
      }
      this.skips++;
      if (s === this.active) {
        this.active = null;
        this.due = true;
      }
      if (s === this.pending) {
        this.pending = null;
      }
      this.dispose(s);
      return;
    }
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
    if (s === this.standby) {
      this.standby = null;
    }
    this.dispose(s);
  }

  makePlaybackId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return 'pb-' + crypto.randomUUID();
    }
    return 'pb-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  makeCornerFrame() {
    const frame = document.createElement('div');
    frame.className = 'wall-pres-frame';
    frame.setAttribute('aria-hidden', 'true');
    for (const pos of ['tl', 'tr', 'bl', 'br']) {
      const c = document.createElement('span');
      c.className = `wall-pres-corner ${pos}`;
      frame.appendChild(c);
    }
    return frame;
  }

  preparePresentation(selection) {
    const p = selection.presentation;
    if (!p) return;
    const style = ['royal_gold', 'navy_velvet', 'wine_gala'].includes(p.visualStyle) ? p.visualStyle : 'royal_gold';
    const {sizeTier} = computePresentationTypography(p.text, p.kind);
    const durationSec = Math.max(1, Math.min(120, Number(p.durationSeconds) || 30));
    const totalMs = durationSec * 1000;

    const section = document.createElement('section');
    section.className = `wall-buffer-layer wall-pres-layer ${p.kind === 'image_caption' ? 'wall-pres-image-caption' : 'wall-pres-text'} is-style-${style}`;
    section.dataset.size = sizeTier;
    section.dataset.presentationKind = p.kind;
    section.dataset.presentationStyle = style;
    section.setAttribute('aria-live', 'polite');

    section.appendChild(this.makeCornerFrame());

    const timerEl = document.createElement('span');
    timerEl.className = 'wall-pres-timer-pill' + (p.kind === 'image_caption' ? ' is-floating' : '');
    timerEl.setAttribute('data-testid', 'wall-presentation-timer');
    timerEl.setAttribute('aria-hidden', 'true');
    timerEl.textContent = `${durationSec}s`;

    const progressTrack = document.createElement('div');
    progressTrack.className = 'wall-pres-progress';
    progressTrack.setAttribute('aria-hidden', 'true');
    const progressFill = document.createElement('div');
    progressFill.className = 'wall-pres-progress-fill';
    progressFill.style.transform = 'scaleX(0)';
    progressTrack.appendChild(progressFill);

    let imgNode = null;
    let textEl = null;
    let textBox = null;
    let eventLabelEl = null;
    let footEl = null;

    if (p.kind === 'image_caption') {
      section.appendChild(timerEl);

      const photoStage = document.createElement('div');
      photoStage.className = 'wall-pres-photo-stage';
      imgNode = document.createElement('img');
      imgNode.className = 'wall-pres-photo';
      imgNode.alt = '';
      imgNode.decoding = 'async';
      photoStage.appendChild(imgNode);

      const captionBar = document.createElement('div');
      captionBar.className = 'wall-pres-caption-bar';
      textBox = document.createElement('div');
      textBox.className = 'wall-pres-caption-stage';
      textEl = document.createElement('p');
      textEl.className = 'wall-pres-caption-text';
      textEl.setAttribute('data-testid', 'wall-presentation-text');
      // STRICT XSS SAFETY: exclusively textContent, never innerHTML
      textEl.textContent = String(p.text ?? '');
      textBox.appendChild(textEl);
      captionBar.appendChild(textBox);
      captionBar.appendChild(progressTrack);

      section.appendChild(photoStage);
      section.appendChild(captionBar);
    } else {
      const card = document.createElement('div');
      card.className = 'wall-pres-card';

      const topBar = document.createElement('header');
      topBar.className = 'wall-pres-top';
      const ornTop = document.createElement('div');
      ornTop.className = 'wall-pres-orn-top';
      ornTop.setAttribute('aria-hidden', 'true');
      const diamond = document.createElement('span');
      diamond.className = 'wall-pres-diamond';
      ornTop.appendChild(diamond);
      topBar.appendChild(ornTop);
      topBar.appendChild(timerEl);

      textBox = document.createElement('div');
      textBox.className = 'wall-pres-body-stage';
      textEl = document.createElement('p');
      textEl.className = 'wall-pres-body';
      textEl.setAttribute('data-testid', 'wall-presentation-text');
      // STRICT XSS SAFETY: exclusively textContent, never innerHTML
      textEl.textContent = String(p.text ?? '');
      textBox.appendChild(textEl);

      footEl = document.createElement('footer');
      footEl.className = 'wall-pres-foot';
      footEl.setAttribute('aria-hidden', 'true');
      footEl.hidden = !this.eventLabel;
      eventLabelEl = document.createElement('span');
      eventLabelEl.className = 'wall-pres-event-label';
      eventLabelEl.textContent = this.eventLabel;
      footEl.appendChild(eventLabelEl);

      card.appendChild(topBar);
      card.appendChild(textBox);
      card.appendChild(footEl);
      section.appendChild(card);
      section.appendChild(progressTrack);
    }

    const mediaAsset = p.kind === 'image_caption' && p.media
      ? {...p.media, src: p.media.wallSrc || p.media.src}
      : null;

    const s = {
      isPresentation: true,
      presentation: p,
      sizeTier,
      item: mediaAsset,
      selection,
      node: section,
      imgNode,
      textEl,
      textBox,
      timerEl,
      eventLabelEl,
      footEl,
      lastTimerSec: durationSec,
      progressFill,
      playbackId: this.makePlaybackId(),
      startedEmitted: false,
      endedEmitted: false,
      finishedAt: null,
      ready: p.kind === 'text_notice',
      firstFrame: p.kind === 'text_notice',
      starting: false,
      ended: false,
      error: false,
      disposed: false,
      lease: null,
      created: clock(),
      totalMs,
      remaining: totalMs,
      visibleMs: 0,
      lastProgress: clock(),
      lastTime: 0,
    };

    if (p.kind === 'image_caption' && imgNode && mediaAsset) {
      imgNode.addEventListener('load', async () => {
        try {
          if (imgNode.decode) await imgNode.decode();
          if (!s.disposed) {
            s.ready = true;
            this.fitPresentationText(s);
            if (this.due || s.selection?.forced) this.tick();
          }
        } catch {
          if (!s.disposed) s.error = true;
        }
      });
      imgNode.addEventListener('error', () => {
        if (!s.disposed) s.error = true;
      });
      this.host.appendChild(section);
      this.fitPresentationText(s);
      this.pending = s;
      void this.cache
        .load(mediaAsset)
        .then((lease) => {
          if (s.disposed || this.dead) {
            lease.release();
            return;
          }
          s.lease = lease;
          imgNode.src = lease.src;
        })
        .catch(() => {
          if (!s.disposed) s.error = true;
        });
      return;
    }

    this.host.appendChild(section);
    this.fitPresentationText(s);
    this.pending = s;
  }

  prepare(selection) {
    if (selection?.kind === 'presentation') {
      this.preparePresentation(selection);
      return;
    }
    // Reuse a previously decoded standby slide in 0ms when it matches the requested target!
    if (
      this.standby &&
      this.isMediaSlideValid(this.standby) &&
      this.standby.selection.id === selection.id &&
      this.standby.selection.kind === selection.kind
    ) {
      const reused = this.standby;
      this.standby = null;
      reused.selection = selection;
      reused.remaining = this.photoMs;
      reused.created = clock();
      reused.lastProgress = clock();
      this.host.appendChild(reused.node);
      this.applyFit(reused);
      this.pending = reused;
      return;
    }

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
    if (s.isPresentation) {
      if (this.forcedPresentationId === s.presentation.id) {
        this.forcedPresentationId = null;
      }
      s.lastProgress = now;
      s.node.setAttribute('data-testid', 'wall-current-presentation');
      s.node.setAttribute('data-presentation-id', s.presentation.id);
      if (s.item?.id) {
        s.node.setAttribute('data-media-id', s.item.id);
      }
      void s.node.offsetWidth;
      this.fitPresentationText(s);
      s.node.classList.add('is-visible');
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          if (!s.disposed) this.fitPresentationText(s);
        });
      }
      if (!s.startedEmitted) {
        s.startedEmitted = true;
        this.onPresentationEvent?.({
          type: 'started',
          presentation: s.presentation,
          playbackId: s.playbackId,
          visibleMs: 0,
        });
      }
    } else {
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
    if (s.isPresentation) {
      s.remaining = 0;
      s.finishedAt = clock();
      if (s.progressFill) s.progressFill.style.transform = 'scaleX(1)';
      if (s.timerEl && s.lastTimerSec !== 0) {
        s.lastTimerSec = 0;
        s.timerEl.textContent = '0s';
      }
      this.state = completePresentation(this.state, s.presentation, this.items, this.interval, this.slotOptions);
      this.save();
      this.completedLocalPresentationIds.add(s.presentation.id);
      this.due = true;
      if (!s.endedEmitted) {
        s.endedEmitted = true;
        this.onPresentationEvent?.({
          type: 'completed',
          presentation: s.presentation,
          playbackId: s.playbackId,
          visibleMs: Math.round(s.visibleMs || s.totalMs || 0),
        });
      }
      return;
    }
    this.state = complete(this.state, s.selection, this.items, this.interval, this.slotOptions);
    this.save();
    s.node.pause?.();
    this.due = true;
  }

  selectNextTarget(eligible, state) {
    // 1. Explicit media show_now
    if (this.forcedMediaId) {
      const forcedItem = this.items.find((x) => x.id === this.forcedMediaId && !x.hidden);
      if (forcedItem) {
        return {id: forcedItem.id, kind: forcedItem.featured ? 'featured' : 'normal', seq: forcedItem.seq, forced: true};
      }
      this.forcedMediaId = null;
    }
    // 2. Explicit show_now presentation or queued presentation (with anti-starvation cap)
    const seen = this.effectiveSeenPresentations();
    if (this.active?.isPresentation && !this.due) {
      seen.add(this.active.presentation.id);
    }
    const nextPres = chooseNextPresentation(this.presentations, state, eligible.length, seen);
    if (nextPres) return nextPres;
    // 3 & 4. Periodic exclusive slot or normal rotation
    return choose(eligible, state, this.interval, this.slotOptions);
  }

  warmLookahead(eligible, stateAfterNext) {
    if (!eligible.length) return;
    const afterNext = choose(eligible, stateAfterNext, this.interval, this.slotOptions);
    if (!afterNext) return;
    const lookItem = eligible.find((m) => m.id === afterNext.id && !m.hidden);
    if (lookItem && lookItem.type === 'image') {
      this.cache.warm(lookItem);
    }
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
    const forcedActive = Boolean((this.forcedMediaId || this.forcedPresentationId) && tabVisible);
    if (running && !this.wasRunning) {
      if (this.active) this.active.lastProgress = now;
      if (this.pending) {
        this.pending.created = now;
        if (this.pending.starting) this.pending.startedAt = now;
      }
    }
    this.wasRunning = running;
    if (!running && !forcedActive) {
      if (this.active && !this.active.isPresentation && this.active.node.tagName === 'VIDEO') this.active.node.pause();
      if (this.pending && !this.pending.isPresentation && this.pending.starting) this.pending.node.pause?.();
      this.report(now);
      return;
    }
    if (running && this.active && !this.due) {
      const s = this.active;
      if (s.error) this.fail(s);
      else if (s.isPresentation) {
        s.remaining = tickPhoto(s.remaining, delta, true);
        s.visibleMs += delta;
        if (s.progressFill && s.totalMs > 0) {
          const ratio = Math.max(0, Math.min(1, 1 - s.remaining / s.totalMs));
          s.progressFill.style.transform = `scaleX(${ratio.toFixed(4)})`;
        }
        if (s.timerEl) {
          const sec = Math.max(0, Math.ceil(s.remaining / 1000));
          if (sec !== s.lastTimerSec) {
            s.lastTimerSec = sec;
            s.timerEl.textContent = `${sec}s`;
          }
        }
        if (s.remaining === 0) this.finish(s);
      } else if (s.item.type === 'image') {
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
    const predicted = this.active && !this.due
      ? (this.active.isPresentation
        ? completePresentation(this.state, this.active.presentation, this.items, this.interval, this.slotOptions)
        : complete(this.state, this.active.selection, this.items, this.interval, this.slotOptions))
      : this.state;
    const target = this.selectNextTarget(eligible, predicted);

    if (this.pending && (!target || this.pending.selection.id !== target.id || this.pending.selection.kind !== target.kind)) {
      if (target?.kind === 'presentation' && !this.pending.isPresentation && this.pending.ready) {
        this.parkInStandby(this.pending);
      } else {
        this.dispose(this.pending);
      }
      this.pending = null;
    }

    // Strict presentation duration guard: if a presentation just finished and the scheduled next asset
    // is still downloading on a slow link, prefer an already-ready standby/cached asset or cleanly
    // retire the expired notice after PRESENTATION_MAX_OVERHOLD_MS so it NEVER freezes past its time!
    if (this.due && this.active?.isPresentation && this.active.finishedAt && (!this.pending || !this.pending.ready)) {
      const overhold = now - this.active.finishedAt;
      if (this.standby && this.isMediaSlideValid(this.standby) && this.standby.ready) {
        if (this.pending) {
          this.dispose(this.pending);
          this.pending = null;
        }
        const reused = this.standby;
        this.standby = null;
        reused.remaining = this.photoMs;
        this.host.appendChild(reused.node);
        this.applyFit(reused);
        this.pending = reused;
      } else if (overhold >= PRESENTATION_FALLBACK_MS && !this.pending?.isPresentation) {
        const warmItem = eligible.find((m) => m.type === 'image' && !m.wallOnly && this.cache.has(m) && m.id !== this.pending?.item?.id);
        if (warmItem) {
          if (this.pending) {
            this.dispose(this.pending);
            this.pending = null;
          }
          this.prepare({id: warmItem.id, kind: 'normal', seq: warmItem.seq});
        }
      }
      if ((!this.pending || !this.pending.ready) && overhold >= PRESENTATION_MAX_OVERHOLD_MS) {
        const expired = this.active;
        this.active = null;
        expired.node.removeAttribute('data-testid');
        expired.node.classList.remove('is-visible');
        expired.node.classList.add('is-retiring');
        if (this.retiring) this.dispose(this.retiring);
        this.retiring = expired;
        this.retireAt = now + TIMING.fadeMs;
        this.report(now, true);
      }
    }

    if (this.pending) {
      const s = this.pending;
      if (
        s.error ||
        (!s.ready && now - s.created >= TIMING.startupMs) ||
        (!s.isPresentation && s.starting && !s.firstFrame && now - s.startedAt >= TIMING.startupMs)
      ) {
        if (!s.isPresentation && s.selection?.forced && this.forcedMediaId === s.item.id) {
          this.forcedMediaId = null;
        }
        this.fail(s);
      } else if (this.due && s.ready) {
        if (s.isPresentation || s.item.type === 'image') this.promote(s, now);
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
      const projected = this.active && !this.due
        ? (this.active.isPresentation
          ? completePresentation(this.state, this.active.presentation, this.items, this.interval, this.slotOptions)
          : complete(this.state, this.active.selection, this.items, this.interval, this.slotOptions))
        : this.state;
      const next = this.selectNextTarget(pool, projected);
      if (next) {
        this.prepare(next);
        // text_notice (or standby-reused image) is synchronously ready; promote immediately if stage is already due!
        if (this.due && this.pending?.ready && (this.pending.isPresentation || this.pending.item?.type === 'image')) {
          this.promote(this.pending, now);
        }
        // Background warm of the asset after `next` so subsequent transitions are instant
        if (next.kind !== 'presentation') {
          const afterNextState = complete(projected, next, this.items, this.interval, this.slotOptions);
          this.warmLookahead(pool, afterNextState);
        } else {
          const afterPresState = completePresentation(projected, next.presentation, this.items, this.interval, this.slotOptions);
          this.warmLookahead(pool, afterPresState);
        }
      }
    }
    this.report(now);
  }

  report(now, force = false) {
    if (!force && now - this.lastReport < 500) return;
    this.lastReport = now;
    const activePres = this.active?.isPresentation ? this.active.presentation : null;
    this.onStatus({
      current: this.active && !this.active.isPresentation ? this.active.item.id : (activePres?.media?.id ?? null),
      presentation: activePres,
      featured: Boolean(!activePres && (this.active?.selection.kind === 'featured' || this.active?.item?.featured)),
      next: this.pending ? (this.pending.isPresentation ? this.pending.presentation.id : this.pending.item.id) : null,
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
    for (const s of [this.active, this.pending, this.standby, this.retiring]) this.dispose(s);
    this.active = this.pending = this.standby = this.retiring = null;
    this.cache.close();
  }
}
