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
    const tombVer = tombstones.get(item.id) ?? -1;
    // Never allow stale history or snapshot response to resurrect a tombstoned item
    if (tombVer >= ver) continue;
    const cur = byId.get(item.id);
    if (!cur || (Number(cur.version) || 0) <= ver) {
      byId.set(item.id, item);
    }
  }
  return {
    byId,
    tombstones,
    watermark: Math.max(state.watermark, Number(watermark) || 0),
    needsGapSync: false,
  };
}

export function applyDelta(state, delta, {fromRealtime = false} = {}) {
  if (!delta || typeof delta.public_id !== 'string') return state;
  const seq = Number(delta.change_sequence) || 0;
  const ver = Number(delta.public_version) || 0;
  const id = delta.public_id;

  // Detect sequence gap on realtime push: do NOT advance watermark over gap
  if (fromRealtime && seq > state.watermark + 1) {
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
    const prevTomb = tombstones.get(id) ?? -1;
    if (ver > prevTomb) {
      const existing = byId.get(id);
      if (!existing || (Number(existing.version) || 0) <= ver) {
        byId.set(id, delta.media);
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
export function connectRealtime({key, channel, onMediaChange, onWallSettings, onWallCommand, onStateChange}) {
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
        onStateChange?.(true);
        clearInterval(pingTimer);
        pingTimer = setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({event: 'pusher:ping', data: {}}));
          }
        }, 25000);
      } else if (event === 'media.changed') {
        onMediaChange?.(data);
      } else if (event === 'wall.settings') {
        onWallSettings?.(data);
      } else if (event === 'wall.command') {
        onWallCommand?.(data);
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
