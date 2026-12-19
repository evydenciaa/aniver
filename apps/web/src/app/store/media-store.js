// Normalized production media store: ID+version merge, tombstones, contiguous watermark,
// gap detection, Reverb WebSocket subscription, and HTTP delta polling fallback.

export function createStoreState() {
  return {
    byId: new Map(),
    tombstones: new Map(), // id -> version
    watermark: 0,
    needsGapSync: false,
  };
}

export function applySnapshot(state, items, watermark, {replace = false} = {}) {
  const byId = replace ? new Map() : new Map(state.byId);
  const tombstones = new Map(state.tombstones);
  for (const item of items ?? []) {
    if (!item || typeof item.id !== 'string') continue;
    const ver = Number(item.version) || 0;
    if (item.hidden) {
      const prevTomb = tombstones.get(item.id) ?? -1;
      if (ver >= prevTomb) tombstones.set(item.id, ver);
      byId.delete(item.id);
      continue;
    }
    const tombVer = tombstones.get(item.id) ?? -1;
    // Never allow stale history or snapshot response to resurrect a tombstoned item
    if (tombVer >= ver) continue;
    const cur = byId.get(item.id);
    if (!cur || (Number(cur.version) || 0) <= ver) {
      byId.set(item.id, item);
    }
  }
  const snapWm = Number(watermark) || 0;
  return {
    byId,
    tombstones,
    // CRITICAL: pagination append (replace=false) MUST NOT advance an established watermark over unseen deltas!
    // Full replace (replace=true) adopts the exact snapshot watermark so deltas > snapWm are never skipped.
    watermark: replace ? snapWm : (state.watermark === 0 ? snapWm : state.watermark),
    needsGapSync: replace ? false : state.needsGapSync,
  };
}

// The realtime channel is shared with the public wall. A wall-only upsert is a gallery tombstone.
export function galleryDelta(delta) {
  return delta?.operation === 'upsert' && (delta.media?.wallOnly || delta.media?.featured)
    ? {...delta, operation: 'remove', media: null} : delta;
}

export function applyDelta(state, delta, {fromRealtime = false} = {}) {
  if (!delta || typeof delta.public_id !== 'string') return state;
  const seq = Number(delta.change_sequence) || 0;
  const ver = Number(delta.public_version) || 0;
  const id = delta.public_id;

  const isGap = fromRealtime && seq > state.watermark + 1;

  // Detect sequence gap on realtime push: do NOT advance watermark over gap,
  // EXCEPT always apply 'remove' (hide) immediately so revoked media disappears in 0ms!
  if (isGap) {
    if (delta.operation === 'remove') {
      const byId = new Map(state.byId);
      const tombstones = new Map(state.tombstones);
      const prevTomb = tombstones.get(id) ?? -1;
      if (ver >= prevTomb) {
        tombstones.set(id, ver);
      }
      const existing = byId.get(id);
      if (existing && (Number(existing.version) || 0) <= ver) {
        byId.delete(id);
      }
      return {...state, byId, tombstones, needsGapSync: true};
    }
    return {...state, needsGapSync: true};
  }

  const byId = new Map(state.byId);
  const tombstones = new Map(state.tombstones);

  if (delta.operation === 'remove') {
    const prevTomb = tombstones.get(id) ?? -1;
    if (ver >= prevTomb) {
      tombstones.set(id, ver);
    }
    const existing = byId.get(id);
    if (existing && (Number(existing.version) || 0) <= ver) {
      byId.delete(id);
    }
  } else if (delta.operation === 'upsert' && delta.media) {
    if (delta.media.hidden) {
      const prevTomb = tombstones.get(id) ?? -1;
      if (ver >= prevTomb) tombstones.set(id, ver);
      byId.delete(id);
    } else {
      const prevTomb = tombstones.get(id) ?? -1;
      if (ver > prevTomb) {
        const existing = byId.get(id);
        if (!existing || (Number(existing.version) || 0) <= ver) {
          byId.set(id, delta.media);
        }
      }
    }
  }

  const nextWatermark = seq === state.watermark + 1 || (!fromRealtime && seq > state.watermark)
    ? seq
    : state.watermark;

  return {
    byId,
    tombstones,
    watermark: nextWatermark,
    needsGapSync: state.needsGapSync,
  };
}

export function toVisibleList(state) {
  return [...state.byId.values()]
    .filter((m) => !m.hidden)
    .sort((a, b) => (b.seq - a.seq) || a.id.localeCompare(b.id));
}

/**
 * Lightweight native WebSocket client speaking Laravel Reverb / Pusher protocol 7.
 * Zero third-party WebSocket SDK dependencies.
 */
export function connectRealtime({key, channel, onMediaChange, onWallSettings, onWallCommand, onWallPresentations, onStateChange}) {
  if (!key || !channel || typeof WebSocket === 'undefined') {
    onStateChange?.(false);
    return () => {};
  }

  let closed = false;
  let ws = null;
  let retryMs = 1000;
  let reconnectTimer = null;
  let pingTimer = null;

  function scheduleReconnect() {
    if (closed) return;
    onStateChange?.(false);
    const delay = Math.min(15000, retryMs) + Math.floor(Math.random() * 500);
    retryMs = Math.min(15000, retryMs * 1.7);
    reconnectTimer = setTimeout(open, delay);
  }

  function open() {
    if (closed) return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${location.host}/app/${encodeURIComponent(key)}?protocol=7&client=aniver-web&version=1.0&flash=false`;
    try {
      ws = new WebSocket(url);
    } catch {
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      retryMs = 1000;
    };

    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      const event = msg?.event;
      const data = typeof msg?.data === 'string' ? (() => { try { return JSON.parse(msg.data); } catch { return msg.data; } })() : msg?.data;

      if (event === 'pusher:connection_established') {
        ws?.send(JSON.stringify({event: 'pusher:subscribe', data: {channel}}));
        clearInterval(pingTimer);
        pingTimer = setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({event: 'pusher:ping', data: {}}));
          }
        }, 25000);
      } else if (event === 'pusher_internal:subscription_succeeded' || event === 'pusher:subscription_succeeded') {
        onStateChange?.(true);
      } else if (event === 'media.changed') {
        onMediaChange?.(data);
      } else if (event === 'wall.settings') {
        onWallSettings?.(data);
      } else if (event === 'wall.command') {
        onWallCommand?.(data);
      } else if (event === 'wall.presentations') {
        onWallPresentations?.(data);
      }
    };

    ws.onclose = () => {
      clearInterval(pingTimer);
      scheduleReconnect();
    };

    ws.onerror = () => {
      try { ws?.close(); } catch {}
    };
  }

  open();

  return () => {
    closed = true;
    clearTimeout(reconnectTimer);
    clearInterval(pingTimer);
    try { ws?.close(); } catch {}
  };
}

/**
 * Bounded command_id deduplication ledger for official wall sessions.
 * Ensures side-effecting commands (skip, clear_cache, show_now, pause, resume, mode)
 * execute at most once even when delivered concurrently via WebSocket and heartbeat polling.
 */
export function createCommandLedger(storage = null, storageKey = 'aniver_wall_cmds_v1', maxEntries = 100) {
  const entries = new Map();

  const load = () => {
    if (!storage) return;
    try {
      const raw = JSON.parse(storage.getItem(storageKey) || '[]');
      if (Array.isArray(raw)) {
        for (const [id, rec] of raw) {
          if (typeof id === 'string' && rec && typeof rec === 'object') {
            entries.set(id, {
              status: rec.status === 'failed' ? 'failed' : 'applied',
              acked: Boolean(rec.acked),
              ts: Number(rec.ts) || Date.now(),
            });
          }
        }
      }
    } catch {}
  };

  const persist = () => {
    if (!storage) return;
    try {
      while (entries.size > maxEntries) {
        const oldestKey = entries.keys().next().value;
        entries.delete(oldestKey);
      }
      const serializable = [...entries.entries()].filter(([, v]) => v.status !== 'in_flight');
      storage.setItem(storageKey, JSON.stringify(serializable));
    } catch {}
  };

  load();

  return {
    begin(commandId) {
      if (typeof commandId !== 'string' || commandId === '') return 'skip';
      const cur = entries.get(commandId);
      if (!cur) {
        entries.set(commandId, {status: 'in_flight', acked: false, ts: Date.now()});
        return 'execute';
      }
      if (cur.status === 'in_flight') return 'skip';
      if (!cur.acked) return 'ack_only';
      return 'skip';
    },
    finish(commandId, applied, acked = false) {
      if (typeof commandId !== 'string' || commandId === '') return;
      entries.set(commandId, {
        status: applied ? 'applied' : 'failed',
        acked: Boolean(acked),
        ts: Date.now(),
      });
      persist();
    },
    markAcked(commandId) {
      const cur = entries.get(commandId);
      if (cur) {
        entries.set(commandId, {...cur, acked: true, ts: Date.now()});
        persist();
      }
    },
    statusOf(commandId) {
      return entries.get(commandId) ?? null;
    },
  };
}

/**
 * Persistent monotonic heartbeat sequence tracker per wall session_id.
 * Survives TV browser reloads without tripping 409 stale_heartbeat_or_session.
 */
export function createHeartbeatTracker(storage = null, storageKey = 'aniver_wall_hb_seq_v1') {
  const readRecord = () => {
    if (!storage) return null;
    try {
      const raw = JSON.parse(storage.getItem(storageKey) || 'null');
      if (raw && Number.isFinite(Number(raw.session_id)) && Number.isFinite(Number(raw.seq))) {
        return {session_id: Number(raw.session_id), seq: Math.max(0, Math.floor(Number(raw.seq)))};
      }
    } catch {}
    return null;
  };

  const writeRecord = (sessionId, seq) => {
    if (!storage) return;
    try {
      storage.setItem(storageKey, JSON.stringify({session_id: Number(sessionId), seq: Math.max(0, Math.floor(Number(seq)))}));
    } catch {}
  };

  let memSessionId = null;
  let memSeq = 0;

  return {
    next(sessionId) {
      const sid = Number(sessionId) || 0;
      if (memSessionId !== sid) {
        const saved = readRecord();
        memSessionId = sid;
        memSeq = saved && saved.session_id === sid ? saved.seq : 0;
      }
      memSeq += 1;
      writeRecord(sid, memSeq);
      return memSeq;
    },
    fastForward(sessionId, serverSeq) {
      const sid = Number(sessionId) || 0;
      const target = Math.max(0, Math.floor(Number(serverSeq) || 0));
      if (memSessionId !== sid) {
        memSessionId = sid;
        memSeq = target;
      } else {
        memSeq = Math.max(memSeq, target);
      }
      writeRecord(sid, memSeq);
      return memSeq;
    },
    clear() {
      memSessionId = null;
      memSeq = 0;
      try { storage?.removeItem(storageKey); } catch {}
    },
  };
}

/**
 * Determine whether a /tela client should execute a server-issued wall.command.
 * Global live commands (show_now, skip, pause, resume, mode with expected_session_id == null)
 * execute on every connected /tela screen immediately (even without manual TV pairing).
 * Targeted commands (expected_session_id set) and clear_cache strictly require a matching paired session.
 */
export function shouldAcceptWallCommand(cmd, paired) {
  if (!cmd || typeof cmd.command_id !== 'string' || !cmd.command_id || typeof cmd.action !== 'string') {
    return false;
  }
  const requiresPairing = Boolean(cmd.expected_session_id) || cmd.action === 'clear_cache';
  if (requiresPairing) {
    if (!paired) return false;
    if (cmd.player_id && cmd.player_id !== paired.player_id) return false;
    if (cmd.expected_session_id && Number(cmd.expected_session_id) !== Number(paired.session_id)) return false;
    return true;
  }
  if (paired && cmd.player_id && cmd.player_id !== paired.player_id) {
    return false;
  }
  return true;
}

/**
 * Local bounded seen-presentation ledger for UNPAIRED /tela browsers.
 * Ensures unpaired screens display each queued presentation once locally without mutating server state.
 */
export function createSeenPresentationsLedger(storage = null, storageKey = 'aniver_wall_seen_pres_v1', maxEntries = 200) {
  const seen = new Set();
  if (storage) {
    try {
      const raw = JSON.parse(storage.getItem(storageKey) || '[]');
      if (Array.isArray(raw)) {
        for (const id of raw) {
          if (typeof id === 'string' && id) seen.add(id);
        }
      }
    } catch {}
  }

  const persist = () => {
    if (!storage) return;
    try {
      while (seen.size > maxEntries) {
        const oldest = seen.values().next().value;
        seen.delete(oldest);
      }
      storage.setItem(storageKey, JSON.stringify([...seen]));
    } catch {}
  };

  return {
    has(id) {
      return typeof id === 'string' && seen.has(id);
    },
    mark(id) {
      if (typeof id !== 'string' || !id) return;
      seen.add(id);
      persist();
    },
    values() {
      return new Set(seen);
    },
  };
}

/**
 * Persistent one-shot presentation ledger for the PAIRED official TV (`localStorage`-backed).
 * Complementary to PostgreSQL authoritative state:
 * - Prevents replays across page refresh, browser close/reopen, and temporary network outages.
 * - Coordinates multiple tabs in the same TV browser via storage claims (tabId + expiry).
 * - Recovers any presentation left `in_progress` when the TV reloads mid-slide, enqueueing an
 *   `interrupted` confirmation to the server instead of replaying it.
 * - Retries pending `/completed` confirmations durably until acknowledged by the server.
 */
export function createOfficialPresentationLedger(
  storage = null,
  storageKey = 'aniver_wall_official_pres_v2',
  maxFinished = 300,
) {
  const empty = () => ({
    finished: [], // string[] (bounded FIFO)
    active: {}, // { [presentationId]: { playbackId, sessionId, startedAt, tabId, durationSeconds } }
    claims: {}, // { [presentationId]: { tabId, expiresAt } }
    pending: [], // Array<{ presentationId, playbackId, sessionId, exitReason, reason, visibleMs, metrics, enqueuedAt }>
  });

  const read = () => {
    if (!storage) return empty();
    try {
      const raw = JSON.parse(storage.getItem(storageKey) || 'null');
      if (!raw || typeof raw !== 'object') return empty();
      return {
        finished: Array.isArray(raw.finished) ? raw.finished.filter((x) => typeof x === 'string' && x) : [],
        active: raw.active && typeof raw.active === 'object' ? raw.active : {},
        claims: raw.claims && typeof raw.claims === 'object' ? raw.claims : {},
        pending: Array.isArray(raw.pending) ? raw.pending.filter((x) => x && typeof x.presentationId === 'string') : [],
      };
    } catch {
      return empty();
    }
  };

  let memState = read();

  const syncFromStorage = () => {
    if (storage) memState = read();
    return memState;
  };

  const write = (st) => {
    while (st.finished.length > maxFinished) st.finished.shift();
    if (st.pending.length > 100) st.pending = st.pending.slice(-100);
    memState = st;
    if (!storage) return;
    try {
      storage.setItem(storageKey, JSON.stringify(st));
    } catch {}
  };

  return {
    seenIds() {
      const st = syncFromStorage();
      const set = new Set(st.finished);
      for (const pid of Object.keys(st.active)) set.add(pid);
      for (const rec of st.pending) set.add(rec.presentationId);
      return set;
    },
    isFinished(presentationId) {
      const st = syncFromStorage();
      return st.finished.includes(presentationId);
    },
    claimTab(presentationId, tabId, nowMs = Date.now(), ttlMs = 15000) {
      if (!presentationId || !tabId) return false;
      const st = syncFromStorage();
      if (st.finished.includes(presentationId)) return false;
      const activeRec = st.active[presentationId];
      if (activeRec && activeRec.tabId && activeRec.tabId !== tabId) return false;
      const existing = st.claims[presentationId];
      if (existing && existing.tabId !== tabId && Number(existing.expiresAt) > nowMs) {
        return false;
      }
      st.claims[presentationId] = {tabId, expiresAt: nowMs + ttlMs};
      write(st);
      // Verify claim stuck after write (best-effort fallback when Web Locks are unavailable)
      const verify = syncFromStorage();
      return verify.claims[presentationId]?.tabId === tabId;
    },
    /**
     * Atomic cross-tab claim: serializes the read-modify-write through the Web Locks API so that when
     * two tabs promote the same notice at the same instant EXACTLY ONE wins (never both, never neither).
     * Falls back to best-effort claimTab() when navigator.locks is unavailable.
     */
    async claimTabAtomic(presentationId, tabId, nowMs = Date.now(), ttlMs = 15000) {
      const locks = typeof navigator !== 'undefined' ? navigator.locks : null;
      if (locks && typeof locks.request === 'function') {
        try {
          return await locks.request('aniver-official-pres-ledger', () => this.claimTab(presentationId, tabId, nowMs, ttlMs));
        } catch {
          // fall through to best-effort claim
        }
      }
      return this.claimTab(presentationId, tabId, nowMs, ttlMs);
    },
    /** Current non-expired claim/active owner tab for a presentation (or null). */
    claimOwner(presentationId, nowMs = Date.now()) {
      const st = syncFromStorage();
      const activeRec = st.active[presentationId];
      if (activeRec && activeRec.tabId) return activeRec.tabId;
      const claim = st.claims[presentationId];
      if (claim && Number(claim.expiresAt) > nowMs) return claim.tabId;
      return null;
    },
    releaseTab(presentationId, tabId) {
      if (!presentationId) return;
      const st = syncFromStorage();
      if (st.claims[presentationId] && (!tabId || st.claims[presentationId].tabId === tabId)) {
        delete st.claims[presentationId];
        write(st);
      }
    },
    recordStarted({presentationId, playbackId, sessionId, tabId, durationSeconds = 30, nowMs = Date.now()}) {
      if (!presentationId || !playbackId) return;
      const st = syncFromStorage();
      st.active[presentationId] = {
        playbackId,
        sessionId: Number(sessionId) || 0,
        tabId: tabId || '',
        durationSeconds: Number(durationSeconds) || 30,
        startedAt: nowMs,
      };
      write(st);
    },
    markFinished(presentationId) {
      if (!presentationId) return;
      const st = syncFromStorage();
      delete st.active[presentationId];
      delete st.claims[presentationId];
      if (!st.finished.includes(presentationId)) {
        st.finished.push(presentationId);
      }
      write(st);
    },
    enqueueConfirmation({
      presentationId,
      playbackId,
      sessionId,
      exitReason = 'completed',
      reason = null,
      visibleMs = 0,
      metrics = null,
      nowMs = Date.now(),
    }) {
      if (!presentationId || !playbackId) return;
      const st = syncFromStorage();
      delete st.active[presentationId];
      delete st.claims[presentationId];
      if (!st.finished.includes(presentationId)) {
        st.finished.push(presentationId);
      }
      const already = st.pending.some((p) => p.presentationId === presentationId && p.playbackId === playbackId);
      if (!already) {
        st.pending.push({
          presentationId,
          playbackId,
          sessionId: Number(sessionId) || 0,
          exitReason,
          reason,
          visibleMs: Math.max(0, Math.round(Number(visibleMs) || 0)),
          metrics: metrics && typeof metrics === 'object' ? metrics : null,
          enqueuedAt: nowMs,
        });
      }
      write(st);
    },
    pendingConfirmations() {
      return [...syncFromStorage().pending];
    },
    ackConfirmation(presentationId, playbackId) {
      const st = syncFromStorage();
      const next = st.pending.filter((p) => !(p.presentationId === presentationId && p.playbackId === playbackId));
      if (next.length !== st.pending.length) {
        st.pending = next;
        write(st);
      }
    },
    /**
     * On TV boot / page reload: any presentation left in `active` for this session was interrupted
     * mid-playback by refresh or browser crash. Mark it finished locally and enqueue an `interrupted`
     * server confirmation so it NEVER replays automatically.
     */
    recoverInterruptedOnBoot(sessionId, currentTabId = '', nowMs = Date.now()) {
      const st = syncFromStorage();
      const recovered = [];
      for (const [presentationId, rec] of Object.entries(st.active)) {
        if (!rec || (currentTabId && rec.tabId === currentTabId)) continue;
        // If another live tab currently holds an active non-expired claim, do not interrupt its slide!
        const claim = st.claims[presentationId];
        if (claim && claim.tabId !== currentTabId && Number(claim.expiresAt) > nowMs && rec.tabId === claim.tabId) {
          // Still treat reload of the same browser cleanly when claim is expired or missing
          if (nowMs - Number(rec.startedAt || 0) < Math.max(15000, (Number(rec.durationSeconds) || 30) * 1000)) {
            continue;
          }
        }
        const elapsed = Math.max(0, Math.min((Number(rec.durationSeconds) || 30) * 1000, nowMs - Number(rec.startedAt || nowMs)));
        delete st.active[presentationId];
        delete st.claims[presentationId];
        if (!st.finished.includes(presentationId)) st.finished.push(presentationId);
        const item = {
          presentationId,
          playbackId: rec.playbackId,
          sessionId: Number(rec.sessionId || sessionId) || 0,
          exitReason: 'interrupted',
          reason: 'tv_reloaded_mid_playback',
          visibleMs: Math.round(elapsed),
          metrics: null,
          enqueuedAt: nowMs,
        };
        if (!st.pending.some((p) => p.presentationId === presentationId && p.playbackId === rec.playbackId)) {
          st.pending.push(item);
        }
        recovered.push(item);
      }
      if (recovered.length > 0) write(st);
      return recovered;
    },
  };
}

