import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {useVirtualizer} from '@tanstack/react-virtual';
import {EyeOff, Film, Play, Star} from 'lucide-react';
import {formatMediaDuration, responsiveMedia} from '../feed/model.js';

function markTileLoaded(img) {
  if (!img) return;
  img.classList.add('is-loaded');
  img.closest('.media-tile')?.classList.add('is-ready');
}

export function Tile({media, onOpen, featured = false}) {
  const video = media.type === 'video';
  const asset = responsiveMedia(media, {poster: video, grid: true});
  const durationLabel = video ? formatMediaDuration(media.durationMs) : null;
  const imgRef = useRef(null);

  useLayoutEffect(() => {
    if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      markTileLoaded(imgRef.current);
    }
  }, [asset.src, asset.srcSet]);

  return (
    <button
      type="button"
      className={'media-tile ' + (featured ? 'featured-tile ' : '') + (media.hidden ? 'hidden-tile' : '')}
      onClick={() => onOpen(media.id)}
      aria-label={(media.label || 'Momento da festa') + (media.hidden ? ', ocultada' : '') + (media.featured ? ', destaque' : '')}
    >
      {asset.src ? (
        <img
          ref={imgRef}
          src={asset.src}
          srcSet={asset.srcSet}
          sizes={asset.srcSet ? (featured ? '152px' : '(max-width: 620px) 33vw, 220px') : undefined}
          alt=""
          loading="lazy"
          decoding="async"
          onLoad={(e) => markTileLoaded(e.currentTarget)}
        />
      ) : video ? (
        <div className="video-poster">
          <Film size={28} />
          <span>Vídeo</span>
        </div>
      ) : (
        <div className="video-poster">Imagem indisponível</div>
      )}
      {media.featured && !media.hidden && (
        <span className="tile-badge star" aria-hidden="true">
          <Star size={11} fill="currentColor" />
        </span>
      )}
      {media.hidden && (
        <span className="tile-badge hidden" aria-hidden="true">
          <EyeOff size={13} />
        </span>
      )}
      {video && (
        <span className={'tile-badge play' + (durationLabel ? ' has-dur' : '')} aria-hidden="true">
          <Play size={11} fill="currentColor" />
          {durationLabel && <span>{durationLabel}</span>}
        </span>
      )}
    </button>
  );
}

export function MediaGrid({items, onOpen, columns = 3, scrollRef}) {
  const ref = useRef(null);
  const [width, setWidth] = useState(320);
  const [margin, setMargin] = useState(0);

  useEffect(() => {
    if (!ref.current || !scrollRef.current) return;
    const measure = () => {
      const el = ref.current;
      const sc = scrollRef.current;
      if (!el || !sc) return;
      setWidth(el.clientWidth);
      setMargin(el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(ref.current);
    ro.observe(scrollRef.current);
    if (ref.current.parentElement) ro.observe(ref.current.parentElement);
    return () => ro.disconnect();
  }, [scrollRef, columns, items.length]);

  const gap = 4;
  const rows = useMemo(
    () => Array.from({length: Math.ceil(items.length / columns)}, (_, i) => items.slice(i * columns, i * columns + columns)),
    [items, columns]
  );
  const getKey = useCallback((i) => rows[i]?.[0]?.id ?? i, [rows]);
  const rowSize = Math.max(1, (width - gap * (columns - 1)) / columns + gap);
  const v = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowSize,
    getItemKey: getKey,
    scrollMargin: margin,
    overscan: 3,
  });

  useEffect(() => {
    v.measure();
  }, [rowSize, margin, v]);

  return (
    <div ref={ref} className="virtual-grid" style={{height: v.getTotalSize(), position: 'relative'}}>
      {v.getVirtualItems().map((r) => (
        <div
          key={r.key}
          className="virtual-row"
          style={{
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            gap: `${gap}px`,
            height: rowSize - gap,
            transform: `translateY(${r.start - margin}px)`,
          }}
        >
          {rows[r.index]?.map((m) => (
            <Tile key={m.id} media={m} onOpen={onOpen} />
          ))}
        </div>
      ))}
    </div>
  );
}
