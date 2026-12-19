import React, {useCallback, useEffect, useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Image as ImageIcon,
  MessageSquareText,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Tv,
  X,
  XCircle,
} from 'lucide-react';
import {PresentationHonoreesSignature} from '../../design-system/PartyBrand.jsx';
import {apiFetch} from '../api/client.js';
import {formatSaoPauloCompact} from './admin-media-store.js';
import {
  PRESENTATION_ERROR_LABELS,
  PRESENTATION_KIND_LABELS,
  PRESENTATION_REASON_LABELS,
  PRESENTATION_SOURCE_LABELS,
  PRESENTATION_STATE_LABELS,
  WALL_HEALTH_LABELS,
  labelOf,
} from './pt-br-labels.js';
import {
  MAX_IMAGE_CAPTION_CHARS,
  MAX_TEXT_NOTICE_CHARS,
  PRESENTATION_STYLES,
  computePresentationTypography,
  parsePresentationInput,
} from '../../features/wall/presentation-parser.js';

const DURATION_PRESETS = [5, 10, 15, 30, 60];

export function AdminPresentationsPanel({
  isAdmin,
  data,
  branding,
  stateFilter,
  onStateFilterChange,
  onRefresh,
  onCreate,
  onCancel,
  onRequeue,
  onSaveSettings,
  onSyncIdentity,
  onPairWall,
}) {
  const [kind, setKind] = useState('text_notice'); // text_notice | image_caption
  const [text, setText] = useState('');
  const [duration, setDuration] = useState(30);
  const [visualStyle, setVisualStyle] = useState('royal_gold');
  const [busy, setBusy] = useState(false);
  const [actionBusyId, setActionBusyId] = useState(null);

  // Published photo picker for image_caption
  const [selectedPhoto, setSelectedPhoto] = useState(null);
  const [photoQuery, setPhotoQuery] = useState('');
  const [photoOptions, setPhotoOptions] = useState([]);
  const [loadingPhotos, setLoadingPhotos] = useState(false);

  // Admin-only WhatsApp presentation settings draft
  const [phoneInput, setPhoneInput] = useState('');
  const [syncingIdentity, setSyncingIdentity] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  const items = data?.items ?? [];
  const counts = data?.counts ?? {};
  const settings = data?.settings ?? {};
  const officialTv = data?.official_tv ?? null;
  const showTimerOnWall = Boolean(settings.show_timer_on_wall);
  const showProgressOnWall = Boolean(settings.show_progress_on_wall);
  const eventBrand = branding
    ? {title: branding.title, honorees: branding.honorees ?? []}
    : {title: 'Celebração', honorees: []};

  const loadPhotoOptions = useCallback(async (q = '') => {
    setLoadingPhotos(true);
    try {
      const qs = new URLSearchParams({tab: 'published', type: 'image', limit: '24'});
      if (q.trim()) qs.set('q', q.trim());
      const res = await apiFetch(`/api/admin/media?${qs.toString()}`);
      setPhotoOptions(res?.items ?? []);
    } catch {} finally {
      setLoadingPhotos(false);
    }
  }, []);

  useEffect(() => {
    if (kind !== 'image_caption') return;
    const id = setTimeout(() => void loadPhotoOptions(photoQuery), 220);
    return () => clearTimeout(id);
  }, [kind, photoQuery, loadPhotoOptions]);

  const maxChars = kind === 'image_caption' ? MAX_IMAGE_CAPTION_CHARS : MAX_TEXT_NOTICE_CHARS;
  const charCount = Array.from(text).length;
  const parsedPreview = parsePresentationInput(text, {
    kind,
    explicitDuration: Number(duration),
    parsePrefix: false,
    defaultDuration: 30,
  });
  const previewText = parsedPreview.ok
    ? parsedPreview.text
    : (text.trim() || (kind === 'image_caption' ? 'Sua legenda aparecerá aqui no telão Full HD' : 'Sua mensagem aparecerá aqui em destaque no telão Full HD'));
  const {sizeTier} = computePresentationTypography(previewText, kind);

  const canSubmit = !busy
    && parsedPreview.ok
    && (kind === 'text_notice' || Boolean(selectedPhoto?.id));

  const submit = async (displayMode) => {
    if (!canSubmit) return;
    setBusy(true);
    try {
      const ok = await onCreate({
        kind,
        text,
        duration_seconds: Number(duration),
        parse_prefix: false,
        visual_style: visualStyle,
        display_mode: displayMode,
        media_id: kind === 'image_caption' ? selectedPhoto?.id : undefined,
      });
      if (ok) {
        setText('');
        if (kind === 'image_caption') setSelectedPhoto(null);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCancelClick = async (item) => {
    if (actionBusyId) return;
    setActionBusyId(item.id);
    try {
      await onCancel(item);
    } finally {
      setActionBusyId(null);
    }
  };

  const handleRequeueClick = async (item, mode) => {
    if (actionBusyId) return;
    setActionBusyId(item.id);
    try {
      await onRequeue(item, mode);
    } finally {
      setActionBusyId(null);
    }
  };

  const handleToggleWhatsApp = async () => {
    if (!isAdmin || savingSettings) return;
    setSavingSettings(true);
    try {
      await onSaveSettings({whatsapp_enabled: !settings.whatsapp_enabled});
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSavePhone = async (e) => {
    e.preventDefault();
    if (!isAdmin || savingSettings || !phoneInput.trim()) return;
    setSavingSettings(true);
    try {
      const ok = await onSaveSettings({authorized_phone: phoneInput.trim()});
      if (ok) setPhoneInput('');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSyncClick = async () => {
    if (!isAdmin || syncingIdentity) return;
    setSyncingIdentity(true);
    try {
      await onSyncIdentity();
    } finally {
      setSyncingIdentity(false);
    }
  };

  return (
    <div className="admin-panel-card adm-pres-panel" data-testid="admin-presentations-panel">
      <div className="adm-pres-head">
        <h2><Sparkles size={16} /> Apresentações no telão</h2>
        <div className="admin-row-wrap">
          <span className="state-pill" data-s={counts.active > 0 ? 'processing' : 'published'}>
            {counts.active ?? 0} ativa(s)
          </span>
          <button type="button" className="mini-btn" onClick={() => void onRefresh()}>
            <RefreshCw size={13} /> Atualizar
          </button>
        </div>
      </div>

      <p className="small muted" style={{margin: 0}}>
        Avisos informativos de exibição única para a TV oficial pareada — nunca entram no rodízio permanente nem vazam na galeria dos convidados.
      </p>

      {/* Official TV status banner */}
      <div
        className={'adm-pres-tv-banner ' + (!officialTv?.online ? 'is-warn' : '')}
        data-testid="pres-official-tv-status"
      >
        <div className="admin-row-wrap" style={{gap: 8}}>
          {officialTv?.online ? (
            <Tv size={15} style={{color: '#95ebb4'}} />
          ) : (
            <AlertTriangle size={15} style={{color: '#f5be72'}} />
          )}
          {officialTv ? (
            <span>
              <strong>TV oficial:</strong> {officialTv.player_id === 'tv-main' ? 'TV Principal' : officialTv.player_id}
              {' · '}
              <span className="state-pill" data-s={officialTv.online ? 'published' : 'failed'}>
                {labelOf(WALL_HEALTH_LABELS, officialTv.health)}
              </span>
              {' · '}sinal #{officialTv.heartbeat_seq} (há {officialTv.age_seconds}s)
            </span>
          ) : (
            <span>
              <strong>Nenhuma TV oficial pareada:</strong> avisos únicos aguardam na fila até parear o navegador da TV oficial.
            </span>
          )}
        </div>
        {onPairWall && (
          <button type="button" className="mini-btn gold" data-testid="pres-pair-tv-btn" onClick={onPairWall}>
            Parear este navegador como TV oficial
          </button>
        )}
      </div>

      {/* Kind switcher */}
      <div className="admin-row-wrap" role="tablist" aria-label="Tipo de apresentação">
        <button
          type="button"
          className={'mini-btn ' + (kind === 'text_notice' ? 'gold' : '')}
          data-testid="pres-kind-text"
          onClick={() => setKind('text_notice')}
        >
          <MessageSquareText size={14} /> Aviso de texto
        </button>
        <button
          type="button"
          className={'mini-btn ' + (kind === 'image_caption' ? 'gold' : '')}
          data-testid="pres-kind-image"
          onClick={() => setKind('image_caption')}
        >
          <ImageIcon size={14} /> Foto publicada + legenda
        </button>
      </div>

      {/* Published photo picker for image_caption */}
      {kind === 'image_caption' && (
        <div className="adm-pres-photo-picker" data-testid="pres-photo-picker">
          <div className="admin-row-wrap" style={{justifyContent: 'space-between'}}>
            <span className="small">
              {selectedPhoto
                ? `Foto selecionada (#${selectedPhoto.seq || selectedPhoto.id.slice(-6)})`
                : 'Selecione uma foto já publicada:'}
            </span>
            {selectedPhoto && (
              <button type="button" className="mini-btn" onClick={() => setSelectedPhoto(null)}>
                <X size={12} /> Trocar foto
              </button>
            )}
          </div>
          <div className="adm-search-box" style={{maxWidth: '100%'}}>
            <Search size={14} className="muted" />
            <input
              type="search"
              className="adm-search-input"
              placeholder="Filtrar fotos por remetente, operador ou arquivo…"
              value={photoQuery}
              onChange={(e) => setPhotoQuery(e.target.value)}
            />
          </div>
          {loadingPhotos ? (
            <p className="small muted">Carregando fotos publicadas…</p>
          ) : photoOptions.length === 0 ? (
            <p className="small muted">Nenhuma foto publicada disponível.</p>
          ) : (
            <div className="adm-pres-photo-grid">
              {photoOptions.map((m) => {
                const active = selectedPhoto?.id === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    className={'adm-pres-photo-opt ' + (active ? 'is-selected' : '')}
                    data-testid="pres-photo-option"
                    data-media-id={m.id}
                    onClick={() => setSelectedPhoto(m)}
                  >
                    <img src={m.thumb320 || m.thumb640 || m.src} alt="" loading="lazy" />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Composer + Live 16:9 Preview */}
      <div className="adm-pres-composer-grid">
        <div className="adm-pres-form">
          <label className="adm-field">
            <span>{kind === 'image_caption' ? 'Legenda da foto' : 'Mensagem para o telão'} ({charCount}/{maxChars})</span>
            <textarea
              className="wa-input adm-pres-textarea"
              data-testid="pres-text-input"
              rows={4}
              maxLength={maxChars + 40}
              placeholder={
                kind === 'image_caption'
                  ? 'Digite a legenda que acompanhará a foto no telão…'
                  : 'Ex.: Atenção convidados! O parabéns será às 22h no salão principal 🎉'
              }
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          {text.trim() !== '' && !parsedPreview.ok && (
            <div className="small" style={{color: '#ff9d9d'}} role="alert">
              {labelOf(PRESENTATION_ERROR_LABELS, parsedPreview.error)}
            </div>
          )}

          <div className="adm-field">
            <span><Clock size={12} /> Duração visível no telão (1 a 120 segundos)</span>
            <div className="admin-row-wrap">
              {DURATION_PRESETS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={'mini-btn ' + (Number(duration) === s ? 'gold' : '')}
                  data-testid={`pres-dur-${s}`}
                  onClick={() => setDuration(s)}
                >
                  {s}s
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={120}
                className="wa-input"
                style={{width: 78, flex: 'none'}}
                aria-label="Duração personalizada em segundos"
                data-testid="pres-dur-input"
                value={duration}
                onChange={(e) => setDuration(Math.max(1, Math.min(120, Number(e.target.value) || 1)))}
              />
            </div>
          </div>

          <div className="adm-field">
            <span>Visual Royal Duo</span>
            <div className="admin-row-wrap">
              {PRESENTATION_STYLES.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  className={'mini-btn ' + (visualStyle === st.id ? 'gold' : '')}
                  data-testid={`pres-style-${st.id}`}
                  title={st.description}
                  onClick={() => setVisualStyle(st.id)}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          <div className="admin-row-wrap" style={{paddingTop: 4}}>
            <button
              type="button"
              className="mini-btn"
              data-testid="pres-submit-next"
              disabled={!canSubmit}
              onClick={() => void submit('next_transition')}
            >
              <Send size={13} /> Apresentar na próxima transição
            </button>
            <button
              type="button"
              className="mini-btn gold"
              data-testid="pres-submit-now"
              disabled={!canSubmit}
              onClick={() => void submit('show_now')}
            >
              <Tv size={13} /> Exibir agora
            </button>
          </div>
        </div>

        {/* Live 16:9 Full HD proportional preview (strictly React text nodes, zero innerHTML, synced 1:1 with /tela) */}
        <div className="adm-pres-preview-wrap">
          <span className="small muted">Prévia Full HD (1920×1080) · {duration}s · exibição única</span>
          <div className="adm-pres-preview-stage" data-testid="pres-live-preview">
            <div
              className={
                `wall-pres-preview-canvas ${kind === 'image_caption' ? 'wall-pres-image-caption' : 'wall-pres-text'} is-style-${visualStyle}`
              }
              data-size={sizeTier}
            >
              <div className="wall-pres-frame" aria-hidden="true" />
              {kind === 'image_caption' ? (
                <>
                  {showTimerOnWall && (
                    <span className="wall-pres-timer-pill is-floating" aria-hidden="true">{duration}s</span>
                  )}
                  <div className="wall-pres-photo-stage">
                    {selectedPhoto ? (
                      <img className="wall-pres-photo" src={selectedPhoto.thumb640 || selectedPhoto.src} alt="" />
                    ) : (
                      <div className="adm-pres-photo-empty">Selecione uma foto publicada</div>
                    )}
                  </div>
                  <div className="wall-pres-caption-bar">
                    <div className="wall-pres-caption-stage">
                      <p className="wall-pres-caption-text">{previewText}</p>
                    </div>
                    <footer className="wall-pres-foot is-caption-foot" aria-hidden="true">
                      <PresentationHonoreesSignature event={eventBrand} />
                    </footer>
                    {showProgressOnWall && (
                      <div className="wall-pres-progress" aria-hidden="true">
                        <div className="wall-pres-progress-fill" style={{transform: 'scaleX(0.45)'}} />
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div className="wall-pres-card">
                    <header className="wall-pres-top">
                      <div className="wall-pres-orn-top" aria-hidden="true" />
                      {showTimerOnWall && (
                        <span className="wall-pres-timer-pill" aria-hidden="true">{duration}s</span>
                      )}
                    </header>
                    <div className="wall-pres-body-stage">
                      <p className="wall-pres-body">{previewText}</p>
                    </div>
                    <footer className="wall-pres-foot" aria-hidden="true">
                      <PresentationHonoreesSignature event={eventBrand} />
                    </footer>
                  </div>
                  {showProgressOnWall && (
                    <div className="wall-pres-progress" aria-hidden="true">
                      <div className="wall-pres-progress-fill" style={{transform: 'scaleX(0.45)'}} />
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Queue & History List */}
      <div className="adm-pres-list-head">
        <h3>Fila e histórico de apresentações</h3>
        <div className="chips adm-chips" aria-label="Filtro de estado das apresentações">
          {[
            ['active', `Ativas (${counts.active ?? 0})`],
            ['all', `Todas (${counts.total ?? 0})`],
            ['waiting_media', `Aguardando foto (${counts.waiting_media ?? 0})`],
            ['queued', `Na fila (${counts.queued ?? 0})`],
            ['displaying', `Em exibição (${counts.displaying ?? 0})`],
            ['completed', `Concluídas (${counts.completed ?? 0})`],
            ['interrupted', `Interrompidas (${counts.interrupted ?? 0})`],
            ['history', 'Encerradas'],
          ].map(([val, lbl]) => (
            <button
              key={val}
              type="button"
              data-testid={`pres-filter-${val}`}
              aria-pressed={stateFilter === val}
              onClick={() => onStateFilterChange(val)}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {items.length === 0 ? (
        <p className="small muted">Nenhuma apresentação neste filtro.</p>
      ) : (
        <div className="adm-pres-list" data-testid="pres-list">
          {items.map((item) => {
            const isActive = ['waiting_media', 'queued', 'displaying'].includes(item.state);
            const pillState = item.state === 'completed'
              ? 'published'
              : item.state === 'cancelled' || item.state === 'expired' || item.state === 'interrupted'
                ? 'failed'
                : 'processing';
            const visibleSecStr = item.actual_visible_ms !== null && item.actual_visible_ms !== undefined
              ? `${(Number(item.actual_visible_ms) / 1000).toFixed(1).replace('.', ',')}s visíveis`
              : null;
            return (
              <div key={item.id} className="adm-pres-row" data-testid="pres-row" data-presentation-id={item.id} data-state={item.state}>
                {item.thumb_url && (
                  <img className="adm-pres-row-thumb" src={item.thumb_url} alt="" loading="lazy" />
                )}
                <div className="adm-pres-row-main">
                  <div className="adm-pres-row-meta">
                    <span className="state-pill" data-s={pillState}>
                      {labelOf(PRESENTATION_STATE_LABELS, item.state)}
                    </span>
                    <span className="small muted">
                      {labelOf(PRESENTATION_KIND_LABELS, item.kind)} · {labelOf(PRESENTATION_SOURCE_LABELS, item.source)} · {item.duration_seconds}s solicitados
                      {visibleSecStr ? ` · ${visibleSecStr}` : ''}
                      {item.display_mode === 'show_now' ? ' · Exibir agora' : ''}
                    </span>
                    {item.created_at && (
                      <span className="small muted">{formatSaoPauloCompact(item.created_at)}</span>
                    )}
                  </div>
                  <p className="adm-pres-row-text">{item.text}</p>
                  <div className="small muted adm-pres-row-foot">
                    {item.actor_username && <span>Por {item.actor_name || item.actor_username}</span>}
                    {item.tv_player_id && item.completed_at && (
                      <span>
                        <CheckCircle2 size={12} style={{verticalAlign: '-2px'}} /> Concluída na TV oficial
                        {visibleSecStr ? ` (${visibleSecStr})` : ''}
                      </span>
                    )}
                    {item.tv_player_id && item.state === 'displaying' && (
                      <span><Tv size={12} style={{verticalAlign: '-2px'}} /> Em exibição confirmada na TV oficial</span>
                    )}
                    {item.state === 'queued' && !item.tv_player_id && (
                      <span>Aguardando TV oficial pareada</span>
                    )}
                    {item.cancelled_reason && (
                      <span>Motivo: {labelOf(PRESENTATION_REASON_LABELS, item.cancelled_reason)}</span>
                    )}
                  </div>
                </div>
                <div className="adm-pres-row-actions">
                  {isActive && (
                    <button
                      type="button"
                      className="mini-btn"
                      data-testid="pres-cancel-btn"
                      disabled={actionBusyId === item.id}
                      onClick={() => void handleCancelClick(item)}
                    >
                      <XCircle size={13} /> Cancelar
                    </button>
                  )}
                  <button
                    type="button"
                    className="mini-btn"
                    data-testid="pres-requeue-btn"
                    disabled={actionBusyId === item.id}
                    onClick={() => void handleRequeueClick(item, 'next_transition')}
                  >
                    <RotateCcw size={13} /> Reexibir
                  </button>
                  <button
                    type="button"
                    className="mini-btn gold"
                    data-testid="pres-requeue-now-btn"
                    disabled={actionBusyId === item.id}
                    onClick={() => void handleRequeueClick(item, 'show_now')}
                  >
                    <Tv size={13} /> Agora
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Admin-only WhatsApp account authorization box */}
      <div className="wa-settings-box" data-testid="pres-wa-settings">
        <div className="admin-row-wrap" style={{justifyContent: 'space-between'}}>
          <strong><ShieldCheck size={14} style={{verticalAlign: '-2px'}} /> Apresentações via WhatsApp (conta própria autorizada)</strong>
          <span className="state-pill" data-s={settings.whatsapp_enabled ? 'published' : 'failed'}>
            {settings.whatsapp_enabled ? 'Ativado' : 'Desativado'}
          </span>
        </div>
        <p className="small muted" style={{margin: 0}}>
          Telefone autorizado: <strong>{settings.authorized_phone_configured ? settings.authorized_phone_masked : 'Não configurado'}</strong>
          {' · '}Identidade LID verificada: <strong>{(settings.authorized_lids_count ?? 0) > 0 ? `Sim (${settings.authorized_lids_count})` : 'Pendente'}</strong>
          {settings.identity_synced_at ? ` · Sincronizado ${formatSaoPauloCompact(settings.identity_synced_at)}` : ''}
        </p>
        {isAdmin ? (
          <>
            <div className="admin-row-wrap">
              <button
                type="button"
                className={'mini-btn ' + (settings.whatsapp_enabled ? 'gold' : '')}
                data-testid="pres-wa-toggle"
                disabled={savingSettings}
                onClick={() => void handleToggleWhatsApp()}
              >
                {settings.whatsapp_enabled ? 'Desativar recebimento via WhatsApp' : 'Ativar recebimento via WhatsApp'}
              </button>
              <button
                type="button"
                className="mini-btn"
                data-testid="pres-wa-sync"
                disabled={syncingIdentity || !settings.authorized_phone_configured}
                onClick={() => void handleSyncClick()}
              >
                <RefreshCw size={13} /> {syncingIdentity ? 'Sincronizando…' : 'Sincronizar identidade conectada'}
              </button>
            </div>
            <div className="adm-branding-checks">
              <label className="small">
                <input
                  type="checkbox"
                  data-testid="pres-toggle-wall-timer"
                  checked={showTimerOnWall}
                  disabled={savingSettings}
                  onChange={() => void onSaveSettings({show_timer_on_wall: !showTimerOnWall})}
                />
                Mostrar contador regressivo no telão
              </label>
              <label className="small">
                <input
                  type="checkbox"
                  data-testid="pres-toggle-wall-progress"
                  checked={showProgressOnWall}
                  disabled={savingSettings}
                  onChange={() => void onSaveSettings({show_progress_on_wall: !showProgressOnWall})}
                />
                Mostrar barra de progresso no telão
              </label>
              <label className="small">
                Validade na fila:&nbsp;
                <select
                  aria-label="Validade dos avisos na fila"
                  value={settings.default_ttl_minutes ?? 30}
                  disabled={savingSettings}
                  onChange={(e) => void onSaveSettings({default_ttl_minutes: Number(e.target.value)})}
                >
                  {[15, 30, 60, 120].map((m) => (
                    <option key={m} value={m}>{m} min</option>
                  ))}
                </select>
              </label>
            </div>
            <form className="wa-reply-row" onSubmit={handleSavePhone}>
              <input
                type="tel"
                className="wa-input"
                data-testid="pres-wa-phone-input"
                placeholder="Atualizar telefone autorizado (ex.: 5548...)"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
              />
              <button type="submit" className="mini-btn" disabled={savingSettings || !phoneInput.trim()}>
                Salvar telefone
              </button>
            </form>
          </>
        ) : (
          <p className="small muted" style={{margin: 0}}>
            Somente administradores podem alterar a configuração da conta WhatsApp autorizada.
          </p>
        )}
      </div>
    </div>
  );
}
