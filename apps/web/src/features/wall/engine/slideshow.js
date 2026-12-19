import {choose, chooseNextPresentation, complete, completePresentation, initialState, skip} from './scheduler.js';
import {assetKey} from './cache-policy.js';
import {WallAssetCache} from './asset-cache.js';
import {TIMING, computeSlideFit, eligibleItems, tickPhoto, videoStalled} from './playback-policy.js';
import {computePresentationTypography, getPresentationFontBounds} from '../presentation-parser.js';

const DEFAULT_KEY = 'aniver-wall-preview-checkpoint-v7';
const PRESENTATION_FALLBACK_MS = 100;
const PRESENTATION_MAX_OVERHOLD_MS = 180;
const VIDEO_FIRST_FRAME_TIMEOUT_MS = 3500;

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

function normalizeHonorees(eventInfo) {
  const list = Array.isArray(eventInfo?.honorees) ? eventInfo.honorees : [];
  return list
    .filter((h) => h && typeof h.name === 'string' && h.name.trim())
    .slice(0, 2)
    .map((h, i) => ({
      name: h.name.trim(),
      age: h.age !== null && h.age !== undefined && Number.isFinite(Number(h.age)) ? Number(h.age) : null,
      accent: h.accent === 'wine' ? 'wine' : (h.accent === 'navy' ? 'navy' : (i === 0 ? 'navy' : 'wine')),
    }));
}

export class Slideshow {
  constructor(host, onStatus, options = {}) {
    this.host = host;
    this.onStatus = onStatus;
    this.nowFn = typeof options.clock === 'function' ? options.clock : () => performance.now();
    this.useSyncClockStart = typeof options.clock === 'function';
    this.checkpointKey = options.checkpointKey || DEFAULT_KEY;
    this.allowAnyId = Boolean(options.allowAnyId);
    this.onPresentationEvent = typeof options.onPresentationEvent === 'function' ? options.onPresentationEvent : null;
    this.authorizePresentation = options.authorizePresentation;
    this.eventBrand = {honorees: [], title: ''};
    this.eventLabel = typeof options.eventLabel === 'string' ? options.eventLabel : '';
    this.showPresentationTimer = Boolean(options.showPresentationTimer);
    this.showPresentationProgress = Boolean(options.showPresentationProgress);
    this.photoMs = Math.max(3000, Math.min(30000, (Number(options.photoSeconds) || 6) * 1000));
    this.cache = options.cache || new WallAssetCache({scope: options.cacheScope || 'demo-v7'});
    this.state = readCheckpoint(this.checkpointKey, this.allowAnyId);
    this.items = [];
    this.presentations = [];
    this.displayingPresentations = [];
    this.seenPresentationIds = new Set();
    this.completedLocalPresentationIds = new Set();
    this.interval = 10;
    this.slotOptions = {enabled: true, unit: 'media'};
    this.failures = new Map();
    this.nextFailureExpiry = Infinity;
    this.mode = 'waiting';
    this.paused = false;
    this.active = null;
    this.pending = null;
    this.standby = null; // Preserves an already-decoded media slide when a presentation jumps ahead
    this.pausedResumeSlide = null; // Preserves the paused media slide while a show_now presentation plays
    this.retiring = null;
    this.forcedMediaId = null;
    this.forcedPresentationId = null;
    this.last = this.nowFn();
    this.due = true;
    this.dead = false;
    this.lastReport = 0;
    this.lastStatusSig = '';
    this.skips = 0;
    this.wasRunning = false;
    this.presentationDeadlineTimer = null;

    // O(1) steady-state schedule cache (invalidated only on state/media/failure mutations)
    this.scheduleDirty = true;
    this.cachedEligible = [];
    this.cachedProjected = null;
    this.cachedTarget = null;
    this.scheduleComputeCount = 0;

    this.resizeRaf = null;
    this.ro = null;
    if (typeof ResizeObserver !== 'undefined' && this.host) {
      this.ro = new ResizeObserver(() => {
        if (this.resizeRaf !== null) return;
        const scheduleRefit = typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame
          : (fn) => setTimeout(fn, 16);
        this.resizeRaf = scheduleRefit(() => {
          this.resizeRaf = null;
          if (!this.dead) this.refitAll();
        });
      });
      this.ro.observe(this.host);
    }
    this.timer = options.disableInterval === true ? null : setInterval(() => this.tick(), 50);
  }

  clock() {
    return this.nowFn();
  }

  markScheduleDirty() {
    this.scheduleDirty = true;
    this.cachedTarget = null;
  }

  recomputeNextFailureExpiry() {
    let minExp = Infinity;
    for (const exp of this.failures.values()) {
      if (exp < minExp) minExp = exp;
    }
    this.nextFailureExpiry = minExp;
  }

  clearPresentationDeadlineTimer() {
    if (this.presentationDeadlineTimer !== null) {
      clearTimeout(this.presentationDeadlineTimer);
      this.presentationDeadlineTimer = null;
    }
  }

  armPresentationDeadline(s) {
    this.clearPresentationDeadlineTimer();
    if (this.dead || this.useSyncClockStart || !s || s.disposed || this.active !== s || s.deadlineAt === null) return;
    const waitMs = Math.max(0, Math.ceil(s.deadlineAt - this.clock()));
    this.presentationDeadlineTimer = setTimeout(() => {
      this.presentationDeadlineTimer = null;
      if (!this.dead) this.tick();
    }, waitMs);
  }

  /**
   * Populate honoree signature (elegant serif names + refined age pills) from manifest.event.honorees.
   * Zero hardcoded names; exclusively textContent / DOM nodes (100% XSS-safe).
   */
  renderHonoreesBrand(container) {
    if (!container) return;
    container.textContent = '';
    const honorees = this.eventBrand.honorees ?? [];
    if (honorees.length > 0) {
      honorees.forEach((h, idx) => {
        if (idx > 0) {
          const amp = document.createElement('span');
          amp.className = 'wall-pres-brand-amp';
          amp.setAttribute('aria-hidden', 'true');
          amp.textContent = '&';
          container.appendChild(amp);
        }
        const chip = document.createElement('span');
        chip.className = `wall-pres-honoree accent-${h.accent}`;
        const nameEl = document.createElement('strong');
        nameEl.className = 'wall-pres-honoree-name';
        nameEl.textContent = h.name;
        chip.appendChild(nameEl);
        if (h.age !== null && h.age !== undefined) {
          const ageEl = document.createElement('span');
          ageEl.className = 'wall-pres-honoree-age';
          ageEl.textContent = `${h.age} anos`;
          chip.appendChild(ageEl);
        }
        container.appendChild(chip);
      });
      container.hidden = false;
      return;
    }
    const fallback = this.eventBrand.title || this.eventLabel;
    if (fallback) {
      const span = document.createElement('span');
      span.className = 'wall-pres-event-label';
      span.textContent = fallback;
      container.appendChild(span);
      container.hidden = false;
    } else {
      container.hidden = true;
    }
  }

  setEventBrand(eventInfo) {
    const honorees = normalizeHonorees(eventInfo);
    const title = typeof eventInfo?.title === 'string' ? eventInfo.title.trim() : '';
    const sig = JSON.stringify({honorees, title});
    if (sig === this._eventBrandSig) return;
    this._eventBrandSig = sig;
    this.eventBrand = {honorees, title};
    if (honorees.length >= 2) {
      this.eventLabel = `${honorees[0].name} & ${honorees[1].name}`;
    } else if (honorees.length === 1) {
      this.eventLabel = honorees[0].name;
    } else {
      this.eventLabel = title;
    }
    for (const s of [this.active, this.pending, this.retiring]) {
      if (s?.isPresentation && s.brandEl) {
        this.renderHonoreesBrand(s.brandEl);
        if (s.footEl) s.footEl.hidden = s.brandEl.hidden;
        s.lastFitKey = null;
        this.fitPresentationText(s);
      }
    }
  }

  setEventLabel(label) {
    this.eventLabel = typeof label === 'string' ? label.trim() : '';
    if (this.eventBrand.honorees.length === 0) {
      this.eventBrand = {...this.eventBrand, title: this.eventLabel};
      for (const s of [this.active, this.pending, this.retiring]) {
        if (s?.isPresentation && s.brandEl) {
          this.renderHonoreesBrand(s.brandEl);
          if (s.footEl) s.footEl.hidden = s.brandEl.hidden;
        }
      }
    }
  }

  setPresentationDisplayOptions({showTimer, showProgress} = {}) {
    let changed = false;
    if (typeof showTimer === 'boolean' && showTimer !== this.showPresentationTimer) {
      this.showPresentationTimer = showTimer;
      changed = true;
    }
    if (typeof showProgress === 'boolean' && showProgress !== this.showPresentationProgress) {
      this.showPresentationProgress = showProgress;
      changed = true;
    }
    if (!changed) return;
    for (const s of [this.active, this.pending, this.retiring]) {
      if (!s?.isPresentation) continue;
      if (s.timerEl) s.timerEl.hidden = !this.showPresentationTimer;
      if (s.progressTrack) s.progressTrack.hidden = !this.showPresentationProgress;
      if (s === this.active && this.showPresentationProgress && s.progressFill && s.visibleStartAt !== null) {
        this.syncPresentationProgressAnimation(s, this.clock());
      }
    }
  }

  syncPresentationProgressAnimation(s, now) {
    if (!s?.progressFill || !s.progressTrack) return;
    if (!this.showPresentationProgress) {
      s.progressTrack.hidden = true;
      s.progressFill.style.animation = 'none';
      return;
    }
    s.progressTrack.hidden = false;
    const elapsed = s.visibleStartAt !== null ? this.computePresentationVisibleMs(s, now) : 0;
    const clampedElapsed = Math.max(0, Math.min(s.totalMs, elapsed));
    s.progressFill.style.animation = 'none';
    void s.progressFill.offsetWidth;
    s.progressFill.style.animation = `wallPresProgress ${s.totalMs}ms linear -${Math.round(clampedElapsed)}ms 1 forwards`;
    s.progressFill.style.animationPlayState = s.pausedAt !== null ? 'paused' : 'running';
  }

  /**
   * Binary-search auto-fit for presentation text with layout-key memoization so steady playback
   * performs ZERO layout reads/writes and 720p/1080p/4K never clip or overflow margins.
   */
  fitPresentationText(s) {
    if (!s || s.disposed || !s.isPresentation || !s.textEl || !s.textBox || !this.host) return;
    const isCaption = s.presentation?.kind === 'image_caption';
    const hostW = this.host.clientWidth || s.textBox.clientWidth;
    const hostH = this.host.clientHeight || 0;
    const boxW = s.textBox.clientWidth;
    const boxH = isCaption && hostH > 0
      ? Math.max(s.textBox.clientHeight, Math.round(hostH * 0.22))
      : s.textBox.clientHeight;
    if (boxW < 40 || boxH < 24) return;

    const fitKey = `${s.presentation?.id || ''}:${hostW}x${hostH}:${boxW}x${boxH}:${s.sizeTier}`;
    if (s.lastFitKey === fitKey) return;

    const {minPx, maxPx} = getPresentationFontBounds(s.sizeTier || 'md', s.presentation?.kind || 'text_notice', hostW);

    let lo = minPx;
    let hi = maxPx;
    let best = minPx;

    s.textEl.style.fontSize = `${hi}px`;
    if (s.textEl.scrollHeight <= boxH - 2 && s.textEl.scrollWidth <= boxW - 2) {
      s.lastFitKey = fitKey;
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
    s.lastFitKey = fitKey;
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
      if (s?.isPresentation) s.lastFitKey = null;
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
    this.markScheduleDirty();
  }

  allCacheableAssets() {
    const presMedia = this.presentations
      .filter((p) => p?.kind === 'image_caption' && p.media && !p.media.hidden)
      .map((p) => ({...p.media, src: p.media.wallSrc || p.media.src}));
    return [...this.items, ...presMedia];
  }

  isPresentationStillValid(s) {
    if (!s?.isPresentation || !s.presentation?.id) return false;
    const pid = s.presentation.id;
    const queuedMatch = this.presentations.find((p) => p.id === pid && p.state === 'queued');
    if (queuedMatch) {
      if (queuedMatch.kind === 'image_caption') {
        if (!queuedMatch.media || queuedMatch.media.hidden) return false;
        const inItems = this.items.find((m) => m.id === queuedMatch.media.id);
        if (inItems && inItems.hidden) return false;
      }
      return true;
    }

    // Active presentation on its owning official TV remains valid while server reports it in `displaying`
    // (or while `/started` confirmation is still in flight), yet drops immediately on admin cancel or photo hide!
    if (s === this.active || (s === this.pending && s.authorizing)) {
      const dispMatch = this.displayingPresentations.find(
        (d) => d && d.id === pid && (!d.activePlaybackId || d.activePlaybackId === s.playbackId),
      );
      if (dispMatch) {
        if (s.presentation.kind === 'image_caption' && s.presentation.media?.id) {
          const inItems = this.items.find((m) => m.id === s.presentation.media.id);
          if (inItems && inItems.hidden) return false;
        }
        return true;
      }
    }

    return false;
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
    s.node.remove();
    this.standby = s;
  }

  effectiveSeenPresentations() {
    const merged = new Set(this.seenPresentationIds);
    for (const id of this.completedLocalPresentationIds) merged.add(id);
    return merged;
  }

  computePresentationVisibleMs(s, now = this.clock()) {
    if (!s?.isPresentation || s.visibleStartAt === null) return 0;
    const extraPaused = s.pausedAt !== null ? Math.max(0, now - s.pausedAt) : 0;
    return Math.max(0, (now - s.visibleStartAt) - s.pausedAccumMs - extraPaused);
  }

  emitPresentationExit(s, type, now, {reason = null, fallbackUsed = false} = {}) {
    if (!s?.isPresentation || s.endedEmitted) return;
    s.endedEmitted = true;
    if (s === this.active) this.clearPresentationDeadlineTimer();
    const visibleMs = Math.round(
      s.completedVisibleMs !== null && s.completedVisibleMs !== undefined
        ? s.completedVisibleMs
        : this.computePresentationVisibleMs(s, now),
    );
    const overholdMs = s.finishedAt !== null ? Math.max(0, Math.round(now - s.finishedAt)) : 0;
    const transitionMs = s.finishedAt !== null ? Math.max(0, Math.round(now - s.finishedAt)) : 0;
    this.onPresentationEvent?.({
      type,
      reason,
      presentation: s.presentation,
      playbackId: s.playbackId,
      visibleMs,
      metrics: {
        arrival_to_visible_ms: s.arrivalToVisibleMs ?? null,
        overhold_ms: overholdMs,
        transition_ms: transitionMs,
        fallback_used: Boolean(fallbackUsed),
        cache_hit: s.lease ? Boolean(s.lease.cacheHit) : null,
      },
    });
  }

  interruptActivePresentation(reason, now = this.clock()) {
    const s = this.active;
    if (!s?.isPresentation || s.disposed) return;
    s.finishedAt = s.finishedAt ?? now;
    s.completedVisibleMs = Math.round(this.computePresentationVisibleMs(s, now));
    this.completedLocalPresentationIds.add(s.presentation.id);
    this.emitPresentationExit(s, reason === 'operator_skipped' ? 'skipped' : 'interrupted', now, {reason});
  }

  revokeActivePresentation() {
    const s = this.active;
    this.clearPresentationDeadlineTimer();
    if (!s.endedEmitted) {
      this.onPresentationEvent?.({type: 'revoked', presentation: s.presentation, playbackId: s.playbackId});
    }
    this.dispose(s);
    this.active = null;
    this.due = true;
  }

  /**
   * Called by WallPage when backend rejects /started (e.g. 409 already_displaying or expired)
   * or when a multi-tab claim conflict is detected. Stops playback locally without completing it.
   */
  cancelActivePresentation(presentationId) {
    if (!presentationId) return;
    this.completedLocalPresentationIds.add(presentationId);
    if (this.forcedPresentationId === presentationId) {
      this.forcedPresentationId = null;
    }
    let changed = false;
    if (this.active?.isPresentation && this.active.presentation.id === presentationId) {
      this.clearPresentationDeadlineTimer();
      this.active.endedEmitted = true;
      this.dispose(this.active);
      this.active = null;
      this.due = true;
      changed = true;
    }
    if (this.pending?.isPresentation && this.pending.presentation.id === presentationId) {
      this.pending.endedEmitted = true;
      this.dispose(this.pending);
      this.pending = null;
      changed = true;
    }
    if (changed) {
      this.markScheduleDirty();
      this.tick();
      this.report(this.clock(), true);
    }
  }

  updatePresentations(list, {seenIds, displaying, displayOptions} = {}) {
    this.presentations = Array.isArray(list) ? list : [];
    if (Array.isArray(displaying)) {
      this.displayingPresentations = displaying;
    }
    if (displayOptions && typeof displayOptions === 'object') {
      this.setPresentationDisplayOptions(displayOptions);
    }
    if (seenIds instanceof Set) {
      this.seenPresentationIds = new Set(seenIds);
    }
    // Prune local completion cache for IDs no longer in server queue/displaying
    const liveIds = new Set([
      ...this.presentations.map((p) => p?.id).filter(Boolean),
      ...this.displayingPresentations.map((d) => d?.id).filter(Boolean),
    ]);
    for (const id of [...this.completedLocalPresentationIds]) {
      if (!liveIds.has(id)) this.completedLocalPresentationIds.delete(id);
    }

    void this.cache.reconcile(this.allCacheableAssets());

    if (this.active?.isPresentation && !this.isPresentationStillValid(this.active)) {
      this.revokeActivePresentation();
    }
    if (this.pending?.isPresentation && !this.isPresentationStillValid(this.pending)) {
      this.dispose(this.pending);
      this.pending = null;
    }
    if (this.retiring?.isPresentation && !this.isPresentationStillValid(this.retiring)) {
      this.dispose(this.retiring);
      this.retiring = null;
    }
    const authorizingId = this.pending?.authorizing ? this.pending.presentation.id : null;
    if (this.forcedPresentationId && this.forcedPresentationId !== authorizingId &&
        !this.presentations.some((p) => p.id === this.forcedPresentationId && p.state === 'queued')) {
      this.forcedPresentationId = null;
    }

    // Immediate show_now presentation interrupts current slide (even video, another notice, or paused!)
    const seen = this.effectiveSeenPresentations();
    const activePresId = this.active?.isPresentation ? this.active.presentation?.id : null;
    const immediate = this.presentations.find(
      (p) =>
        p &&
        p.state === 'queued' &&
        (p.displayMode === 'show_now' || Number(p.priority || 0) >= 10) &&
        p.id !== activePresId &&
        !seen.has(p.id) &&
        (p.kind !== 'image_caption' || (p.media && !p.media.hidden)),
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
        if (this.active.isPresentation) {
          this.interruptActivePresentation('operator_preempted', this.clock());
        } else {
          this.active.node.pause?.();
        }
        this.due = true;
      }
    }

    this.markScheduleDirty();
    this.tick();
    this.report(this.clock(), true);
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
      if (this.active.isPresentation) {
        this.revokeActivePresentation();
      } else {
        this.dispose(this.active);
        this.active = null;
        this.due = true;
      }
    }
    if (this.pending && (!valid(this.pending) || (!this.pending.isPresentation && slotOptions.enabled === false && this.pending.item.wallOnly && !this.pending.selection.forced))) {
      this.dispose(this.pending);
      this.pending = null;
    }
    if (this.standby && !this.isMediaSlideValid(this.standby)) {
      this.dispose(this.standby);
      this.standby = null;
    }
    if (this.pausedResumeSlide && !this.isMediaSlideValid(this.pausedResumeSlide)) {
      this.dispose(this.pausedResumeSlide);
      this.pausedResumeSlide = null;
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
    this.recomputeNextFailureExpiry();
    this.markScheduleDirty();
    this.tick();
    this.report(this.clock(), true);
  }

  setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    if (mode !== 'live') {
      if (this.active?.isPresentation && !this.active.endedEmitted) {
        this.interruptActivePresentation('operator_preempted', this.clock());
      }
      this.clearPresentationDeadlineTimer();
      for (const s of [this.active, this.pending, this.standby, this.pausedResumeSlide, this.retiring]) this.dispose(s);
      this.active = this.pending = this.standby = this.pausedResumeSlide = this.retiring = null;
      this.due = true;
    }
    this.last = this.clock();
    this.markScheduleDirty();
    this.tick();
    this.report(this.clock(), true);
  }

  setPaused(v) {
    const nextPaused = Boolean(v);
    if (this.paused === nextPaused) return;
    this.paused = nextPaused;
    const now = this.clock();
    this.last = now;
    if (!nextPaused && this.pausedResumeSlide) {
      this.parkInStandby(this.pausedResumeSlide);
      this.pausedResumeSlide = null;
    }
    for (const s of [this.active, this.pending]) {
      if (s?.node.tagName === 'VIDEO') {
        if (nextPaused) s.node.pause();
        else if ((s === this.active && !this.due) || (s === this.pending && s.starting)) {
          s.lastProgress = now;
          s.startedAt = now;
          this.play(s);
        }
      }
    }
    this.markScheduleDirty();
    this.tick();
  }

  skipNow() {
    if (this.mode !== 'live') return;
    const now = this.clock();
    if (this.active && !this.due) {
      if (this.active.isPresentation) {
        this.interruptActivePresentation('operator_skipped', now);
        this.due = true;
      } else {
        this.state = skip(this.state, this.active.selection);
        this.active.node.pause?.();
        this.due = true;
        this.save();
      }
      this.markScheduleDirty();
    }
    this.tick();
  }

  /**
   * Operator remote override: immediately display a specific eligible visible media item on the wall.
   */
  showNow(mediaId) {
    if (this.mode !== 'live' || typeof mediaId !== 'string' || !mediaId) return false;
    const item = this.items.find((m) => m.id === mediaId && !m.hidden);
    if (!item) return false;
    if (this.active && !this.active.isPresentation && this.active.item.id === mediaId && !this.due) return true;
    this.forcedPresentationId = null;
    this.forcedMediaId = mediaId;
    this.failures.delete(mediaId);
    this.recomputeNextFailureExpiry();
    if (this.retiring) {
      this.dispose(this.retiring);
      this.retiring = null;
    }
    if (this.pending && (this.pending.isPresentation || this.pending.item.id !== mediaId)) {
      this.parkInStandby(this.pending);
      this.pending = null;
    }
    if (this.active && !this.due) {
      if (this.active.isPresentation) {
        this.interruptActivePresentation('operator_preempted', this.clock());
      } else {
        this.active.node.pause?.();
      }
      this.due = true;
    }
    this.markScheduleDirty();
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
    if (s.isPresentation && s === this.active) {
      this.clearPresentationDeadlineTimer();
    }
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
    const now = this.clock();
    if (s.isPresentation) {
      this.completedLocalPresentationIds.add(s.presentation.id);
      if (this.forcedPresentationId === s.presentation.id) {
        this.forcedPresentationId = null;
      }
      if (!this.authorizePresentation || s === this.active) {
        this.emitPresentationExit(s, 'failed', now, {reason: 'playback_failed'});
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
      this.markScheduleDirty();
      return;
    }
    this.failures.set(s.item.id, now + TIMING.cooldownMs);
    this.recomputeNextFailureExpiry();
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
    this.markScheduleDirty();
  }

  makePlaybackId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return 'pb-' + crypto.randomUUID();
    }
    return 'pb-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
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

    const frame = document.createElement('div');
    frame.className = 'wall-pres-frame';
    frame.setAttribute('aria-hidden', 'true');
    section.appendChild(frame);

    const timerEl = document.createElement('span');
    timerEl.className = 'wall-pres-timer-pill' + (p.kind === 'image_caption' ? ' is-floating' : '');
    timerEl.setAttribute('data-testid', 'wall-presentation-timer');
    timerEl.setAttribute('aria-hidden', 'true');
    timerEl.textContent = `${durationSec}s`;
    timerEl.hidden = !this.showPresentationTimer;

    const progressTrack = document.createElement('div');
    progressTrack.className = 'wall-pres-progress';
    progressTrack.setAttribute('data-testid', 'wall-presentation-progress');
    progressTrack.setAttribute('aria-hidden', 'true');
    progressTrack.hidden = !this.showPresentationProgress;
    const progressFill = document.createElement('div');
    progressFill.className = 'wall-pres-progress-fill';
    progressTrack.appendChild(progressFill);

    const brandEl = document.createElement('div');
    brandEl.className = 'wall-pres-brand';
    brandEl.setAttribute('data-testid', 'wall-presentation-brand');
    this.renderHonoreesBrand(brandEl);

    let imgNode = null;
    let textEl = null;
    let textBox = null;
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

      footEl = document.createElement('footer');
      footEl.className = 'wall-pres-foot is-caption-foot';
      footEl.setAttribute('aria-hidden', 'true');
      footEl.hidden = brandEl.hidden;
      footEl.appendChild(brandEl);
      captionBar.appendChild(footEl);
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
      footEl.hidden = brandEl.hidden;
      footEl.appendChild(brandEl);

      card.appendChild(topBar);
      card.appendChild(textBox);
      card.appendChild(footEl);
      section.appendChild(card);
      section.appendChild(progressTrack);
    }

    const mediaAsset = p.kind === 'image_caption' && p.media
      ? {...p.media, src: p.media.wallSrc || p.media.src}
      : null;

    const now = this.clock();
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
      brandEl,
      footEl,
      progressTrack,
      progressFill,
      lastFitKey: null,
      lastTimerSec: durationSec,
      playbackId: this.makePlaybackId(),
      startedEmitted: false,
      endedEmitted: false,
      runWhilePaused: Boolean(selection?.forced),
      promotedAt: null,
      visibleStartAt: null,
      deadlineAt: null,
      pausedAt: null,
      pausedAccumMs: 0,
      arrivalToVisibleMs: null,
      finishedAt: null,
      completedVisibleMs: null,
      ready: p.kind === 'text_notice',
      firstFrame: p.kind === 'text_notice',
      starting: false,
      ended: false,
      error: false,
      disposed: false,
      lease: null,
      created: now,
      totalMs,
      remaining: totalMs,
      visibleMs: 0,
      lastProgress: now,
      lastTime: 0,
    };

    if (p.kind === 'image_caption' && imgNode && mediaAsset) {
      imgNode.addEventListener('load', async () => {
        try {
          if (imgNode.decode) await imgNode.decode();
          if (!s.disposed) {
            s.ready = true;
            s.lastFitKey = null;
            this.fitPresentationText(s);
            if (s.lease?.source === 'direct') this.cache.warm(mediaAsset);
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
        .load(mediaAsset, {warmOnMiss: false})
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
    const now = this.clock();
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
      reused.created = now;
      reused.lastProgress = now;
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
      created: now,
      remaining: this.photoMs,
      lastProgress: now,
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
        s.lastProgress = this.clock();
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
            // Warm into Cache API after browser HTTP cache has the asset (zero duplicate bandwidth!)
            if (s.lease?.source === 'direct') this.cache.warm(item);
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
      .load(item, {warmOnMiss: false})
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

  startPresentationClock(s, paintNow) {
    if (!s || s.disposed || this.active !== s || s.visibleStartAt !== null) return;
    s.visibleStartAt = paintNow;
    s.deadlineAt = paintNow + s.totalMs;
    s.arrivalToVisibleMs = Math.max(0, Math.round(paintNow - s.created));
    this.syncPresentationProgressAnimation(s, paintNow);
    this.armPresentationDeadline(s);
    if (!s.startedEmitted) {
      s.startedEmitted = true;
      this.onPresentationEvent?.({
        type: 'started',
        presentation: s.presentation,
        playbackId: s.playbackId,
        visibleMs: 0,
        metrics: {
          arrival_to_visible_ms: s.arrivalToVisibleMs,
          cache_hit: s.lease ? Boolean(s.lease.cacheHit) : null,
        },
      });
    }
  }

  promoteReadySlide(s, now) {
    if (!s.isPresentation || !this.authorizePresentation) {
      this.promote(s, now);
      return;
    }
    if (s.authorizing) return;
    s.authorizing = true;

    const finishAdmission = (accepted) => {
      if (!accepted) {
        if (this.pending === s) this.cancelActivePresentation(s.presentation.id);
        return;
      }
      if (this.pending !== s || this.dead || s.disposed || !this.due || s.error ||
          this.mode !== 'live' || document.visibilityState === 'hidden' ||
          (this.paused && !s.selection.forced) || !this.isPresentationStillValid(s)) {
        this.emitPresentationExit(s, 'interrupted', this.clock(), {reason: 'playback_interrupted'});
        if (this.pending === s) this.cancelActivePresentation(s.presentation.id);
        return;
      }
      this.promote(s, this.clock());
    };

    void Promise.resolve()
      .then(() => this.pending === s && !s.disposed && this.authorizePresentation({
        presentation: s.presentation,
        playbackId: s.playbackId,
        cacheHit: s.lease ? Boolean(s.lease.cacheHit) : null,
      }))
      .then(finishAdmission, () => finishAdmission(false));
  }

  promote(s, now, {fallbackUsed = false, resumingPaused = false} = {}) {
    if (!s || s.disposed) return;
    if (this.pending === s) this.pending = null;
    if (this.retiring) {
      this.dispose(this.retiring);
      this.retiring = null;
    }
    const old = this.active;
    this.active = s;
    this.due = false;

    if (old?.isPresentation && !old.endedEmitted && old.finishedAt !== null) {
      this.emitPresentationExit(old, 'completed', now, {fallbackUsed});
    }

    if (s.isPresentation) {
      if (this.forcedPresentationId === s.presentation.id) {
        this.forcedPresentationId = null;
      }
      s.promotedAt = now;
      s.lastProgress = now;
      s.runWhilePaused = Boolean(s.selection?.forced);
      s.node.setAttribute('data-testid', 'wall-current-presentation');
      s.node.setAttribute('data-presentation-id', s.presentation.id);
      if (s.item?.id) {
        s.node.setAttribute('data-media-id', s.item.id);
      }
      void s.node.offsetWidth;
      s.lastFitKey = null;
      this.fitPresentationText(s);
      s.node.classList.add('is-visible');
      if (!this.useSyncClockStart && typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          if (!s.disposed && this.active === s) {
            this.fitPresentationText(s);
            this.startPresentationClock(s, this.clock());
          }
        });
      } else {
        this.startPresentationClock(s, now);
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
      if (resumingPaused && s.node.tagName === 'VIDEO') {
        s.node.pause();
      }
    }

    // Preserve paused media slide across a show_now presentation so we return cleanly to paused state
    if (old && !old.isPresentation && this.paused && s.isPresentation && s.runWhilePaused && !old.disposed) {
      old.node.removeAttribute('data-testid');
      old.node.pause?.();
      old.node.classList.remove('is-visible', 'is-retiring');
      old.node.remove();
      if (this.pausedResumeSlide && this.pausedResumeSlide !== old) {
        this.dispose(this.pausedResumeSlide);
      }
      this.pausedResumeSlide = old;
    } else if (old?.isPresentation) {
      this.dispose(old);
    } else if (old) {
      old.node.removeAttribute('data-testid');
      old.node.pause?.();
      old.node.classList.remove('is-visible');
      old.node.classList.add('is-retiring');
      this.retiring = old;
      this.retireAt = now + TIMING.fadeMs;
    }

    this.last = now;
    this.markScheduleDirty();
    this.report(now, true);
  }

  retireExpiredPresentationToStatic(expired, now, {fallbackUsed = true} = {}) {
    this.clearPresentationDeadlineTimer();
    this.active = null;
    if (!expired.endedEmitted) {
      this.emitPresentationExit(expired, 'completed', now, {fallbackUsed});
    }
    this.dispose(expired);
    this.markScheduleDirty();
    this.report(now, true);
  }

  finish(s, now = this.clock()) {
    if (this.active !== s || this.due) return;
    if (s.isPresentation) {
      this.clearPresentationDeadlineTimer();
      s.remaining = 0;
      s.finishedAt = now;
      s.completedVisibleMs = Math.round(this.computePresentationVisibleMs(s, now) || s.totalMs);
      if (s.timerEl && s.lastTimerSec !== 0) {
        s.lastTimerSec = 0;
        s.timerEl.textContent = '0s';
      }
      this.state = completePresentation(this.state, s.presentation, this.items, this.interval, this.slotOptions);
      this.save();
      this.completedLocalPresentationIds.add(s.presentation.id);
      this.due = true;
      this.markScheduleDirty();

      // If main slideshow was paused while a show_now presentation played, return immediately to paused state!
      if (this.paused) {
        if (this.pausedResumeSlide && this.isMediaSlideValid(this.pausedResumeSlide)) {
          const resumed = this.pausedResumeSlide;
          this.pausedResumeSlide = null;
          this.host.appendChild(resumed.node);
          this.promote(resumed, now, {fallbackUsed: false, resumingPaused: true});
        } else {
          this.retireExpiredPresentationToStatic(s, now, {fallbackUsed: true});
        }
      }
      return;
    }
    this.state = complete(this.state, s.selection, this.items, this.interval, this.slotOptions);
    this.save();
    s.node.pause?.();
    this.due = true;
    this.markScheduleDirty();
  }

  selectNextTarget(eligible, state) {
    if (this.pending?.authorizing) return this.pending.selection;
    if (this.forcedMediaId) {
      const forcedItem = this.items.find((x) => x.id === this.forcedMediaId && !x.hidden);
      if (forcedItem) {
        return {id: forcedItem.id, kind: forcedItem.featured ? 'featured' : 'normal', seq: forcedItem.seq, forced: true};
      }
      this.forcedMediaId = null;
    }
    const seen = this.effectiveSeenPresentations();
    if (this.active?.isPresentation && !this.due) {
      seen.add(this.active.presentation.id);
    }
    const nextPres = chooseNextPresentation(this.presentations, state, eligible.length, seen);
    if (nextPres) return nextPres;
    return choose(eligible, state, this.interval, this.slotOptions);
  }

  warmLookahead(eligible, stateAfterNext) {
    if (!eligible.length) return;
    const afterNext = choose(eligible, stateAfterNext, this.interval, this.slotOptions);
    if (!afterNext) return;
    const lookItem = eligible.find((m) => m.id === afterNext.id && !m.hidden);
    // Warm images only; NEVER pre-download videos in background
    if (lookItem && lookItem.type === 'image') {
      this.cache.warm(lookItem);
    }
  }

  computeScheduleIfNeeded(now) {
    if (!this.scheduleDirty && this.nextFailureExpiry > now) {
      return {
        eligible: this.cachedEligible,
        projected: this.cachedProjected,
        target: this.cachedTarget,
      };
    }
    this.scheduleComputeCount++;
    const eligible = eligibleItems(this.items, this.failures, now);
    const projected = this.active && !this.due
      ? (this.active.isPresentation
        ? completePresentation(this.state, this.active.presentation, this.items, this.interval, this.slotOptions)
        : complete(this.state, this.active.selection, this.items, this.interval, this.slotOptions))
      : this.state;
    const target = this.selectNextTarget(eligible, projected);
    this.cachedEligible = eligible;
    this.cachedProjected = projected;
    this.cachedTarget = target;
    this.scheduleDirty = false;
    return {eligible, projected, target};
  }

  tick() {
    if (this.dead) return;
    const now = this.clock();
    const rawDelta = Math.max(0, now - this.last);
    const clampedDelta = Math.min(500, rawDelta);
    this.last = now;

    if (this.retiring && now >= this.retireAt) {
      this.dispose(this.retiring);
      this.retiring = null;
      this.markScheduleDirty();
    }
    if (this.mode !== 'live') {
      this.report(now);
      return;
    }

    const tabVisible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
    const running = !this.paused && tabVisible;
    const forcedActive = Boolean((this.forcedMediaId || this.forcedPresentationId) && tabVisible);
    const activePresRunningWhilePaused = Boolean(
      this.active?.isPresentation && !this.due && this.active.runWhilePaused && tabVisible,
    );

    if (running && !this.wasRunning) {
      if (this.active) this.active.lastProgress = now;
      if (this.pending) {
        this.pending.created = now;
        if (this.pending.starting) this.pending.startedAt = now;
      }
    }
    this.wasRunning = running;

    // Monotonic presentation clock (handles BOTH normal playback AND show_now while main slideshow is paused!)
    if (this.active?.isPresentation && !this.due) {
      const s = this.active;
      if (s.error) {
        this.fail(s);
      } else {
        // Safety fallback if rAF didn't fire (e.g. headless/throttled frame)
        if (s.visibleStartAt === null && s.promotedAt !== null && now - s.promotedAt >= 80) {
          this.startPresentationClock(s, now);
        }
        const canTickPres = running || activePresRunningWhilePaused;
        if (!canTickPres) {
          if (s.visibleStartAt !== null && s.pausedAt === null) {
            s.pausedAt = now;
            this.clearPresentationDeadlineTimer();
            if (s.progressFill) s.progressFill.style.animationPlayState = 'paused';
          }
        } else if (s.visibleStartAt !== null) {
          if (s.pausedAt !== null) {
            s.pausedAccumMs += Math.max(0, now - s.pausedAt);
            s.pausedAt = null;
            s.deadlineAt = s.visibleStartAt + s.pausedAccumMs + s.totalMs;
            this.armPresentationDeadline(s);
            if (s.progressFill) s.progressFill.style.animationPlayState = 'running';
          }
          const visibleMs = this.computePresentationVisibleMs(s, now);
          s.visibleMs = visibleMs;
          s.remaining = Math.max(0, s.totalMs - visibleMs);
          if (this.showPresentationTimer && s.timerEl) {
            const sec = Math.max(0, Math.ceil(s.remaining / 1000));
            if (sec !== s.lastTimerSec) {
              s.lastTimerSec = sec;
              s.timerEl.textContent = `${sec}s`;
            }
          }
          if (now >= s.deadlineAt || s.remaining === 0) {
            this.finish(s, now);
          }
        }
      }
    } else if (running && this.active && !this.due) {
      // Regular photo or video playback
      const s = this.active;
      if (s.error) this.fail(s);
      else if (s.item.type === 'image') {
        s.remaining = tickPhoto(s.remaining, clampedDelta, true);
        if (s.remaining === 0) this.finish(s, now);
      } else {
        if (s.node.paused && !s.ended) this.play(s);
        if (s.node.currentTime > s.lastTime + 0.03) {
          s.lastTime = s.node.currentTime;
          s.lastProgress = now;
        }
        if (s.ended) this.finish(s, now);
        else if (videoStalled(s.lastProgress, now, true)) this.fail(s);
      }
    }

    if (!running && !forcedActive) {
      if (this.active && !this.active.isPresentation && this.active.node.tagName === 'VIDEO') this.active.node.pause();
      if (this.pending && !this.pending.isPresentation && this.pending.starting) this.pending.node.pause?.();
      this.report(now);
      return;
    }

    // O(1) fast path during steady playback when next slide is already prepared and schedule is clean!
    const needsScheduleWork = this.scheduleDirty || this.due || !this.pending || this.nextFailureExpiry <= now;
    if (!needsScheduleWork) {
      if (this.pending && (this.pending.error || (!this.pending.ready && now - this.pending.created >= TIMING.startupMs))) {
        this.fail(this.pending);
      }
      this.report(now);
      return;
    }

    const {eligible, projected, target} = this.computeScheduleIfNeeded(now);

    if (this.pending && (!target || this.pending.selection.id !== target.id || this.pending.selection.kind !== target.kind)) {
      if (target?.kind === 'presentation' && !this.pending.isPresentation && this.pending.ready) {
        this.parkInStandby(this.pending);
      } else {
        this.dispose(this.pending);
      }
      this.pending = null;
    }

    // Strict presentation exit guard: NEVER hold an expired presentation while waiting for slow network
    // downloads or a video without its first frame (target tolerance <= 250ms, hard ceiling 180ms).
    if (this.due && this.active?.isPresentation && this.active.finishedAt !== null) {
      const pendingCanPromoteNow = Boolean(
        this.pending?.ready &&
        (this.pending.isPresentation
          ? !this.authorizePresentation
          : this.pending.item.type === 'image' ||
            ((this.pending.firstFrame || this.pending.node.currentTime > 0.03) && this.pending.node.readyState >= 2)),
      );
      if (!pendingCanPromoteNow) {
        const overhold = now - this.active.finishedAt;
        if (!this.pending?.isPresentation && this.standby && this.isMediaSlideValid(this.standby) && this.standby.ready) {
          if (this.pending) {
            this.dispose(this.pending);
            this.pending = null;
          }
          const reused = this.standby;
          this.standby = null;
          reused.remaining = this.photoMs;
          this.host.appendChild(reused.node);
          this.applyFit(reused);
          this.promote(reused, now, {fallbackUsed: true});
          return;
        }
        if (overhold >= PRESENTATION_FALLBACK_MS && !this.pending?.isPresentation) {
          const warmItem = eligible.find((m) => m.type === 'image' && !m.wallOnly && this.cache.has(m) && m.id !== this.pending?.item?.id);
          if (warmItem) {
            if (this.pending) {
              this.dispose(this.pending);
              this.pending = null;
            }
            this.prepare({id: warmItem.id, kind: 'normal', seq: warmItem.seq});
          }
        }
        if (overhold >= PRESENTATION_MAX_OVERHOLD_MS) {
          this.retireExpiredPresentationToStatic(this.active, now, {fallbackUsed: true});
        }
      }
    }

    if (this.pending) {
      const s = this.pending;
      if (
        s.error ||
        (!s.ready && now - s.created >= TIMING.startupMs) ||
        (!s.isPresentation && s.starting && !s.firstFrame && now - s.startedAt >= VIDEO_FIRST_FRAME_TIMEOUT_MS)
      ) {
        if (!s.isPresentation && s.selection?.forced && this.forcedMediaId === s.item.id) {
          this.forcedMediaId = null;
        }
        this.fail(s);
      } else if (this.due && s.ready) {
        if (s.isPresentation || s.item.type === 'image') {
          this.promoteReadySlide(s, now);
        } else {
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
      const {eligible: pool, projected: proj, target: next} = this.computeScheduleIfNeeded(now);
      if (next) {
        this.prepare(next);
        if (this.due && this.pending?.ready && (this.pending.isPresentation || this.pending.item?.type === 'image')) {
          this.promoteReadySlide(this.pending, now);
        }
        if (next.kind !== 'presentation') {
          const afterNextState = complete(proj, next, this.items, this.interval, this.slotOptions);
          this.warmLookahead(pool, afterNextState);
        } else {
          const afterPresState = completePresentation(proj, next.presentation, this.items, this.interval, this.slotOptions);
          this.warmLookahead(pool, afterPresState);
        }
      }
    }
    this.report(now);
  }

  getMetrics() {
    const activePres = this.active?.isPresentation ? this.active.presentation : null;
    return {
      current: this.active && !this.active.isPresentation ? this.active.item.id : (activePres?.media?.id ?? null),
      presentationId: activePres?.id ?? null,
      skips: this.skips,
      cache: {...this.cache.metrics},
      waiting: this.due,
      scheduleComputes: this.scheduleComputeCount,
    };
  }

  report(now, force = false) {
    if (!force && now - this.lastReport < 500) return;
    const activePres = this.active?.isPresentation ? this.active.presentation : null;
    const current = this.active && !this.active.isPresentation ? this.active.item.id : (activePres?.media?.id ?? null);
    const featured = Boolean(!activePres && (this.active?.selection.kind === 'featured' || this.active?.item?.featured));
    const next = this.pending ? (this.pending.isPresentation ? this.pending.presentation.id : this.pending.item.id) : null;
    const ready = !!this.pending?.ready;
    // Prevent redundant React state updates in WallPage during steady playback when UI-visible fields haven't changed
    const sig = `${current || ''}|${activePres?.id || ''}|${featured ? 1 : 0}|${this.due ? 1 : 0}`;
    if (!force && sig === this.lastStatusSig) return;
    this.lastStatusSig = sig;
    this.lastReport = now;
    this.onStatus({
      current,
      presentation: activePres,
      featured,
      next,
      ready,
      skips: this.skips,
      cache: {...this.cache.metrics},
      waiting: this.due,
    });
  }

  destroy() {
    this.dead = true;
    this.clearPresentationDeadlineTimer();
    if (this.resizeRaf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.resizeRaf);
      this.resizeRaf = null;
    }
    this.ro?.disconnect();
    if (this.timer !== null) clearInterval(this.timer);
    for (const s of [this.active, this.pending, this.standby, this.pausedResumeSlide, this.retiring]) this.dispose(s);
    this.active = this.pending = this.standby = this.pausedResumeSlide = this.retiring = null;
    this.cache.close();
  }
}
