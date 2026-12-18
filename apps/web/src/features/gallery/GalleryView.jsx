import React, {lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ArrowUp, Film, Grid3x3, Images, LayoutList, Radio, Sparkles, Star, WifiOff} from 'lucide-react';
import {Ornaments, PartyBrand, formatShortNames} from '../../design-system/PartyBrand.jsx';
import {MediaGrid, Tile} from './components/MediaGrid.jsx';
import {MediaFeed} from './feed/MediaFeed.jsx';
import {PAGE_SIZE, feedWindow, visibleMedia} from './feed/model.js';
import './feed/feed.css';

const Viewer = lazy(() => import('./viewer/GalleryViewer.jsx'));

function FeedEnd({hasMore, loading, onMore, scrollRef, count}) {
  const ref = useRef(null);
  useEffect(() => {
    if (!hasMore || loading || !ref.current || !scrollRef.current) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          onMore();
        }
      },
      {root: scrollRef.current, rootMargin: '800px 0px'}
    );
    io.observe(ref.current);
    return () => io.disconnect();
  }, [hasMore, loading, onMore, scrollRef, count]);

  return (
    <div ref={ref} className="feed-end" data-testid="feed-end">
      {loading ? (
        <span className="feed-end-loading">Carregando momentos…</span>
      ) : hasMore ? (
        <button type="button" onClick={onMore}>Carregar mais momentos</button>
      ) : (
        <span className="feed-end-done">
          <Sparkles size={13} aria-hidden="true" /> Você viu todos os momentos disponíveis
        </span>
      )}
    </div>
  );
}

// Presentation only; production supplies normalized public media and cursor adapter.
// Local paging is strictly for the preview. No production transport is implied.
export default function GalleryView({
  items,
  event,
  preview = false,
  localPaging = false,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  onFilterChange,
  live = false,
  totalCount,
}) {
  const [tab, setTab] = useState('all');
  const [mode, setMode] = useState('feed');
  const [snapshot, setSnapshot] = useState(null);
  const [nearTop, setNearTop] = useState(true);
  const [showSticky, setShowSticky] = useState(false);
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [playing, setPlaying] = useState(null);

  const sc = useRef(null);
  const list = useMemo(() => visibleMedia(items, tab), [items, tab]);
  const maxSeq = list[0]?.seq ?? 0;
  const [boundary, setBoundary] = useState(maxSeq);
  const domNearTop = (sc.current?.scrollTop ?? 0) < 80;
  const effective = nearTop && domNearTop && !snapshot ? maxSeq : boundary;

  useEffect(() => {
    if (nearTop && !snapshot && (sc.current?.scrollTop ?? 0) < 80) {
      setBoundary(maxSeq);
    }
  }, [maxSeq, nearTop, snapshot]);

  useEffect(() => {
    const fn = () => setOnline(navigator.onLine);
    const hidden = () => {
      if (document.hidden) setPlaying(null);
    };
    window.addEventListener('online', fn);
    window.addEventListener('offline', fn);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('online', fn);
      window.removeEventListener('offline', fn);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);

  const view = useMemo(
    () => feedWindow(list, effective, localPaging ? limit : Infinity),
    [list, effective, localPaging, limit]
  );

  const stars = useMemo(
    () =>
      list
        .filter((m) => m.featured && m.seq <= effective)
        .sort((a, b) => (b.featureSeq ?? b.seq) - (a.featureSeq ?? a.seq))
        .slice(0, 8),
    [list, effective]
  );

  const [keepRail, setKeepRail] = useState(stars.length > 0);
  useEffect(() => {
    if (nearTop && !snapshot) setKeepRail(stars.length > 0);
  }, [nearTop, snapshot, stars.length]);

  const showRail = nearTop && !snapshot ? stars.length > 0 : keepRail;
  const canMore = localPaging ? view.hasMore : hasMore;

  const more = useCallback(() => {
    if (localPaging) setLimit((n) => n + PAGE_SIZE);
    else if (!loadingMore) onLoadMore?.();
  }, [localPaging, loadingMore, onLoadMore]);

  const close = useCallback(() => setSnapshot(null), []);
  const stop = useCallback((id) => setPlaying((v) => (v === id ? null : v)), []);

  const open = useCallback(
    (id) => {
      setPlaying(null);
      const selected = list.find((m) => m.id === id);
      if (!selected) return;
      const members = view.items.some((m) => m.id === id) ? view.items : [selected, ...view.items];
      setSnapshot({selected: id, items: members});
    },
    [list, view.items]
  );

  function resetScroll(smooth = false) {
    setPlaying(null);
    setLimit(PAGE_SIZE);
    setNearTop(true);
    setShowSticky(false);
    if (smooth && sc.current?.scrollTo) {
      sc.current.scrollTo({top: 0, behavior: 'smooth'});
    } else {
      sc.current?.scrollTo(0, 0);
    }
  }

  function scrollToTopSmooth() {
    setPlaying(null);
    setBoundary(maxSeq);
    const el = sc.current;
    if (!el) return;
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (reduced || el.scrollTop > 1200) {
      el.scrollTo(0, 0);
      setNearTop(true);
      setShowSticky(false);
      return;
    }
    el.scrollTo({top: 0, behavior: 'smooth'});
    setTimeout(() => {
      if (sc.current && sc.current.scrollTop > 4) {
        sc.current.scrollTo(0, 0);
      }
    }, 450);
  }

  function change(t) {
    if (t === tab) {
      // Native app convention: tapping the active tab scrolls smoothly to top and applies pending photos
      scrollToTopSmooth();
      return;
    }
    setTab(t);
    setBoundary(maxSeq);
    resetScroll(false);
    onFilterChange?.(t);
  }

  function switchMode(next) {
    if (next === mode) return;
    setMode(next);
    resetScroll(false);
  }

  const handleScroll = useCallback((e) => {
    const y = e.currentTarget.scrollTop;
    setNearTop(y < 80);
    setShowSticky(y > 165);
  }, []);

  const showDate = event?.presentation?.showDate !== false;
  const showTime = Boolean(event?.presentation?.showTime);
  const showVenue = Boolean(event?.presentation?.showVenue);
  const featuredTitle = event?.copy?.featured || 'Momentos especiais';
  const emptyTitle = event?.copy?.waiting || 'Os melhores momentos estão chegando';
  const emptySub = tab === 'video' ? 'Os vídeos aparecerão aqui.' : (event?.copy?.empty || 'As primeiras fotos aparecerão aqui.');
  const displayCount = totalCount ?? list.length;
  const shortTitle = useMemo(() => formatShortNames(event), [event]);

  return (
    <main className={'phone-app gallery native-gallery' + (preview ? ' is-preview' : '')} data-theme="royal-duo">
      {preview && <div className="demo-ribbon">Prévia local · mídias demonstrativas</div>}

      <header className={'sticky-appbar' + (showSticky ? ' is-visible' : '')} aria-hidden={!showSticky}>
        <button
          type="button"
          className="sticky-appbar-btn"
          tabIndex={showSticky ? 0 : -1}
          onClick={scrollToTopSmooth}
          aria-label="Voltar ao topo da galeria"
        >
          <span className="sticky-appbar-left">
            <span className={'sticky-dot' + (online && live ? ' is-live' : '')} aria-hidden="true" />
            <strong className="sticky-title">{shortTitle}</strong>
          </span>
          <span className="sticky-appbar-right">
            <span className="sticky-count">{displayCount}</span>
            <ArrowUp size={15} aria-hidden="true" />
          </span>
        </button>
      </header>

      <div className="scroll-body" ref={sc} data-testid="gallery-scroll" onScroll={handleScroll}>
        <div className="party-hero hero">
          <Ornaments />
          <PartyBrand event={event} showDate={showDate} showTime={showTime} showVenue={showVenue} />
        </div>

        <div className="gallery-head">
          <div className="gallery-head-copy">
            <span className={'small gallery-status-line ' + (online && live ? 'is-live' : 'muted')}>
              {online ? (live ? <span className="live-pulse-dot" aria-hidden /> : <Radio size={13} />) : <WifiOff size={13} />}
              {!online ? 'Sem conexão' : preview ? 'Demonstração interativa' : live ? 'Ao vivo agora' : 'Galeria do evento'}
            </span>
          </div>
          <div className="count-chip">
            <span className="count">{displayCount}</span>
            <small>{displayCount === 1 ? 'momento' : 'momentos'}</small>
          </div>
        </div>

        {showRail && (
          <section className="featured-section">
            <div className="section-head">
              <h2>
                <Star size={15} fill="currentColor" /> {featuredTitle}
              </h2>
            </div>
            <div className="featured-rail-wrap">
              <div className="featured-rail">
                {stars.length ? (
                  stars.map((m) => <Tile key={m.id} media={m} onOpen={open} featured />)
                ) : (
                  <div className="featured-empty">Os destaques da festa aparecerão aqui</div>
                )}
              </div>
            </div>
          </section>
        )}

        <section className="recent-section">
          <div className="section-head">
            <h2>{tab === 'video' ? 'Vídeos' : tab === 'image' ? 'Fotos' : 'Últimos momentos'}</h2>
            <div className="feed-switch" aria-label="Modo de visualização">
              <button
                type="button"
                aria-label="Feed vertical"
                aria-pressed={mode === 'feed'}
                onClick={() => switchMode('feed')}
              >
                <LayoutList size={18} />
              </button>
              <button
                type="button"
                aria-label="Grade de mídias"
                aria-pressed={mode === 'grid'}
                onClick={() => switchMode('grid')}
              >
                <Grid3x3 size={18} />
              </button>
            </div>
          </div>

          {!view.items.length ? (
            <div className="empty">
              <Images size={36} />
              <h3>{emptyTitle}</h3>
              <p>{emptySub}</p>
            </div>
          ) : mode === 'feed' ? (
            <MediaFeed
              items={view.items}
              scrollRef={sc}
              onOpen={open}
              onPlay={setPlaying}
              onStop={stop}
              playing={playing}
            />
          ) : (
            <MediaGrid items={view.items} onOpen={open} columns={3} scrollRef={sc} />
          )}

          {view.items.length > 0 && (
            <FeedEnd hasMore={canMore} loading={loadingMore} onMore={more} scrollRef={sc} count={view.items.length} />
          )}
        </section>
      </div>

      {view.pending > 0 && (
        <button
          type="button"
          className={'new-pill' + (showSticky ? ' below-sticky' : '')}
          onClick={() => {
            setBoundary(maxSeq);
            resetScroll(false);
          }}
        >
          <ArrowUp size={15} /> {view.pending} {view.pending === 1 ? 'novo momento' : 'novos momentos'}
        </button>
      )}

      <nav className="bottom-nav" aria-label="Galeria">
        {[
          {t: 'all', name: 'Ao vivo', Icon: Radio},
          {t: 'image', name: 'Fotos', Icon: Images},
          {t: 'video', name: 'Vídeos', Icon: Film},
        ].map(({t, name, Icon}) => (
          <button
            type="button"
            key={t}
            aria-current={tab === t ? 'page' : undefined}
            onClick={() => change(t)}
          >
            <span className="nav-icon-wrap" aria-hidden="true">
              <Icon size={21} />
            </span>
            <span>{name}</span>
          </button>
        ))}
      </nav>

      {snapshot && (
        <Suspense
          fallback={
            <div className="viewer-loading">
              <button type="button" onClick={close}>Fechar</button>
              <span>Carregando visualizador…</span>
            </div>
          }
        >
          <Viewer snapshot={snapshot} items={items} onClose={close} />
        </Suspense>
      )}
    </main>
  );
}
