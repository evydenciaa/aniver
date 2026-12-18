import React, {useEffect, useRef, useState} from 'react';
import {Eye, EyeOff, RefreshCw, Send, MonitorPlay, Trash2, Tv, X} from 'lucide-react';
import {formatDuration, formatSaoPauloFull, getSenderDisplay, getSenderRoleInfo} from './admin-media-store.js';
import {ERROR_CODE_LABELS, MEDIA_STATUS_LABELS, WA_INTENT_STATE_LABELS, labelOf} from './pt-br-labels.js';

const QUICK_EMOJIS = ['📸', '🕒', '❤️', '👍', '🎉'];

export function AdminMediaModal({
  media,
  initialMode = 'viewer',
  busy = false,
  canDelete = false,
  templates = [],
  onClose,
  onAction,
  onRequestDelete,
  onShowOnWall,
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
  const roleInfo = getSenderRoleInfo(media);
  const ts = media.timestamps || {};
  const durationLabel = media.type === 'video' ? formatDuration(media.durationMs) : null;
  const canShowOnWall = !media.hidden && media.processingStatus === 'ready' && media.safetyStatus === 'approved' && Boolean(media.publishedAt);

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
              {media.hidden ? 'Ocultada' : media.featured ? 'Só telão' : labelOf(MEDIA_STATUS_LABELS, media.processingStatus)}
            </h2>
            <p className="small muted">
              {sender} · {roleInfo.fullLabel}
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
            {roleInfo.badgeLabel}
          </span>
          {media.senderFromMe && <span className="state-pill" data-s="published">Conta própria</span>}
          <span className="state-pill" data-testid="modal-confirmed-version">
            Rev #{media.editorialRevision ?? 0} · Pub v{media.version ?? 0}
          </span>
          {media.width && media.height && <span className="state-pill">{media.width}×{media.height}</span>}
          {media.reactionState && (
            <span className="state-pill" data-s={media.reactionState === 'sent' ? 'published' : media.reactionState === 'failed' ? 'failed' : 'processing'}>
              Reação {media.reactionEmoji || ''}: {labelOf(WA_INTENT_STATE_LABELS, media.reactionState)}
            </span>
          )}
        </div>

        <div className="adm-modal-actions">
          {onShowOnWall && canShowOnWall && (
            <button
              type="button"
              className="action gold"
              data-testid="modal-show-now"
              disabled={busy}
              onClick={() => onShowOnWall(media)}
            >
              <Tv size={16} /> Exibir agora no telão
            </button>
          )}
          <button
            type="button"
            className="action gold"
            disabled={busy || media.hidden || !canShowOnWall}
            onClick={() => onAction(media, media.featured ? 'unfeature' : 'feature')}
          >
            <MonitorPlay />
            {media.featured ? 'Voltar à galeria' : 'Exclusiva do telão'}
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
          {canDelete && onRequestDelete && (
            <button
              type="button"
              className="action secondary adm-danger-btn"
              data-testid="modal-delete-btn"
              disabled={busy || !['ready', 'failed'].includes(media.processingStatus)}
              onClick={() => onRequestDelete(media.id)}
            >
              <Trash2 size={16} /> Excluir permanentemente
            </button>
          )}
        </div>

        <div ref={detailsSectionRef} className="adm-details-box" data-testid="modal-timestamps">
          <strong className="small">Identificação e horários (Horário de Brasília)</strong>
          <dl className="adm-dl">
            <dt>Enviado por</dt>
            <dd>{sender}</dd>
            <dt>Origem / Papel</dt>
            <dd>{roleInfo.fullLabel}</dd>
            {media.originalFilename && (
              <>
                <dt>Nome do arquivo</dt>
                <dd>{media.originalFilename}</dd>
              </>
            )}
            <dt>Data da captura</dt>
            <dd>{formatSaoPauloFull(ts.capturedAt)}</dd>
            {media.sourceKind === 'whatsapp' && (
              <>
                <dt>Envio no WhatsApp</dt>
                <dd>{formatSaoPauloFull(ts.sentAt)}</dd>
              </>
            )}
            <dt>Recebido em</dt>
            <dd>{formatSaoPauloFull(ts.receivedAt || media.createdAt)}</dd>
            <dt>Publicado em</dt>
            <dd>{formatSaoPauloFull(ts.publishedAt || media.publishedAt)}</dd>
            <dt>Código da mídia</dt>
            <dd className="adm-mono">{media.id}</dd>
            {media.errorCode && (
              <>
                <dt>Motivo da falha</dt>
                <dd>{labelOf(ERROR_CODE_LABELS, media.errorCode)}</dd>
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

