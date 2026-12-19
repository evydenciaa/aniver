import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Maximize, Smartphone} from 'lucide-react';
import {PartyBrand, Ornaments, formatEventTitle} from '../../design-system/PartyBrand.jsx';
import {QrSvg} from '../../design-system/QrSvg.jsx';
import {Slideshow} from '../../features/wall/engine/slideshow.js';
import {apiFetch} from '../api/client.js';
import {
  applyDelta,
  applySnapshot,
  connectRealtime,
  createCommandLedger,
  createHeartbeatTracker,
  createSeenPresentationsLedger,
  createStoreState,
  shouldAcceptWallCommand,
  toVisibleList,
} from '../store/media-store.js';

const PAIR_KEY = 'aniver_wall_session_v1';

function readPairedSession() {
  try {
    const raw = JSON.parse(localStorage.getItem(PAIR_KEY) || 'null');
    if (raw && typeof raw.session_token === 'string' && raw.session_token) return raw;
  } catch {}
  return null;
}

export default function WallPage() {
  const [manifest, setManifest] = useState(null);
  const [store, setStore] = useState(createStoreState);
  const [settings, setSettings] = useState({
    mode: 'live',
    paused: false,
    feature_interval: 10,
    photo_seconds: 6,
  });
  const [status, setStatus] = useState({cache: {}, current: null, presentation: null, featured: false});
  const [live, setLive] = useState(false);
  const [presentations, setPresentations] = useState([]);

  const stageRef = useRef(null);
  const hostRef = useRef(null);
  const playerRef = useRef(null);
  const watermarkRef = useRef(0);
  const initialLoadedRef = useRef(false);
  const presentationRevRef = useRef(0);
  const presSyncInFlightRef = useRef(false);
  const presSyncRerunRef = useRef(false);
  const hbTrackerRef = useRef(null);
  if (!hbTrackerRef.current) {
    hbTrackerRef.current = createHeartbeatTracker(typeof localStorage !== 'undefined' ? localStorage : null);
  }
  const cmdLedgerRef = useRef(null);
  if (!cmdLedgerRef.current) {
    cmdLedgerRef.current = createCommandLedger(typeof sessionStorage !== 'undefined' ? sessionStorage : null);
  }
  const seenPresRef = useRef(null);
  if (!seenPresRef.current) {
    seenPresRef.current = createSeenPresentationsLedger(typeof sessionStorage !== 'undefined' ? sessionStorage : null);
  }
  const syncInFlightRef = useRef(false);
  const syncRerunRef = useRef(false);
  const statusRef = useRef(status);
  const syncChangesRef = useRef(null);
  const syncPresentationsRef = useRef(null);
  const executeRemoteCommandRef = useRef(null);
  const handlePresentationEventRef = useRef(null);
  const pendingShowNowRef = useRef(null); // { mediaId, expiresAt }
  watermarkRef.current = store.watermark;
  statusRef.current = status;

  const wallItems = useMemo(() => {
    return toVisibleList(store).map((m) => ({
      ...m,
      src: m.wallSrc || m.src,
      wallOnly: Boolean(m.wallOnly || m.featured),
    }));
  }, [store]);

  const syncPresentations = useCallback(async () => {
    if (presSyncInFlightRef.current) {
      presSyncRerunRef.current = true;
      return;
    }
    presSyncInFlightRef.current = true;
    try {
      do {
        presSyncRerunRef.current = false;
        const res = await apiFetch('/api/public/wall/presentations');
        const nextRev = Number(res.presentation_rev) || 0;
        if (nextRev >= presentationRevRef.current) {
          presentationRevRef.current = nextRev;
          setPresentations(Array.isArray(res.items) ? res.items : []);
        }
      } while (presSyncRerunRef.current);
    } catch {} finally {
      presSyncInFlightRef.current = false;
    }
  }, []);

  syncPresentationsRef.current = syncPresentations;

  const handlePresentationEvent = useCallback(async ({type, presentation, playbackId, visibleMs}) => {
    if (!presentation?.id || !playbackId) return;
    const paired = readPairedSession();
    // Unpaired browsers NEVER globally consume or confirm presentations; record locally only on finish
    if (!paired?.session_token) {
      if (type !== 'started') {
        seenPresRef.current.mark(presentation.id);
      }
      return;
    }
    const endpoint = type === 'started'
      ? `/api/wall/presentations/${encodeURIComponent(presentation.id)}/started`
      : `/api/wall/presentations/${encodeURIComponent(presentation.id)}/completed`;
    const body = type === 'started'
      ? {playback_id: playbackId}
      : {playback_id: playbackId, visible_ms: Math.max(0, Math.round(Number(visibleMs) || 0)), exit_reason: type};

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${paired.session_token}`,
          },
          body: JSON.stringify(body),
        });
        if (resp.ok) {
          if (type !== 'started') {
            void syncPresentationsRef.current?.();
          }
          return;
        }
        if (resp.status >= 400 && resp.status < 500) return;
      } catch {}
      await new Promise((r) => setTimeout(r, 400));
    }
  }, []);

  handlePresentationEventRef.current = handlePresentationEvent;

  const loadState = useCallback(async () => {
    try {
      const [m, st] = await Promise.all([
        apiFetch('/api/public/manifest'),
        apiFetch('/api/public/wall/state'),
      ]);
      setManifest(m);
      if (st.settings) setSettings(st.settings);
      watermarkRef.current = Math.max(watermarkRef.current, Number(st.watermark) || 0);
      initialLoadedRef.current = true;
      playerRef.current?.seedExisting(st.items ?? []);
      setStore((prev) => applySnapshot(prev, st.items ?? [], st.watermark, {replace: true}));
      if (Array.isArray(st.presentations)) {
        presentationRevRef.current = Math.max(presentationRevRef.current, Number(st.presentation_rev) || 0);
        setPresentations(st.presentations);
      } else {
        void syncPresentations();
      }
    } catch {}
  }, [syncPresentations]);

  const syncChanges = useCallback(async () => {
    if (!initialLoadedRef.current) return;
    if (syncInFlightRef.current) {
      syncRerunRef.current = true;
      return;
    }
    syncInFlightRef.current = true;
    try {
      do {
        syncRerunRef.current = false;
        let after = watermarkRef.current;
        let loops = 0;
        while (loops < 10) {
          loops += 1;
          const res = await apiFetch(`/api/public/changes?audience=wall&after=${after}&limit=100`);
          if (res.resync_required) {
            await loadState();
            return;
          }
          const changes = res.changes ?? [];
          if (changes.length > 0) {
            setStore((prev) => {
              let next = prev;
              for (const c of changes) next = applyDelta(next, c, {fromRealtime: false});
              return {...next, watermark: Math.max(next.watermark, Number(res.watermark) || 0), needsGapSync: false};
            });
          }
          if (res.active_command) {
            void executeRemoteCommandRef.current?.(res.active_command);
          }
          if (Number(res.presentation_rev) > presentationRevRef.current) {
            void syncPresentationsRef.current?.();
          }
          after = Number(res.watermark) || after;
          watermarkRef.current = Math.max(watermarkRef.current, after);
          if (!res.has_more) break;
        }
      } while (syncRerunRef.current);
    } catch {} finally {
      syncInFlightRef.current = false;
    }
  }, [loadState]);

  syncChangesRef.current = syncChanges;

  const executeRemoteCommand = useCallback(async (cmd) => {
    const paired = readPairedSession();
    if (!shouldAcceptWallCommand(cmd, paired)) return;

    const ledger = cmdLedgerRef.current;
    const decision = ledger.begin(cmd.command_id);
    if (decision === 'skip') return;

    let applied = true;
    if (decision === 'execute') {
      try {
        if (cmd.action === 'pause') setSettings((s) => ({...s, paused: true}));
        else if (cmd.action === 'resume') setSettings((s) => ({...s, paused: false}));
        else if (cmd.action === 'skip') playerRef.current?.skipNow();
        else if (cmd.action === 'mode' && cmd.payload?.mode) setSettings((s) => ({...s, mode: cmd.payload.mode}));
        else if (cmd.action === 'clear_cache') await playerRef.current?.cache.clear();
        else if (cmd.action === 'show_now' && cmd.payload?.media_id) {
          const ok = Boolean(playerRef.current?.showNow?.(cmd.payload.media_id));
          if (!ok) {
            // Media may be freshly published and not yet in wallItems; sync and display as soon as it arrives.
            pendingShowNowRef.current = {mediaId: cmd.payload.media_id, expiresAt: Date.now() + 15000};
            void syncChangesRef.current?.();
            applied = true;
          } else {
            pendingShowNowRef.current = null;
            applied = true;
          }
        } else applied = false;
      } catch {
        applied = false;
      }
      ledger.finish(cmd.command_id, applied, false);
    } else {
      applied = ledger.statusOf(cmd.command_id)?.status === 'applied';
    }

    if (paired?.session_token) {
      try {
        const ackResp = await fetch(`/api/wall/commands/${encodeURIComponent(cmd.command_id)}/ack`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${paired.session_token}`,
          },
          body: JSON.stringify({status: applied ? 'acknowledged' : 'failed'}),
        });
        if (ackResp.ok) {
          ledger.markAcked(cmd.command_id);
        }
      } catch {}
    } else {
      ledger.markAcked(cmd.command_id);
    }
  }, []);

  executeRemoteCommandRef.current = executeRemoteCommand;

  useEffect(() => {
    void loadState();
  }, [loadState]);

  useEffect(() => {
    if (manifest?.event) {
      document.title = formatEventTitle(manifest.event, 'Telão ao Vivo');
      const honorees = (manifest.event.honorees ?? []).map((h) => h?.name).filter(Boolean);
      const label = honorees.length >= 2
        ? `${honorees[0]} & ${honorees[1]}`
        : (honorees[0] || manifest.event.title || '');
      playerRef.current?.setEventLabel?.(label);
    }
  }, [manifest?.event]);

  useEffect(() => {
    if (!hostRef.current) return;
    const p = new Slideshow(hostRef.current, setStatus, {
      checkpointKey: 'aniver-wall-live-checkpoint-v1',
      cacheScope: 'aniver-live-v1',
      allowAnyId: true,
      photoSeconds: settings.photo_seconds,
      onPresentationEvent: (ev) => void handlePresentationEventRef.current?.(ev),
    });
    playerRef.current = p;
    p.setMode(settings.mode || 'live');
    p.setPaused(Boolean(settings.paused));
    return () => {
      p.destroy();
      playerRef.current = null;
    };
  }, []);

  useEffect(() => {
    playerRef.current?.setPhotoSeconds(settings.photo_seconds || 6);
    playerRef.current?.setMode(settings.mode || 'live');
    playerRef.current?.setPaused(Boolean(settings.paused));
    playerRef.current?.update(wallItems, settings.feature_interval || 10, {enabled: settings.feature_enabled !== false, unit: settings.feature_unit || 'media'});
    const pendingShow = pendingShowNowRef.current;
    if (pendingShow) {
      if (Date.now() > pendingShow.expiresAt) {
        pendingShowNowRef.current = null;
      } else if (playerRef.current?.showNow?.(pendingShow.mediaId)) {
        pendingShowNowRef.current = null;
      }
    }
  }, [wallItems, settings]);

  useEffect(() => {
    const paired = readPairedSession();
    playerRef.current?.updatePresentations(presentations, {
      seenIds: paired ? new Set() : seenPresRef.current.values(),
    });
  }, [presentations]);

  useEffect(() => {
    if (!manifest?.realtime?.key || !manifest?.realtime?.channel) return;
    return connectRealtime({
      key: manifest.realtime.key,
      channel: manifest.realtime.channel,
      onStateChange: (connected) => {
        setLive(connected);
        if (connected) {
          void syncChanges();
          void syncPresentations();
        }
      },
      onMediaChange: (delta) => {
        setStore((prev) => {
          const next = applyDelta(prev, delta, {fromRealtime: true});
          if (next.needsGapSync) void syncChanges();
          return next;
        });
      },
      onWallSettings: (nextSettings) => {
        if (nextSettings) setSettings((s) => ({...s, ...nextSettings}));
      },
      onWallCommand: (cmd) => {
        void executeRemoteCommand(cmd);
      },
      onWallPresentations: () => {
        void syncPresentations();
      },
    });
  }, [manifest?.realtime?.key, manifest?.realtime?.channel, syncChanges, syncPresentations, executeRemoteCommand]);

  // Delta fallback polling + online/visibility resync
  useEffect(() => {
    const id = setInterval(() => {
      void syncChanges();
    }, live ? 10000 : 2000);
    const onVis = () => {
      if (document.visibilityState === 'visible') void syncChanges();
    };
    const onOnline = () => {
      void syncChanges();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', onOnline);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('online', onOnline);
    };
  }, [live, syncChanges]);

  // Paired official TV heartbeat loop (persistent monotonic seq + automatic 409 stale_seq resync)
  useEffect(() => {
    const sendBeat = async (paired, retried = false) => {
      const seq = hbTrackerRef.current.next(paired.session_id);
      const resp = await fetch('/api/wall/heartbeat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${paired.session_token}`,
        },
        body: JSON.stringify({
          heartbeat_seq: seq,
          current_media_id: statusRef.current?.current ?? null,
          metrics: {
            cache_entries: statusRef.current?.cache?.entries ?? 0,
            cache_bytes: statusRef.current?.cache?.bytes ?? 0,
            skips: statusRef.current?.skips ?? 0,
          },
        }),
      });
      if (resp.ok) {
        const j = await resp.json();
        if (j.settings) setSettings((s) => ({...s, ...j.settings}));
        for (const cmd of j.commands ?? []) {
          await executeRemoteCommand(cmd);
        }
        return;
      }
      if (resp.status === 409) {
        let j = null;
        try { j = await resp.json(); } catch {}
        if (j?.reason === 'session_replaced') {
          try { localStorage.removeItem(PAIR_KEY); } catch {}
          hbTrackerRef.current.clear();
          return;
        }
        if (!retried && j?.reason === 'stale_seq' && Number.isFinite(Number(j.current_heartbeat_seq))) {
          hbTrackerRef.current.fastForward(paired.session_id, Number(j.current_heartbeat_seq));
          await sendBeat(paired, true);
        }
      }
    };

    const tick = async () => {
      const paired = readPairedSession();
      if (!paired) return;
      try {
        await sendBeat(paired, false);
      } catch {}
    };
    void tick();
    const id = setInterval(tick, 15000);
    return () => clearInterval(id);
  }, [executeRemoteCommand]);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      stageRef.current?.requestFullscreen?.().catch(() => {});
    }
  };

  const mode = settings.mode || 'live';
  const activePresentation = mode === 'live' ? (status.presentation || null) : null;
  const currentItem = !activePresentation ? (wallItems.find((x) => x.id === status.current && !x.hidden) || null) : null;
  const showMedia = mode === 'live' && Boolean(currentItem || activePresentation);
  const isPresentation = Boolean(activePresentation);
  const isExclusive = Boolean(showMedia && !isPresentation && currentItem?.wallOnly);
  const eventInfo = manifest?.event ?? {title: 'Nossa celebração', honorees: []};
  const wallShowDate = eventInfo?.presentation?.wallShowDate !== false;
  const wallShowVenue = Boolean(eventInfo?.presentation?.wallShowVenue);
  const wallShowQr = manifest?.access_mode === 'public_link' && eventInfo?.presentation?.wallShowQr !== false;
  const galleryUrl = typeof window !== 'undefined' ? `${window.location.origin}/` : '';
  const galleryHost = typeof window !== 'undefined' ? window.location.host : '';
  const idleHeading = mode === 'ended'
    ? (eventInfo?.copy?.ended || 'Obrigado por celebrar com a gente!')
    : (eventInfo?.copy?.waiting || 'Os melhores momentos estão chegando.');
  const idleSub = mode === 'ended'
    ? 'Memórias para sempre'
    : (eventInfo?.copy?.invitationNote || 'Será uma alegria celebrar com você!');

  // Public /tela route: strictly read-only, zero admin/demo controls.
  return (
    <main className="wall-live-page" data-theme="royal-duo">
      <div className="wall-stage wall-live-stage" ref={stageRef}>
        <div className={'wall-canvas' + (showMedia ? ' is-playing' : '') + (isExclusive ? ' is-exclusive-slide' : '') + (isPresentation ? ' is-presentation-slide' : '')}>
          {!isExclusive && <Ornaments />}
          {showMedia && !isExclusive && !isPresentation && (
            <>
              <div className="wall-side-accent left" aria-hidden="true" />
              <div className="wall-side-accent right" aria-hidden="true" />
            </>
          )}
          <div ref={hostRef} className={'wall-buffer ' + (mode === 'live' ? '' : 'wall-buffer-off')} aria-label="Reprodução ao vivo" />
          {!showMedia && (
            <div className={'wall-idle wall-idle-overlay wall-idle-structured' + (wallShowQr && galleryUrl ? ' has-qr' : '')}>
              <div className="wall-idle-main">
                <PartyBrand
                  event={eventInfo}
                  variant="wall-hero"
                  showDate={wallShowDate}
                  showTime={Boolean(eventInfo?.presentation?.showTime)}
                  showVenue={wallShowVenue}
                />
                <h1>{idleHeading}</h1>
                <p>{idleSub}</p>
              </div>
              {wallShowQr && galleryUrl && (
                <aside className="wall-qr-card" data-testid="wall-qr-card" aria-label="QR Code da galeria ao vivo">
                  <QrSvg value={galleryUrl} size={184} label="Escaneie para abrir a galeria de fotos ao vivo" />
                  <div className="wall-qr-caption">
                    <strong><Smartphone size={14} /> Galeria no celular</strong>
                    <span>Aponte a câmera para ver e baixar as fotos</span>
                    {galleryHost && <small>{galleryHost}</small>}
                  </div>
                </aside>
              )}
            </div>
          )}
          {showMedia && !isExclusive && !isPresentation && (
            <div className="wall-live-ribbon-wrap" aria-hidden="true">
              <span className="wall-ribbon-wing" />
              <div className="wall-live-ribbon" data-testid="wall-live-ribbon">
                <PartyBrand event={eventInfo} compact />
              </div>
              <span className="wall-ribbon-wing" />
            </div>
          )}
          <button type="button" className="wall-fs-btn" aria-label="Tela cheia" onClick={toggleFullscreen}>
            <Maximize size={18} />
          </button>
        </div>
      </div>
    </main>
  );
}

