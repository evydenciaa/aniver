import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {useVirtualizer} from '@tanstack/react-virtual';
import {Images, Loader2} from 'lucide-react';
import {AdminMediaCard} from './AdminMediaCard.jsx';
import {computeGridColumns} from './admin-media-store.js';

const GAP = 10;
const CARD_CHROME_HEIGHT = 96; // meta footer (52px) + action bar (44px)

export function AdminMediaGrid({
  items,
  scrollRef,
  pendingIds,
  confirmedMap,
  selectMode = false,
  selectedIds,
  onToggleSelect,
  hasMore,
  loadingMore,
  onLoadMore,
  onQuickAction,
  onShowOnWall,
  onOpenModal,
  canDelete = false,
}) {
  const containerRef = useRef(null);
  const sentinelRef = useRef(null);
  const [width, setWidth] = useState(360);
  const [margin, setMargin] = useState(0);

  const columns = useMemo(() => computeGridColumns(width), [width]);

  useEffect(() => {
    const el = containerRef.current;
    const sc = scrollRef?.current;
    if (!el || !sc) return;

    const measure = () => {
      if (!containerRef.current || !scrollRef.current) return;
      setWidth(containerRef.current.clientWidth || 360);
      const top = containerRef.current.getBoundingClientRect().top
        - scrollRef.current.getBoundingClientRect().top
        + scrollRef.current.scrollTop;
      setMargin(Math.max(0, Math.round(top)));
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(sc);
    if (el.parentElement) ro.observe(el.parentElement);
    return () => ro.disconnect();
  }, [scrollRef, items.length]);

  const rows = useMemo(() => {
    const out = [];
    for (let i = 0; i < items.length; i += columns) {
      out.push(items.slice(i, i + columns));
    }
    return out;
  }, [items, columns]);

  const tileWidth = Math.max(120, (width - GAP * (columns - 1)) / columns);
  const rowHeight = Math.round(tileWidth + CARD_CHROME_HEIGHT + GAP);

  const getItemKey = useCallback((idx) => rows[idx]?.[0]?.id ?? idx, [rows]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef?.current ?? null,
    estimateSize: () => rowHeight,
    getItemKey,
    scrollMargin: margin,
    overscan: 3,
  });

  useEffect(() => {
    virtualizer.measure();
  }, [rowHeight, margin, columns, virtualizer]);

  // Trigger infinite scroll cleanly when sentinel approaches viewport
  useEffect(() => {
    const sentinel = sentinelRef.current;
    const root = scrollRef?.current;
    if (!sentinel || !hasMore || loadingMore) return;
    if (typeof IntersectionObserver === 'undefined') return;

    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          onLoadMore?.();
        }
      },
      {root: root || null, rootMargin: '420px 0px'}
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [hasMore, loadingMore, onLoadMore, scrollRef, items.length]);

  if (items.length === 0) {
    return (
      <div className="empty" data-testid="admin-media-empty">
        <Images />
        <p>Nenhuma mídia encontrada para estes filtros.</p>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="adm-grid-wrap" data-testid="admin-media-grid" data-columns={columns}>
      <div className="adm-virtual-canvas" style={{height: virtualizer.getTotalSize(), position: 'relative'}}>
        {virtualizer.getVirtualItems().map((vRow) => {
          const rowItems = rows[vRow.index] ?? [];
          return (
            <div
              key={vRow.key}
              className="adm-virtual-row"
              style={{
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                height: rowHeight - GAP,
                transform: `translateY(${vRow.start - margin}px)`,
              }}
            >
              {rowItems.map((media) => (
                <AdminMediaCard
                  key={media.id}
                  media={media}
                  busy={Boolean(pendingIds?.has(media.id))}
                  confirmedVersion={confirmedMap?.get(media.id) ?? null}
                  selectMode={selectMode}
                  selected={Boolean(selectedIds?.has(media.id))}
                  onToggleSelect={onToggleSelect}
                  onQuickAction={onQuickAction}
                  onShowOnWall={onShowOnWall}
                  onOpenModal={onOpenModal}
                  canDelete={canDelete}
                />
              ))}
            </div>
          );
        })}
      </div>

      <div ref={sentinelRef} className="adm-load-more-bar">
        {loadingMore ? (
          <span className="small muted adm-loading-inline">
            <Loader2 size={14} className="adm-spin" /> Carregando mais mídias…
          </span>
        ) : hasMore ? (
          <button type="button" className="mini-btn" data-testid="admin-load-more" onClick={onLoadMore}>
            Carregar mais mídias
          </button>
        ) : (
          <span className="small muted">Fim do acervo ({items.length} carregadas)</span>
        )}
      </div>
    </div>
  );
}

