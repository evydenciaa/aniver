import test from 'node:test';
import assert from 'node:assert/strict';
import {Slideshow} from '../src/features/wall/engine/slideshow.js';
import {createOfficialPresentationLedger} from '../src/app/store/media-store.js';

function createFakeDom() {
  class FakeClassList {
    constructor(el) { this.el = el; this.set = new Set(); }
    add(...cls) { for (const c of cls) if (c) this.set.add(c); }
    remove(...cls) { for (const c of cls) this.set.delete(c); }
    toggle(c, force) {
      if (force === undefined) { if (this.set.has(c)) this.set.delete(c); else this.set.add(c); }
      else if (force) this.set.add(c); else this.set.delete(c);
    }
    contains(c) { return this.set.has(c); }
  }

  class FakeElement {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attrs = new Map();
      this.dataset = {};
      this.listeners = new Map();
      this.style = {
        removeProperty(k) { delete this[k]; },
      };
      this.classList = new FakeClassList(this);
      this.hidden = false;
      this._textContent = '';
      this.clientWidth = 1728;
      this.clientHeight = 972;
      this.scrollWidth = 400;
      this.scrollHeight = 120;
      this.naturalWidth = 1920;
      this.naturalHeight = 1080;
      this.videoWidth = 1920;
      this.videoHeight = 1080;
      this.currentTime = 0;
      this.readyState = 0;
      this.paused = true;
      this._src = '';
    }
    set className(v) {
      this.classList.set = new Set(String(v || '').split(/\s+/).filter(Boolean));
    }
    get className() { return [...this.classList.set].join(' '); }
    set textContent(v) {
      this._textContent = String(v ?? '');
      this.children = [];
    }
    get textContent() {
      if (this.children.length > 0) return this.children.map((c) => c.textContent).join('');
      return this._textContent;
    }
    set src(v) {
      this._src = v;
      if (this.tagName === 'IMG' && !this._delayLoad) {
        queueMicrotask(() => this.emit('load'));
      }
    }
    get src() { return this._src; }
    get offsetWidth() { return this.clientWidth; }
    appendChild(child) {
      if (child.parentNode) child.remove();
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.get(k) ?? null; }
    removeAttribute(k) { this.attrs.delete(k); }
    addEventListener(ev, fn) {
      if (!this.listeners.has(ev)) this.listeners.set(ev, []);
      this.listeners.get(ev).push(fn);
    }
    emit(ev) {
      for (const fn of this.listeners.get(ev) ?? []) fn();
    }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
    load() {}
    decode() { return Promise.resolve(); }
  }

  const created = [];
  const doc = {
    visibilityState: 'visible',
    createElement(tag) {
      const el = new FakeElement(tag);
      created.push(el);
      return el;
    },
  };
  return {doc, host: new FakeElement('div'), created};
}

function createMemStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

function createFakeCache({warmIds = new Set()} = {}) {
  return {
    metrics: {hits: 0, misses: 0, errors: 0, evicted: 0, bytes: 0, entries: warmIds.size},
    reconcile() { return Promise.resolve(); },
    has(item) { return warmIds.has(item?.id); },
    warm() { return null; },
    async load(item) {
      const hit = warmIds.has(item?.id);
      return {src: item.src, source: hit ? 'blob' : 'direct', cacheHit: hit, release() {}};
    },
    clear() { return Promise.resolve(); },
    close() {},
  };
}

test('V19.2 official presentation ledger: refresh mid-playback marks interrupted, survives reopen, retries network failure, and blocks 2nd tab', () => {
  const storage = createMemStorage();
  const l1 = createOfficialPresentationLedger(storage);

  // Multi-tab claim: tab A wins, tab B is rejected!
  assert.equal(l1.claimTab('p-1', 'tab-a', 1000), true);
  assert.equal(l1.claimTab('p-1', 'tab-b', 1005), false);

  l1.recordStarted({presentationId: 'p-1', playbackId: 'pb-1', sessionId: 7, tabId: 'tab-a', durationSeconds: 10, nowMs: 1000});

  // Simulate reload (tab-a gone -> new tab-c boots after claim expires or reload)
  l1.releaseTab('p-1', 'tab-a');
  const lAfterReload = createOfficialPresentationLedger(storage);
  const recovered = lAfterReload.recoverInterruptedOnBoot(7, 'tab-c', 4500);
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].presentationId, 'p-1');
  assert.equal(recovered[0].exitReason, 'interrupted');
  assert.equal(recovered[0].reason, 'tv_reloaded_mid_playback');
  assert.equal(recovered[0].visibleMs, 3500);

  // Notice p-1 is now permanently in seenIds & finished even after browser close/reopen!
  const lAfterReopen = createOfficialPresentationLedger(storage);
  assert.equal(lAfterReopen.isFinished('p-1'), true);
  assert.equal(lAfterReopen.seenIds().has('p-1'), true);
  assert.equal(lAfterReopen.pendingConfirmations().length, 1);

  // Pending confirmation persists until server ACKs it
  lAfterReopen.ackConfirmation('p-1', 'pb-1');
  assert.equal(lAfterReopen.pendingConfirmations().length, 0);
  assert.equal(lAfterReopen.isFinished('p-1'), true);
});

test('V19.2 official ledger: atomic claim yields exactly one winner for simultaneous tabs and exposes claim owner', async () => {
  const storage = createMemStorage();
  const tabA = createOfficialPresentationLedger(storage);
  const tabB = createOfficialPresentationLedger(storage);

  // Simulate Web Locks serialization (mutual exclusion queue) shared by both tabs
  let chain = Promise.resolve();
  const prevNav = globalThis.navigator;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {locks: {request: (_name, cb) => { const run = chain.then(() => cb()); chain = run.catch(() => {}); return run; }}},
  });
  try {
    const [a, b] = await Promise.all([
      tabA.claimTabAtomic('p-race', 'tab-a', 5000),
      tabB.claimTabAtomic('p-race', 'tab-b', 5000),
    ]);
    assert.equal([a, b].filter(Boolean).length, 1, 'exactly one tab wins the simultaneous claim');
    const winner = a ? 'tab-a' : 'tab-b';
    assert.equal(tabA.claimOwner('p-race', 5001), winner);
    assert.equal(tabB.claimOwner('p-race', 5001), winner);
  } finally {
    Object.defineProperty(globalThis, 'navigator', {configurable: true, value: prevNav});
  }

  // Fallback without Web Locks still rejects a second tab once the first claim is visible
  const l1 = createOfficialPresentationLedger(createMemStorage());
  assert.equal(await l1.claimTabAtomic('p-x', 'tab-1', 1000), true);
  assert.equal(await l1.claimTabAtomic('p-x', 'tab-2', 1001), false);

  l1.recordStarted({presentationId: 'p-x', playbackId: 'pb-long', sessionId: 7, tabId: 'tab-1', durationSeconds: 30, nowMs: 1001});
  assert.deepEqual(l1.recoverInterruptedOnBoot(7, 'tab-2', 17000), [], 'opening a sibling tab must not interrupt a long notice');
  assert.equal(l1.claimOwner('p-x', 17000), 'tab-1');
});

test('V19.2 requires server ownership before painting and starts duration at promotion', async () => {
  const prevDoc = globalThis.document;
  const prevSess = globalThis.sessionStorage;
  const {doc, host} = createFakeDom();
  globalThis.document = doc;
  globalThis.sessionStorage = createMemStorage();
  const events = [];
  const admissions = [];
  let now = 1000;
  const player = new Slideshow(host, () => {}, {
    clock: () => now,
    disableInterval: true,
    allowAnyId: true,
    cache: createFakeCache(),
    authorizePresentation: (request) => new Promise((resolve) => admissions.push({request, resolve})),
    onPresentationEvent: (event) => events.push(event),
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const notice = (id) => ({id, kind: 'text_notice', displayMode: 'show_now', priority: 10, state: 'queued', text: 'Aviso', durationSeconds: 5});

  try {
    player.setMode('live');
    player.setPaused(true);
    player.updatePresentations([notice('admitted')]);
    await settle();
    const admission = admissions[0];
    assert.ok(admission);
    assert.equal(player.active, null);
    assert.equal(player.pending.node.classList.contains('is-visible'), false);
    assert.deepEqual(events, []);

    now += 1900;
    player.updatePresentations([], {displaying: [{id: 'admitted', activePlaybackId: admission.request.playbackId}]});
    admission.resolve(true);
    await settle();
    assert.equal(player.active?.presentation.id, 'admitted');
    assert.equal(player.active.visibleStartAt, now);
    assert.equal(player.active.deadlineAt, now + 5000);
    assert.equal(player.active.node.classList.contains('is-visible'), true);

    now += 5000;
    player.tick();
    assert.equal(player.active, null);
    assert.equal(events.find((ev) => ev.type === 'completed')?.visibleMs, 5000);

    player.updatePresentations([notice('denied')], {displaying: []});
    await settle();
    admissions[1].resolve(false);
    await settle();
    assert.equal(player.active, null);
    assert.ok(events.every((ev) => ev.presentation.id !== 'denied'));

    player.updatePresentations([notice('cancelled')]);
    await settle();
    player.updatePresentations([]);
    admissions[2].resolve(true);
    await settle();
    assert.equal(player.active, null);
    assert.equal(events.filter((ev) => ev.presentation.id === 'cancelled').length, 1);
    assert.equal(events.at(-1).type, 'interrupted');
    assert.equal(events.at(-1).visibleMs, 0);

    player.updatePresentations([notice('skipped-while-paused')]);
    await settle();
    admissions[3].resolve(true);
    await settle();
    assert.equal(player.active?.presentation.id, 'skipped-while-paused');
    player.skipNow();
    assert.equal(player.active, null);
    assert.equal(player.paused, true);
    assert.equal(events.at(-1).reason, 'operator_skipped');

    player.updatePresentations([notice('transient-failure')]);
    await settle();
    admissions[4].resolve(false);
    await settle();
    assert.equal(player.active, null);
    player.retryPresentation('transient-failure');
    await settle();
    const retry = admissions[5];
    assert.equal(retry.request.presentation.id, 'transient-failure');
    retry.resolve(true);
    await settle();
    assert.equal(player.active?.presentation.id, 'transient-failure');
  } finally {
    player.destroy();
    globalThis.document = prevDoc;
    globalThis.sessionStorage = prevSess;
  }
});

test('V19.2 slideshow monotonic timing: 5s/10s/30s immune to >500ms jank, show_now during pause, preemption, slow media & video without first frame', async () => {
  const prevDoc = globalThis.document;
  const prevSess = globalThis.sessionStorage;
  const {doc, host, created} = createFakeDom();
  globalThis.document = doc;
  globalThis.sessionStorage = createMemStorage();

  try {
    let now = 1000;
    const events = [];
    const statuses = [];
    const player = new Slideshow(host, (st) => statuses.push(st), {
      clock: () => now,
      disableInterval: true,
      allowAnyId: true,
      cache: createFakeCache(),
      onPresentationEvent: (ev) => events.push(ev),
    });

    // Honoree brand renders dynamically from manifest.event.honorees (names + ages) with timer/progress hidden by default!
    player.setEventBrand({
      title: 'Celebração',
      honorees: [
        {name: 'Homenageada A', age: 60, accent: 'navy'},
        {name: 'Homenageado B', age: 14, accent: 'wine'},
      ],
    });
    player.setMode('live');

    // 1. 5s notice with simulated 1800ms frame jank MUST NOT lose time (old 500ms delta cap bug!)
    player.updatePresentations([
      {id: 'p-5s', kind: 'text_notice', displayMode: 'show_now', priority: 10, state: 'queued', text: '5 segundos exatos', durationSeconds: 5, visualStyle: 'royal_gold'},
    ]);
    assert.equal(player.active?.presentation?.id, 'p-5s');
    assert.equal(player.active.timerEl.hidden, true, 'timer hidden by default on /tela');
    assert.equal(player.active.progressTrack.hidden, true, 'progress bar hidden by default on /tela');
    assert.ok(player.active.brandEl.textContent.includes('Homenageada A'));
    assert.ok(player.active.brandEl.textContent.includes('60 anos'));
    assert.ok(player.active.brandEl.textContent.includes('Homenageado B'));
    assert.ok(player.active.brandEl.textContent.includes('14 anos'));

    // Jump 1800ms in a single tick (jank > 500ms) -> remaining MUST be 3200ms, NOT 4500ms!
    now += 1800;
    player.tick();
    assert.equal(Math.round(player.active.remaining), 3200);

    // Jump remaining 3200ms (total exactly 5000ms) -> finishes immediately!
    now += 3200;
    player.tick();
    assert.equal(player.due, true);
    // Advance 180ms max overhold with 0 media -> retires cleanly to static backdrop without hanging!
    now += 180;
    player.tick();
    assert.equal(player.active, null);
    const done5 = events.find((e) => e.presentation.id === 'p-5s' && e.type === 'completed');
    assert.ok(done5);
    assert.equal(done5.visibleMs, 5000);
    assert.ok(done5.metrics.overhold_ms <= 250, `overhold ${done5.metrics.overhold_ms}ms must stay <= 250ms`);

    // 2. show_now presentation while slideshow is PAUSED runs to exact finite duration and preserves paused=true!
    player.setPaused(true);
    player.updatePresentations([
      {id: 'p-paused-10s', kind: 'text_notice', displayMode: 'show_now', priority: 10, state: 'queued', text: 'Urgente em pausa', durationSeconds: 10, visualStyle: 'navy_velvet'},
    ]);
    assert.equal(player.active?.presentation?.id, 'p-paused-10s');
    now += 10000;
    player.tick();
    assert.equal(player.active, null, 'show_now presentation MUST exit cleanly even while paused');
    assert.equal(player.paused, true, 'main slideshow remains paused after show_now finishes');
    const donePaused = events.find((e) => e.presentation.id === 'p-paused-10s' && e.type === 'completed');
    assert.ok(donePaused && donePaused.visibleMs === 10000);

    // 3. Preemption: second show_now interrupts first and emits `interrupted` (`operator_preempted`)!
    player.setPaused(false);
    player.updatePresentations([
      {id: 'p-first', kind: 'text_notice', displayMode: 'show_now', priority: 10, state: 'queued', text: 'Primeiro aviso', durationSeconds: 30},
    ]);
    now += 2000;
    player.tick();
    player.updatePresentations([
      {id: 'p-first', kind: 'text_notice', displayMode: 'show_now', priority: 10, state: 'queued', text: 'Primeiro aviso', durationSeconds: 30},
      {id: 'p-second', kind: 'text_notice', displayMode: 'show_now', priority: 10, state: 'queued', text: 'Segundo imediato', durationSeconds: 5},
    ]);
    const preemptEvt = events.find((e) => e.presentation.id === 'p-first' && e.type === 'interrupted');
    assert.ok(preemptEvt, 'preempted presentation must emit interrupted');
    assert.equal(preemptEvt.reason, 'operator_preempted');
    assert.equal(preemptEvt.visibleMs, 2000);
    assert.equal(player.active?.presentation?.id, 'p-second');

    // 4. Video ready WITHOUT firstFrame does NOT freeze an expired presentation beyond 180ms!
    player.update([
      {id: 'vid-stuck', seq: 1, type: 'video', hidden: false, wallOnly: false, src: '/media/vid-stuck/video_720/1'},
    ], 10);
    now += 5000;
    player.tick(); // p-second finishes; next pending is vid-stuck
    if (player.pending && player.pending.item?.id === 'vid-stuck') {
      player.pending.ready = true;
      player.pending.firstFrame = false; // Video has no first frame!
      player.pending.node.readyState = 1;
    }
    now += 180;
    player.tick();
    assert.equal(player.active, null, 'expired presentation MUST retire <=180ms even when next video has no firstFrame');
    const doneSecond = events.find((e) => e.presentation.id === 'p-second' && e.type === 'completed');
    assert.ok(doneSecond && doneSecond.metrics.overhold_ms <= 250);

    player.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.sessionStorage = prevSess;
  }
});

test('V19.2 engine performance: O(1) steady-state ticks across 43..600 media and bounded DOM nodes', async () => {
  const prevDoc = globalThis.document;
  const prevSess = globalThis.sessionStorage;
  const {doc, host} = createFakeDom();
  globalThis.document = doc;
  globalThis.sessionStorage = createMemStorage();

  try {
    let now = 1000;
    let statusCalls = 0;
    const items = Array.from({length: 600}, (_, i) => ({
      id: `m-${String(i).padStart(4, '0')}`,
      seq: i + 1,
      type: 'image',
      hidden: false,
      wallOnly: i % 30 === 0,
      featured: i % 30 === 0,
      src: `/media/m-${i}/wall_1920/1`,
    }));

    const player = new Slideshow(host, () => { statusCalls++; }, {
      clock: () => now,
      disableInterval: true,
      allowAnyId: true,
      photoSeconds: 6,
      cache: createFakeCache({warmIds: new Set(items.map((x) => x.id))}),
    });
    player.setMode('live');
    player.update(items, 10);
    // Let microtasks resolve image load for active + pending
    await Promise.resolve();
    await Promise.resolve();
    player.tick();
    await Promise.resolve();
    await Promise.resolve();
    player.tick();

    const computesBefore = player.scheduleComputeCount;
    const statusCallsBefore = statusCalls;
    // Run 100 steady ticks (5 seconds @ 20Hz while photo is playing and next is ready)
    for (let t = 0; t < 100; t++) {
      now += 50;
      player.tick();
    }
    const steadyComputes = player.scheduleComputeCount - computesBefore;
    const steadyStatusCalls = statusCalls - statusCallsBefore;
    assert.ok(steadyComputes <= 2, `Expected O(1) steady ticks (<=2 schedule recomputes), got ${steadyComputes}`);
    assert.equal(steadyStatusCalls, 0, `Expected ZERO redundant React status updates during steady playback, got ${steadyStatusCalls}`);
    assert.ok(host.children.length <= 2, `DOM layers must remain bounded <= 2, got ${host.children.length}`);

    // Run 40 full slide transitions -> DOM stays bounded <= 2 (no leak!)
    for (let s = 0; s < 40; s++) {
      now += 6100;
      player.tick();
      await Promise.resolve();
      await Promise.resolve();
      player.tick();
      assert.ok(host.children.length <= 2, `DOM leaked at slide ${s}: ${host.children.length}`);
    }

    player.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.sessionStorage = prevSess;
  }
});
