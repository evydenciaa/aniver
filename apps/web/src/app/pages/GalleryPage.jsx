import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Lock} from 'lucide-react';
import GalleryView from '../../features/gallery/GalleryView.jsx';
import {PartyBrand, Ornaments, formatEventTitle} from '../../design-system/PartyBrand.jsx';
import {apiFetch} from '../api/client.js';
import {applyDelta, applySnapshot, connectRealtime, createStoreState, galleryDelta, toVisibleList} from '../store/media-store.js';

export default function GalleryPage() {
  const [manifest, setManifest] = useState(null);
  const [store, setStore] = useState(createStoreState);
  const [filter, setFilter] = useState('all');
  const [nextCursor, setNextCursor] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [totalCount, setTotalCount] = useState(0);
  const [live, setLive] = useState(false);
  const [denied, setDenied] = useState(false);

  const epochRef = useRef(0);
  const abortRef = useRef(null);
  const watermarkRef = useRef(0);
  const storeRef = useRef(store);
  const filterRef = useRef(filter);
  const syncInFlightRef = useRef(false);
  const syncRerunRef = useRef(false);
  watermarkRef.current = store.watermark;
  storeRef.current = store;
  filterRef.current = filter;

  const computeCountDelta = useCallback((prevMap, changes, activeFilter) => {
    const simulated = new Map(prevMap);
    let delta = 0;
    for (const c of changes) {
      const id = c?.public_id;
      if (typeof id !== 'string') continue;
      const existed = simulated.has(id);
      if (c.operation === 'remove') {
        if (existed) {
          const prevItem = simulated.get(id);
          simulated.delete(id);
          if (activeFilter === 'all' || prevItem?.type === activeFilter) {
            delta -= 1;
          }
        }
      } else if (c.operation === 'upsert' && c.media && !c.media.hidden) {
        const matches = activeFilter === 'all' || c.media.type === activeFilter;
        if (!existed && matches) {
          delta += 1;
        }
        simulated.set(id, c.media);
      }
    }
    return delta;
  }, []);

  const loadInitial = useCallback(async (type = 'all') => {
    epochRef.current += 1;
    const myEpoch = epochRef.current;
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    try {
      const [m, page] = await Promise.all([
        apiFetch('/api/public/manifest', {signal: ac.signal}),
        apiFetch(`/api/public/gallery/media?limit=24&type=${encodeURIComponent(type)}`, {signal: ac.signal}),
      ]);
      if (myEpoch !== epochRef.current) return;
      setManifest(m);
      setDenied(false);
      setNextCursor(page.next_cursor ?? null);
      setHasMore(Boolean(page.has_more));
      setTotalCount(Number(page.total) || 0);
      setStore((prev) => {
        const merged = (page.items ?? []).filter(m => !m.featured && !m.wallOnly);
        return applySnapshot(prev, merged, page.watermark, {replace: true});
      });
    } catch (e) {
      if (e?.name === 'AbortError') return;
      if (e?.status === 403) {
        try {
          const m = await apiFetch('/api/public/manifest');
          setManifest(m);
        } catch {}
        setDenied(true);
      }
    }
  }, []);

  const syncChanges = useCallback(async () => {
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
          const res = await apiFetch(`/api/public/changes?after=${after}&limit=100`);
          if (res.resync_required) {
            await loadInitial(filterRef.current);
            return;
          }
          const changes = (res.changes ?? []).map(galleryDelta);
          if (changes.length > 0) {
            const countDelta = computeCountDelta(storeRef.current.byId, changes, filterRef.current);
            setStore((prev) => {
              let next = prev;
              for (const c of changes) {
                next = applyDelta(next, c, {fromRealtime: false});
              }
              return {...next, watermark: Math.max(next.watermark, Number(res.watermark) || 0), needsGapSync: false};
            });
            if (countDelta !== 0) {
              setTotalCount((n) => Math.max(0, n + countDelta));
            }
          }
          if (res.counts && typeof res.counts === 'object') {
            const f = filterRef.current;
            const authCount = f === 'image' ? res.counts.image : f === 'video' ? res.counts.video : res.counts.all;
            if (Number.isFinite(Number(authCount))) {
              setTotalCount(Number(authCount));
            }
          }
          after = Number(res.watermark) || after;
          watermarkRef.current = Math.max(watermarkRef.current, after);
          if (!res.has_more) break;
        }
      } while (syncRerunRef.current);
    } catch {} finally {
      syncInFlightRef.current = false;
    }
  }, [computeCountDelta, loadInitial]);

  useEffect(() => {
    void loadInitial(filter);
  }, [filter, loadInitial]);

  useEffect(() => {
    if (manifest?.event) {
      document.title = formatEventTitle(manifest.event, 'Galeria ao Vivo');
    }
  }, [manifest?.event]);

  useEffect(() => {
    if (denied || !manifest?.realtime?.key || !manifest?.realtime?.channel) return;
    const disconnect = connectRealtime({
      key: manifest.realtime.key,
      channel: manifest.realtime.channel,
      onStateChange: (connected) => {
        setLive(connected);
        if (connected) void syncChanges();
      },
      onMediaChange: (incoming) => {
        const delta = galleryDelta(incoming);
        const seq = Number(delta?.change_sequence) || 0;
        const isGap = seq > watermarkRef.current + 1;
        const countDelta = isGap ? 0 : computeCountDelta(storeRef.current.byId, [delta], filterRef.current);
        setStore((prev) => {
          const next = applyDelta(prev, delta, {fromRealtime: true});
          if (next.needsGapSync) {
            void syncChanges();
          }
          return next;
        });
        if (countDelta !== 0) {
          setTotalCount((n) => Math.max(0, n + countDelta));
        }
      },
    });
    return disconnect;
  }, [denied, manifest?.realtime?.key, manifest?.realtime?.channel, syncChanges]);

  // Fallback HTTP delta polling (with jitter) + visibility resync
  useEffect(() => {
    if (denied) return;
    let timer = null;
    const schedule = () => {
      const base = live ? 12000 : 2500;
      const jitter = Math.floor(Math.random() * 1200);
      timer = setTimeout(async () => {
        await syncChanges();
        schedule();
      }, base + jitter);
    };
    schedule();
    const onVis = () => {
      if (document.visibilityState === 'visible') void syncChanges();
    };
    const onOnline = () => {
      void syncChanges();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', onOnline);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('online', onOnline);
    };
  }, [denied, live, syncChanges]);

  const loadMore = useCallback(async () => {
    if (!hasMore || !nextCursor || loadingMore) return;
    const myEpoch = epochRef.current;
    setLoadingMore(true);
    try {
      const page = await apiFetch(
        `/api/public/gallery/media?limit=24&type=${encodeURIComponent(filter)}&cursor=${encodeURIComponent(nextCursor)}`
      );
      if (myEpoch !== epochRef.current) return;
      setNextCursor(page.next_cursor ?? null);
      setHasMore(Boolean(page.has_more));
      setTotalCount(Number(page.total) || 0);
      setStore((prev) => applySnapshot(prev, (page.items ?? []).filter(m => !m.featured && !m.wallOnly), page.watermark, {replace: false}));
    } catch {
      // Retry remains available via sentinel button
    } finally {
      if (myEpoch === epochRef.current) setLoadingMore(false);
    }
  }, [filter, hasMore, loadingMore, nextCursor]);

  const items = useMemo(() => toVisibleList(store).filter(m => !m.featured && !m.wallOnly), [store]);

  if (denied) {
    return (
      <main className="phone-app gallery native-gallery" data-theme="royal-duo">
        <div className="party-hero hero">
          <Ornaments />
          <PartyBrand event={manifest?.event ?? {title: 'ANIVER', honorees: []}} showDate />
        </div>
        <div className="empty">
          <Lock size={34} />
          <h3>Galeria privada</h3>
          <p>O acesso público à galeria ainda não foi liberado pela organização do evento.</p>
        </div>
      </main>
    );
  }

  return (
    <GalleryView
      items={items}
      event={manifest?.event ?? {title: 'Nossa celebração', honorees: []}}
      preview={false}
      localPaging={false}
      hasMore={hasMore}
      loadingMore={loadingMore}
      onLoadMore={loadMore}
      onFilterChange={(next) => setFilter(next)}
      live={live}
      totalCount={Math.max(totalCount, items.length)}
    />
  );
}

