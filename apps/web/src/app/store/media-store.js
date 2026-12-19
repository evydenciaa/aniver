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

