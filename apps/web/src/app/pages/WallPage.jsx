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
  createOfficialPresentationLedger,
  createStoreState,
  shouldAcceptWallCommand,
  toVisibleList,
} from '../store/media-store.js';

const PAIR_KEY = 'aniver_wall_session_v1';
const TAB_ID = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
  ? crypto.randomUUID()
  : 'tab-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);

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
  const [presentationsState, setPresentationsState] = useState({
    items: [],
    displaying: [],
    displayOptions: {showTimer: false, showProgress: false},
  });

  const stageRef = useRef(null);
  const hostRef = useRef(null);
  const playerRef = useRef(null);
  const watermarkRef = useRef(0);
  const initialLoadedRef = useRef(false);
  const presentationRevRef = useRef(0);
  const presSyncInFlightRef = useRef(false);
  const presSyncRerunRef = useRef(false);
  const flushInFlightRef = useRef(false);
  const bcRef = useRef(null);
  const hbTrackerRef = useRef(null);
  if (!hbTrackerRef.current) {
    hbTrackerRef.current = createHeartbeatTracker(typeof localStorage !== 'undefined' ? localStorage : null);
  }
  const cmdLedgerRef = useRef(null);
  if (!cmdLedgerRef.current) {
    cmdLedgerRef.current = createCommandLedger(typeof sessionStorage !== 'undefined' ? sessionStorage : null);
  }
  const officialLedgerRef = useRef(null);
  if (!officialLedgerRef.current) {
    officialLedgerRef.current = createOfficialPresentationLedger(typeof localStorage !== 'undefined' ? localStorage : null);
  }
  const syncInFlightRef = useRef(false);
  const syncRerunRef = useRef(false);
  const statusRef = useRef(status);
  const syncChangesRef = useRef(null);
  const syncPresentationsRef = useRef(null);
  const flushConfirmationsRef = useRef(null);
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

  const flushPendingConfirmations = useCallback(async () => {
    if (flushInFlightRef.current) return;
    const paired = readPairedSession();
    if (!paired?.session_token) return;
    const queue = officialLedgerRef.current.pendingConfirmations();
    if (queue.length === 0) return;

    flushInFlightRef.current = true;
    try {
      for (const rec of queue) {
        const endpoint = `/api/wall/presentations/${encodeURIComponent(rec.presentationId)}/completed`;
        const body = {
          playback_id: rec.playbackId,
          visible_ms: rec.visibleMs,
          exit_reason: rec.exitReason || 'completed',
          ...(rec.reason ? {reason: rec.reason} : {}),
          ...(rec.metrics ? {metrics: rec.metrics} : {}),
        };
        try {
          const resp = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${paired.session_token}`,
            },
            body: JSON.stringify(body),
          });
          if (resp.ok || resp.status === 404 || resp.status === 409) {
            officialLedgerRef.current.ackConfirmation(rec.presentationId, rec.playbackId);
            void syncPresentationsRef.current?.();
          } else if (resp.status === 401) {
            break;
          }
        } catch {
          // Network offline; keep durably in localStorage pending queue for next online/reconnect/heartbeat
          break;
        }
      }
    } finally {
      flushInFlightRef.current = false;
    }
  }, []);

  flushConfirmationsRef.current = flushPendingConfirmations;

  const syncPresentations = useCallback(async () => {
    const paired = readPairedSession();
    if (!paired?.session_token) {
      // Unpaired /tela screens run media-only public slideshow and never consume one-shot presentations
      setPresentationsState((prev) => (prev.items.length || prev.displaying.length ? {...prev, items: [], displaying: []} : prev));
      return;
    }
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
          const opts = res.display_options ?? {};
          setPresentationsState({
            items: Array.isArray(res.items) ? res.items : [],
            displaying: Array.isArray(res.displaying) ? res.displaying : [],
            displayOptions: {
              showTimer: Boolean(opts.show_timer),
              showProgress: Boolean(opts.show_progress),
            },
          });
        }
      } while (presSyncRerunRef.current);
    } catch {} finally {
      presSyncInFlightRef.current = false;
    }
  }, []);

  syncPresentationsRef.current = syncPresentations;

  const handlePresentationEvent = useCallback(async ({type, reason, presentation, playbackId, visibleMs, metrics}) => {
    if (!presentation?.id || !playbackId) return;
    const paired = readPairedSession();
    // Strictly paired official TV only: unpaired screens never mutate presentation state
    if (!paired?.session_token) {
      playerRef.current?.cancelActivePresentation?.(presentation.id);
      return;
    }

    const ledger = officialLedgerRef.current;

    if (type === 'started') {
      // Multi-tab guard in the same TV browser: only one tab may claim & display each presentation ID.
      // Claim is serialized via Web Locks so simultaneous promotion yields exactly ONE winner.
      if (!(await ledger.claimTabAtomic(presentation.id, TAB_ID))) {
        playerRef.current?.cancelActivePresentation?.(presentation.id);
        return;
      }
      ledger.recordStarted({
        presentationId: presentation.id,
        playbackId,
        sessionId: paired.session_id,
        tabId: TAB_ID,
        durationSeconds: presentation.durationSeconds,
      });
      try {
        bcRef.current?.postMessage({kind: 'pres_claim', presentationId: presentation.id, tabId: TAB_ID});
      } catch {}

      const endpoint = `/api/wall/presentations/${encodeURIComponent(presentation.id)}/started`;
      const body = {
        playback_id: playbackId,
        ...(metrics ? {metrics} : {}),
      };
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
            const j = await resp.json().catch(() => null);
            if (j && j.accepted === false) {
              ledger.markFinished(presentation.id);
              playerRef.current?.cancelActivePresentation?.(presentation.id);
              void syncPresentationsRef.current?.();
            }
            return;
          }
          if (resp.status === 409 || resp.status === 404) {
            // Another official session or tab owns/terminated this notice -> stop locally immediately!
            ledger.markFinished(presentation.id);
            playerRef.current?.cancelActivePresentation?.(presentation.id);
            void syncPresentationsRef.current?.();
            return;
          }
          if (resp.status >= 400 && resp.status < 500) return;
        } catch {}
        await new Promise((r) => setTimeout(r, 350));
      }
      return;
    }

    // Terminal playback event (completed, skipped, interrupted, failed):
    // Persist durably in localStorage BEFORE network POST so refresh or transient network outage NEVER loses confirmation!
    ledger.enqueueConfirmation({
      presentationId: presentation.id,
      playbackId,
      sessionId: paired.session_id,
      exitReason: type,
      reason: reason || null,
      visibleMs: Math.max(0, Math.round(Number(visibleMs) || 0)),
      metrics: metrics || null,
    });
    try {
      bcRef.current?.postMessage({kind: 'pres_finished', presentationId: presentation.id, tabId: TAB_ID});
    } catch {}
    await flushConfirmationsRef.current?.();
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

      const paired = readPairedSession();
      if (paired?.session_token) {
        const showTimer = Boolean(m?.event?.presentation?.wallPresentationShowTimer);
        const showProgress = Boolean(m?.event?.presentation?.wallPresentationShowProgress);
        if (Array.isArray(st.presentations)) {
          presentationRevRef.current = Math.max(presentationRevRef.current, Number(st.presentation_rev) || 0);
          setPresentationsState({
            items: st.presentations,
            displaying: Array.isArray(st.displaying_presentations) ? st.displaying_presentations : [],
            displayOptions: {showTimer, showProgress},
          });
        } else {
          void syncPresentations();
        }
        void flushConfirmationsRef.current?.();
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

  // Recover any mid-playback presentation left interrupted by reload/crash + coordinate sibling tabs
  useEffect(() => {
    const paired = readPairedSession();
    if (paired?.session_token) {
      officialLedgerRef.current.recoverInterruptedOnBoot(paired.session_id, TAB_ID);
      void flushConfirmationsRef.current?.();
    }

    let bc = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel('aniver_wall_official_pres_v1');
        bcRef.current = bc;
        bc.onmessage = (ev) => {
          const msg = ev?.data;
          if (!msg || msg.tabId === TAB_ID || !msg.presentationId) return;
          if (msg.kind === 'pres_claim' || msg.kind === 'pres_finished') {
            // Never let a sibling's broadcast kill the tab that actually OWNS the claim (prevents mutual cancellation)
            const owner = officialLedgerRef.current.claimOwner(msg.presentationId);
            if (owner && owner === TAB_ID) return;
            playerRef.current?.cancelActivePresentation?.(msg.presentationId);
          }
        };
      } catch {}
    }

    const onBeforeUnload = () => {
      const p = readPairedSession();
      const activePres = statusRef.current?.presentation;
      if (p?.session_token && activePres?.id) {
        officialLedgerRef.current.releaseTab(activePres.id, TAB_ID);
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);

    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      try { bc?.close(); } catch {}
      bcRef.current = null;
    };
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  useEffect(() => {
    if (manifest?.event) {
      document.title = formatEventTitle(manifest.event, 'Telão ao Vivo');
      playerRef.current?.setEventBrand?.(manifest.event);
      playerRef.current?.setPresentationDisplayOptions?.({
        showTimer: Boolean(manifest.event.presentation?.wallPresentationShowTimer),
        showProgress: Boolean(manifest.event.presentation?.wallPresentationShowProgress),
      });
    }
  }, [manifest?.event]);

  useEffect(() => {
    if (!hostRef.current) return;
    const p = new Slideshow(hostRef.current, setStatus, {
      checkpointKey: 'aniver-wall-live-checkpoint-v1',
      cacheScope: 'aniver-live-v1',
      allowAnyId: true,
      photoSeconds: settings.photo_seconds,
      showPresentationTimer: false,
      showPresentationProgress: false,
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
    if (!paired?.session_token) {
      playerRef.current?.updatePresentations([], {seenIds: new Set(), displaying: []});
      return;
    }
    playerRef.current?.updatePresentations(presentationsState.items, {
      seenIds: officialLedgerRef.current.seenIds(),
      displaying: presentationsState.displaying,
      displayOptions: presentationsState.displayOptions,
    });
  }, [presentationsState]);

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
          void flushConfirmationsRef.current?.();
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

  // Delta fallback polling (30s when Reverb WSS is healthy, 2s when disconnected) + online/visibility resync
  useEffect(() => {
    const id = setInterval(() => {
      void syncChanges();
    }, live ? 30000 : 2000);
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void syncChanges();
        void flushConfirmationsRef.current?.();
      }
    };
    const onOnline = () => {
      void syncChanges();
      void syncPresentations();
      void flushConfirmationsRef.current?.();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', onOnline);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('online', onOnline);
    };
  }, [live, syncChanges, syncPresentations]);

  // Paired official TV heartbeat loop (persistent monotonic seq + 409 stale_seq resync + pending confirmations flush)
  useEffect(() => {
    const sendBeat = async (paired, retried = false) => {
      const seq = hbTrackerRef.current.next(paired.session_id);
      const m = playerRef.current?.getMetrics?.() ?? {};
      const resp = await fetch('/api/wall/heartbeat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${paired.session_token}`,
        },
        body: JSON.stringify({
          heartbeat_seq: seq,
          current_media_id: m.current ?? statusRef.current?.current ?? null,
          metrics: {
            cache_entries: m.cache?.entries ?? 0,
            cache_bytes: m.cache?.bytes ?? 0,
            skips: m.skips ?? 0,
          },
        }),
      });
      if (resp.ok) {
        const j = await resp.json();
        if (j.settings) setSettings((s) => ({...s, ...j.settings}));
        for (const cmd of j.commands ?? []) {
          await executeRemoteCommand(cmd);
        }
        await flushConfirmationsRef.current?.();
        return;
      }
      if (resp.status === 409) {
        let j = null;
        try { j = await resp.json(); } catch {}
        if (j?.reason === 'session_replaced') {
          try { localStorage.removeItem(PAIR_KEY); } catch {}
          hbTrackerRef.current.clear();
          setPresentationsState((prev) => ({...prev, items: [], displaying: []}));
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
