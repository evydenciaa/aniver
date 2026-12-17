import React, {useEffect, useRef, useState} from 'react';
import {Eye, EyeOff, RefreshCw, Send, Star, X} from 'lucide-react';
import {formatDuration, formatSaoPauloFull, getSenderDisplay} from './admin-media-store.js';

const QUICK_EMOJIS = ['📸', '🕒', '❤️', '👍', '🎉'];

export function AdminMediaModal({
  media,
  initialMode = 'viewer',
  busy = false,
  templates = [],
  onClose,
  onAction,
  onReact,
  onReply,
}) {
  const dialog = useRef(null);
  const waSectionRef = useRef(null);
  const detailsSectionRef = useRef(null);
  const [replyDraft, setReplyDraft] = useState('');

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    return () => { if (d?.open) d.close(); };
  }, []);

  useEffect(() => {
    if (initialMode === 'whatsapp' && waSectionRef.current) {
      waSectionRef.current.scrollIntoView({behavior: 'smooth', block: 'nearest'});
    } else if (initialMode === 'details' && detailsSectionRef.current) {
      detailsSectionRef.current.scrollIntoView({behavior: 'smooth', block: 'nearest'});
    }
  }, [initialMode, media?.id]);

  if (!media) return null;

  const sender = getSenderDisplay(media);
  const ts = media.timestamps || {};
  const durationLabel = media.type === 'video' ? formatDuration(media.durationMs) : null;

  return (
    <dialog
      ref={dialog}
      className="sheet adm-modal"
      data-testid="admin-media-modal"
      onCancel={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="sheet-inner">
        <div className="sheet-grip" />
        <div className="section-head">
          <div>
            <h2>
              {media.type === 'video' ? `Vídeo${durationLabel ? ` · ${durationLabel}` : ''}` : 'Foto'} ·{' '}
              {media.hidden ? 'Ocultada' : media.featured ? 'Destaque' : media.processingStatus}
            </h2>
            <p className="small muted">
              {sender} · {media.sourceKind === 'whatsapp' ? 'WhatsApp' : 'Upload profissional'}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">
            <X />
          </button>
        </div>

        {media.src && (
          media.type === 'video'
            ? <video src={media.src} poster={media.poster || undefined} controls playsInline preload="metadata" />
            : <img src={media.src} alt="" />
        )}

        <div className="admin-row-wrap">
          <span className="state-pill">
            {media.sourceKind === 'whatsapp' ? 'WhatsApp' : 'Upload profissional'}
          </span>
          {media.senderFromMe && <span className="state-pill" data-s="published">próprio celular</span>}
          <span className="state-pill">rev #{media.editorialRevision ?? 0}</span>
          {media.width && media.height && <span className="state-pill">{media.width}×{media.height}</span>}
          {media.reactionState && (
            <span className="state-pill" data-s={media.reactionState === 'sent' ? 'published' : media.reactionState === 'failed' ? 'failed' : 'processing'}>
              Reação {media.reactionEmoji || ''}: {media.reactionState}
            </span>
          )}
        </div>

        <div className="adm-modal-actions">
          <button
            type="button"
            className="action gold"
            disabled={busy || media.hidden}
            onClick={() => onAction(media, media.featured ? 'unfeature' : 'feature')}
          >
            <Star fill={media.featured ? 'currentColor' : 'none'} />
            {media.featured ? 'Retirar destaque' : 'Destacar nos dois destinos'}
          </button>
          <button
            type="button"
            className="action secondary"
            disabled={busy}
            onClick={() => onAction(media, media.hidden ? 'restore' : 'hide')}
          >
            {media.hidden ? <Eye /> : <EyeOff />}
            {media.hidden ? 'Restaurar mídia' : 'Ocultar da galeria e telão'}
          </button>
          <button
            type="button"
            className="action secondary"
            disabled={busy}
            onClick={() => onAction(media, 'reprocess')}
          >
            <RefreshCw size={16} /> Reprocessar variantes
          </button>
        </div>

        <div ref={detailsSectionRef} className="adm-details-box" data-testid="modal-timestamps">
          <strong className="small">Identificação e horários (America/Sao_Paulo)</strong>
          <dl className="adm-dl">
            <dt>Remetente</dt>
            <dd>{sender}</dd>
            {media.originalFilename && (
              <>
                <dt>Arquivo privado</dt>
                <dd>{media.originalFilename}</dd>
              </>
            )}
            <dt>Captura (EXIF/Vídeo)</dt>
            <dd>{formatSaoPauloFull(ts.capturedAt)}</dd>
            {media.sourceKind === 'whatsapp' && (
              <>
                <dt>Envio (WhatsApp)</dt>
                <dd>{formatSaoPauloFull(ts.sentAt)}</dd>
              </>
            )}
            <dt>Recebimento</dt>
            <dd>{formatSaoPauloFull(ts.receivedAt || media.createdAt)}</dd>
            <dt>Publicação</dt>
            <dd>{formatSaoPauloFull(ts.publishedAt || media.publishedAt)}</dd>
            <dt>ID público</dt>
            <dd className="adm-mono">{media.id}</dd>
            {media.errorCode && (
              <>
                <dt>Erro</dt>
                <dd>{media.errorCode}</dd>
              </>
            )}
          </dl>
        </div>

        {media.whatsappInboxId && (
          <div ref={waSectionRef} className="wa-sheet-box">
            <strong className="small">Responder no WhatsApp (citado)</strong>
            <div className="admin-row-wrap">
              {QUICK_EMOJIS.map((em) => (
                <button key={em} type="button" className="mini-btn" onClick={() => void onReact(media.whatsappInboxId, em)}>
                  {em}
                </button>
              ))}
              <button type="button" className="mini-btn" onClick={() => void onReact(media.whatsappInboxId, 'remove')}>
                Remover reação
              </button>
            </div>
            <div className="admin-row-wrap">
              {(templates ?? []).slice(0, 3).map((tpl, idx) => (
                <button key={idx} type="button" className="mini-btn" onClick={() => setReplyDraft(tpl)}>
                  {tpl.slice(0, 34)}…
                </button>
              ))}
            </div>
            <div className="wa-reply-row">
              <input
                type="text"
                className="wa-input"
                placeholder="Resposta com emojis citada nesta mídia…"
                value={replyDraft}
                onChange={(e) => setReplyDraft(e.target.value)}
              />
              <button
                type="button"
                className="mini-btn gold"
                disabled={!replyDraft.trim()}
                onClick={async () => {
                  await onReply(media.whatsappInboxId, replyDraft.trim());
                  setReplyDraft('');
                }}
              >
                <Send size={13} /> Enviar
              </button>
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}
