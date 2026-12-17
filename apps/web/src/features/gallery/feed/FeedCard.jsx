import React, {memo, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Film, ImageOff, Play, Star} from 'lucide-react';
import {formatMediaDuration, mediaRatio, responsiveMedia} from './model.js';

const sizes = '(max-width: 620px) calc(100vw - 16px), 600px';

function markLoaded(img) {
  if (!img) return;
  img.classList.add('is-loaded');
  img.closest('.feed-frame')?.classList.add('is-ready');
}

function Photo({media, priority, poster = false}) {
  const asset = responsiveMedia(media, {poster});
  const [failed, setFailed] = useState(false);
  const ref = useRef(null);

  useLayoutEffect(() => {
    if (ref.current?.complete && ref.current.naturalWidth > 0) {
      markLoaded(ref.current);
    }
  }, [asset.src, asset.srcSet]);

  useEffect(() => setFailed(false), [asset.src, asset.srcSet]);

  if (!asset.src || failed) {
    return (
      <span className="feed-placeholder">
        {poster ? <Film size={34} /> : <ImageOff size={30} />}
        <span>{poster ? 'Vídeo' : 'Imagem indisponível'}</span>
      </span>
    );
  }

  return (
    <img
      ref={ref}
      src={asset.src}
      srcSet={asset.srcSet}
      sizes={asset.srcSet ? sizes : undefined}
      alt=""
      loading={priority ? 'eager' : 'lazy'}
      fetchpriority={priority ? 'high' : 'auto'}
      decoding="async"
      onLoad={(e) => markLoaded(e.currentTarget)}
      onError={() => setFailed(true)}
    />
  );
}

function InlineVideo({media, onStop, scrollRef}) {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => !e.isIntersecting || e.intersectionRatio < 0.15)) {
          onStop(media.id);
        }
      },
      {root: scrollRef.current, threshold: [0, 0.15]}
    );
    if (node.getAttribute('src') !== media.src) {
      node.setAttribute('src', media.src);
    }
    observer.observe(node);
    return () => {
      observer.disconnect();
      node.pause();
      node.removeAttribute('src');
      node.load();
    };
  }, [media.id, media.src, onStop, scrollRef]);

  return (
    <video
      ref={ref}
      src={media.src}
      poster={responsiveMedia(media, {poster: true}).src}
      controls
      playsInline
      autoPlay
      preload="metadata"
      onEnded={() => onStop(media.id)}
      aria-label="Vídeo do evento"
    />
  );
}

export const FeedCard = memo(function FeedCard({
  media,
  priority = false,
  onOpen,
  onPlay,
  onStop,
  playing,
  scrollRef,
}) {
  const video = media.type === 'video';
  const durationLabel = video ? formatMediaDuration(media.durationMs) : null;

  return (
    <article
      className={'feed-card' + (media.featured ? ' is-featured' : '')}
      data-testid="gallery-media"
      data-media-id={media.id}
    >
      <div className={'feed-frame' + (video && playing ? ' is-ready is-playing' : '')} style={{aspectRatio: mediaRatio(media)}}>
        {video && playing ? (
          <InlineVideo media={media} onStop={onStop} scrollRef={scrollRef} />
        ) : (
          <button
            className="feed-media-button"
            type="button"
            aria-label={video ? 'Reproduzir vídeo' : 'Abrir fotografia'}
            onClick={() => (video ? onPlay(media.id) : onOpen(media.id))}
          >
            <Photo key={media.id + ':' + (media.version ?? 'preview')} media={media} priority={priority} poster={video} />
            {video && (
              <span className="feed-play" aria-hidden="true">
                <Play size={26} fill="currentColor" />
              </span>
            )}
            {durationLabel && (
              <span className="feed-duration" aria-hidden="true">
                {durationLabel}
              </span>
            )}
          </button>
        )}
        {media.featured && (
          <span className="feed-star" aria-label="Momento especial">
            <Star size={11} fill="currentColor" /> Especial
          </span>
        )}
      </div>
    </article>
  );
});
