import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {reconcileViewer} from './reconcile.js';
import Lightbox from 'yet-another-react-lightbox';
import Zoom from 'yet-another-react-lightbox/plugins/zoom';
import Video from 'yet-another-react-lightbox/plugins/video';
import 'yet-another-react-lightbox/styles.css';
import {Download, Share2} from 'lucide-react';

export default function GalleryViewer({snapshot, items, onClose}) {
  const [current, setCurrent] = useState(snapshot.selected);
  const [notice, setNotice] = useState('');
  const noticeTimerRef = useRef(null);

  const flashNotice = useCallback((msg) => {
    setNotice(msg);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setNotice(''), 2200);
  }, []);

  useEffect(
    () => () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    },
    []
  );

  const media = useMemo(() => reconcileViewer(snapshot, items), [snapshot, items]);
  const slides = useMemo(
    () =>
      media.map((m) =>
        m.type === 'video'
          ? {type: 'video', width: m.width, height: m.height, sources: [{src: m.src, type: m.mime || 'video/mp4'}]}
          : {src: m.src, alt: m.label, width: m.width, height: m.height}
      ),
    [media]
  );

  const index = media.findIndex((m) => m.id === current);
  useEffect(() => {
    if (index < 0) onClose();
  }, [index, onClose]);

  if (index < 0) return null;
  const selected = media[index];

  function download() {
    flashNotice('Salvando momento…');
    const a = document.createElement('a');
    a.href = selected.src;
    a.download =
      selected.id +
      (selected.type === 'video'
        ? '.' + (selected.mime?.split('/')[1] || 'mp4')
        : selected.id.startsWith('demo-')
          ? '.svg'
          : '.' + (selected.mime?.split('/')[1] || 'jpg'));
    a.click();
  }

  async function share() {
    try {
      if (selected.type === 'video') {
        if (selected.shareUrl && navigator.share) {
          await navigator.share({url: selected.shareUrl});
        } else {
          download();
        }
        return;
      }
      if (Number(selected.bytes) > 12 * 1024 ** 2) {
        download();
        return;
      }
      flashNotice('Preparando compartilhamento…');
      const response = await fetch(selected.src);
      if (!response.ok) throw new Error('download unavailable');
      if (Number(response.headers.get('content-length')) > 12 * 1024 ** 2) {
        await response.body?.cancel();
        download();
        return;
      }
      const blob = await response.blob();
      if (blob.size > 12 * 1024 ** 2) {
        download();
        return;
      }
      const file = new File(
        [blob],
        selected.label.replace(/[^a-zA-Z0-9_-]/g, '_') + (selected.id.startsWith('demo-') ? '.svg' : '.jpg'),
        {type: blob.type}
      );
      if (navigator.canShare?.({files: [file]}) && navigator.share) {
        await navigator.share({files: [file]});
        setNotice('');
      } else {
        download();
      }
    } catch (e) {
      if (e?.name !== 'AbortError') {
        download();
      } else {
        setNotice('');
      }
    }
  }

  return (
    <Lightbox
      open
      index={index}
      close={onClose}
      slides={slides}
      plugins={[Zoom, Video]}
      carousel={{finite: true, preload: 1, padding: 0}}
      controller={{closeOnPullDown: true, closeOnBackdropClick: true, aria: true}}
      zoom={{maxZoomPixelRatio: 3, doubleTapDelay: 250, pinchZoomDistanceFactor: 100, scrollToZoom: true}}
      video={{autoPlay: false, controls: true, playsInline: true, preload: 'metadata'}}
      on={{
        view: ({index: i}) => {
          if (media[i]) setCurrent(media[i].id);
        },
      }}
      labels={{Close: 'Fechar', Next: 'Próxima', Previous: 'Anterior', ZoomIn: 'Ampliar', ZoomOut: 'Reduzir'}}
      toolbar={{
        buttons: [
          <button key="share" type="button" className="yarl__button" aria-label="Compartilhar" onClick={share}>
            <Share2 size={20} />
          </button>,
          <button key="download" type="button" className="yarl__button" aria-label="Baixar" onClick={download}>
            <Download size={20} />
          </button>,
          'close',
        ],
      }}
      render={{
        controls: () => (
          <>
            <div className="viewer-counter" data-testid="viewer-counter" aria-live="polite">
              {index + 1} / {media.length}
            </div>
            {notice && (
              <div className="viewer-notice" role="status" aria-live="polite">
                {notice}
              </div>
            )}
          </>
        ),
      }}
    />
  );
}
