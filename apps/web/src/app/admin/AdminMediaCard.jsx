import React from 'react';
import {
  AlertTriangle,
  Check,
  CheckSquare,
  Clock,
  Eye,
  EyeOff,
  Film,
  Loader2,
  Maximize2,
  MessageSquare,
  MoreVertical,
  Play,
  Square,
  MonitorPlay,
  Trash2,
  Tv,
  Upload,
} from 'lucide-react';
import {responsiveMedia} from '../../features/gallery/feed/model.js';
import {formatDuration, formatSaoPauloCompact, formatSaoPauloFull, getSenderDisplay, getSenderRoleInfo} from './admin-media-store.js';
import {ERROR_CODE_LABELS, WA_INTENT_STATE_LABELS, labelOf} from './pt-br-labels.js';

function AdminMediaCardInner({
  media,
  busy,
  confirmedVersion,
  selectMode = false,
  selected = false,
  onToggleSelect,
  onQuickAction,
  onShowOnWall,
  onOpenModal,
  canDelete = false,
}) {
  const isVideo = media.type === 'video';
  const asset = responsiveMedia(media, {poster: isVideo, grid: true});
  const durationLabel = isVideo ? formatDuration(media.durationMs) : null;
  const sender = getSenderDisplay(media);
  const roleInfo = getSenderRoleInfo(media);
  const receivedIso = media.timestamps?.receivedAt || media.createdAt;
  const receivedLabel = formatSaoPauloCompact(receivedIso);
  const receivedFull = formatSaoPauloFull(receivedIso);
  const capturedFull = media.timestamps?.capturedAt ? formatSaoPauloFull(media.timestamps.capturedAt) : null;
  const timeTooltip = capturedFull && capturedFull !== '—' && capturedFull !== receivedFull
    ? `Recebido: ${receivedFull} · Captura: ${capturedFull} (Brasília)`
    : `Recebido em ${receivedFull} (Horário de Brasília)`;
  const isProcessing = ['received', 'downloading', 'queued', 'processing', 'retrying'].includes(media.processingStatus);
  const isFailed = media.processingStatus === 'failed' || media.safetyStatus === 'quarantined';
  const isWa = media.sourceKind === 'whatsapp';
  const isConfirmed = Boolean(confirmedVersion);
  const canShowOnWall = !media.hidden && media.processingStatus === 'ready' && media.safetyStatus === 'approved' && Boolean(media.publishedAt);

  return (
    <article
      className={
        'adm-card'
        + (media.hidden ? ' is-hidden' : '')
        + (media.featured && !media.hidden ? ' is-featured' : '')
        + (isFailed ? ' is-failed' : '')
        + (isConfirmed ? ' is-confirmed' : '')
        + (selected ? ' is-selected' : '')
      }
      data-testid="admin-media-card"
      data-media-id={media.id}
      data-hidden={String(Boolean(media.hidden))}
      data-featured={String(Boolean(media.featured))}
      data-revision={String(media.editorialRevision ?? 0)}
      data-confirmed-revision={confirmedVersion ? String(confirmedVersion.revision) : ''}
      data-source={media.sourceKind || 'unknown'}
      data-sender-role={roleInfo.role}
      data-type={media.type}
    >
      <div
        className="adm-card-thumb"
        role="button"
        tabIndex={0}
        aria-label={selectMode ? `Selecionar mídia de ${sender}` : `Abrir visualização de ${sender}`}
        onClick={() => (selectMode ? onToggleSelect?.(media.id) : onOpenModal(media.id, 'viewer'))}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (selectMode) onToggleSelect?.(media.id);
            else onOpenModal(media.id, 'viewer');
          }
        }}
      >
        {asset.src ? (
          <img
            src={asset.src}
            srcSet={asset.srcSet}
            sizes="(max-width: 639px) 48vw, (max-width: 959px) 32vw, (max-width: 1279px) 24vw, 18vw"
            alt=""
            loading="lazy"
            decoding="async"
          />
        ) : (
          <div className="adm-card-placeholder">
            {isVideo ? <Film size={24} /> : isFailed ? <AlertTriangle size={24} /> : <Clock size={22} />}
            <span>{isFailed ? 'Falha' : isProcessing ? 'Processando…' : isVideo ? 'Vídeo' : 'Sem prévia'}</span>
          </div>
        )}

        <div className="adm-card-top-left">
          {selectMode && (
            <span className={'adm-badge select' + (selected ? ' is-checked' : '')} data-testid="card-select-indicator">
              {selected ? <CheckSquare size={12} /> : <Square size={12} />}
            </span>
          )}
          <span
            className={'adm-badge source' + (roleInfo.role === 'own_account' ? ' own' : '')}
            title={roleInfo.fullLabel}
          >
            {isWa ? roleInfo.badgeLabel : <><Upload size={10} /> {roleInfo.badgeLabel}</>}
          </span>
          {isVideo && (
            <span className="adm-badge video" data-testid="card-duration">
              <Play size={10} fill="currentColor" /> {durationLabel || 'Vídeo'}
            </span>
          )}
        </div>

        <div className="adm-card-top-right">
          {isConfirmed && (
            <span
              className="adm-badge ok"
              data-testid="card-confirmed-badge"
              title={`Confirmado pelo servidor (revisão #${confirmedVersion.revision} · versão pública v${confirmedVersion.publicVersion})`}
            >
              <Check size={10} /> v{confirmedVersion.revision}
            </span>
          )}
          {media.featured && !media.hidden && (
            <span className="adm-badge star" title="Exclusiva do telão">
              <MonitorPlay size={11} /> Só telão
            </span>
          )}
          {media.hidden && (
            <span className="adm-badge hidden" title="Ocultada da galeria e telão">
              <EyeOff size={11} /> Oculta
            </span>
          )}
          {isProcessing && (
            <span className="adm-badge proc" title="Em processamento">
              <Loader2 size={11} className="adm-spin" />
            </span>
          )}
          {isFailed && (
            <span className="adm-badge err" title={labelOf(ERROR_CODE_LABELS, media.errorCode, 'Falha no processamento')}>
              <AlertTriangle size={11} />
            </span>
          )}
        </div>

        {busy && (
          <div className="adm-card-busy" aria-label="Aplicando ação">
            <Loader2 size={18} className="adm-spin" />
          </div>
        )}
      </div>

      <div className="adm-card-meta">
        <div className="adm-card-sender-row">
          <strong className="adm-card-sender" data-testid="card-sender" title={media.originalFilename || sender}>
            {sender}
          </strong>
          {media.reactionEmoji && (
            <span className="adm-card-emoji" title={`Reação no WhatsApp: ${labelOf(WA_INTENT_STATE_LABELS, media.reactionState, 'Enviada')}`}>
              {media.reactionEmoji}
            </span>
          )}
        </div>
        <div className="adm-card-sub">
          <span data-testid="card-time" title={timeTooltip}>
            {receivedLabel}
          </span>
          {media.originalFilename && (
            <span className="adm-card-file" title={media.originalFilename}>
              · {media.originalFilename}
            </span>
          )}
        </div>
      </div>

      <div className="adm-card-actions" role="group" aria-label="Moderação rápida">
        <button
          type="button"
          className={'adm-act-btn' + (media.hidden ? ' is-restore' : ' is-hide')}
          data-testid="card-toggle-hide"
          disabled={busy}
          title={media.hidden ? 'Restaurar na galeria e telão' : 'Ocultar da galeria e telão'}
          aria-label={media.hidden ? 'Restaurar mídia' : 'Ocultar mídia'}
          onClick={() => onQuickAction(media, media.hidden ? 'restore' : 'hide')}
        >
          {media.hidden ? <Eye size={15} /> : <EyeOff size={15} />}
        </button>

        <button
          type="button"
          className={'adm-act-btn' + (media.featured && !media.hidden ? ' is-gold' : '')}
          data-testid="card-toggle-feature"
          disabled={busy || media.hidden || !canShowOnWall}
          title={media.featured ? 'Voltar à galeria e ao rodízio normal' : 'Exclusiva do telão (inserção recorrente)'}
          aria-label={media.featured ? 'Retirar exclusividade do telão' : 'Tornar exclusiva do telão'}
          onClick={() => onQuickAction(media, media.featured ? 'unfeature' : 'feature')}
        >
          <MonitorPlay size={15} />
        </button>

        {onShowOnWall && (
          <button
            type="button"
            className="adm-act-btn"
            data-testid="card-show-now"
            disabled={busy || !canShowOnWall}
            title={canShowOnWall ? 'Exibir agora no telão' : 'Disponível apenas para mídias publicadas e visíveis'}
            aria-label="Exibir agora no telão"
            onClick={() => onShowOnWall(media)}
          >
            <Tv size={15} />
          </button>
        )}

        <button
          type="button"
          className="adm-act-btn"
          data-testid="card-open-viewer"
          title="Abrir visualização ampliada"
          aria-label="Visualizar mídia"
          onClick={() => onOpenModal(media.id, 'viewer')}
        >
          <Maximize2 size={15} />
        </button>

        {media.whatsappInboxId ? (
          <button
            type="button"
            className="adm-act-btn"
            data-testid="card-open-whatsapp"
            title="Reagir ou responder no WhatsApp"
            aria-label="WhatsApp"
            onClick={() => onOpenModal(media.id, 'whatsapp')}
          >
            <MessageSquare size={15} />
          </button>
        ) : null}

        <button
          type="button"
          className="adm-act-btn"
          data-testid="card-open-more"
          title="Detalhes, horários e reprocessamento"
          aria-label="Mais opções"
          onClick={() => onOpenModal(media.id, 'details')}
        >
          <MoreVertical size={15} />
        </button>

        {canDelete && (
          <button
            type="button"
            className="adm-act-btn is-delete"
            data-testid="card-delete"
            disabled={busy || !['ready', 'failed'].includes(media.processingStatus)}
            title="Excluir permanentemente"
            aria-label="Excluir permanentemente"
            onClick={() => onOpenModal(media.id, 'delete')}
          >
            <Trash2 size={15} />
          </button>
        )}
      </div>
    </article>
  );
}

export const AdminMediaCard = React.memo(AdminMediaCardInner);

