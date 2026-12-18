import React from 'react';
import {Activity, Globe, Lock, MessageSquare, RefreshCw, Send, Sparkles} from 'lucide-react';
import {formatSaoPauloCompact} from './admin-media-store.js';
import {
  AUDIT_LEVEL_LABELS,
  IGNORED_REASON_LABELS,
  QUEUE_LABELS,
  WA_INTENT_STATE_LABELS,
  WA_KIND_LABELS,
  formatAuditAction,
  formatAuditContextPt,
  formatBytesPt,
  formatDurationMsPt,
  labelOf,
} from './pt-br-labels.js';

const PROC_EMOJIS = ['🕒', '⏳'];
const AUTO_EMOJIS = ['📸', '📷', '❤️', '👍', '🎉'];
const QUICK_EMOJIS = ['📸', '🕒', '❤️', '👍', '🎉'];

export function AdminOpsPanel({
  user,
  diag,
  waStatus,
  waSettings,
  waMessages,
  waIntents,
  waKindFilter,
  onWaKindChange,
  templates,
  replyDrafts,
  onReplyDraftChange,
  autoReplyDraft,
  onAutoReplyDraftChange,
  onTriggerReconcile,
  onToggleAccessMode,
  onRefreshWhatsApp,
  onSaveWhatsAppSettings,
  onWhatsAppReact,
  onWhatsAppReply,
  auditLogs,
  auditSummary,
  auditLevel,
  onAuditLevelChange,
  auditCategory,
  onAuditCategoryChange,
  auditQuery,
  onAuditQueryChange,
  onRefreshAudit,
}) {
  const quotaPct = diag?.event?.quota_bytes > 0
    ? Math.round((diag.event.used_bytes / diag.event.quota_bytes) * 100)
    : 0;

  return (
    <div className="adm-ops-grid">
      <div className="admin-panel-card" data-testid="ops-queues-card">
        <div className="admin-row-wrap" style={{justifyContent: 'space-between'}}>
          <h2><Activity size={16} /> Filas e Saúde do Sistema</h2>
          <button type="button" className="mini-btn" onClick={() => void onTriggerReconcile()}>
            <RefreshCw size={13} /> Verificar agora
          </button>
        </div>
        <p className="small muted">
          Armazenamento: {formatBytesPt(diag?.event?.used_bytes)} / {formatBytesPt(diag?.event?.quota_bytes)} ({quotaPct}%) · Avisos ao vivo pendentes: {diag?.outbox_pending ?? 0} · Tarefas com falha: {diag?.failed_jobs ?? 0}
        </p>
        <p className="small muted">
          Verificação automática: {diag?.scheduler_last_run_at ? `última execução às ${formatSaoPauloCompact(diag.scheduler_last_run_at)}` : 'aguardando próximo ciclo (1 min)'}
        </p>
        <div className="admin-row-wrap">
          {Object.entries(diag?.queues ?? {}).map(([q, len]) => (
            <span key={q} className="state-pill" data-s={len > 0 ? 'processing' : 'published'}>
              {labelOf(QUEUE_LABELS, q)}: {len}
            </span>
          ))}
        </div>
        {user?.role === 'admin' && (
          <div className="policy-box" style={{justifyContent: 'space-between'}}>
            <span>
              {diag?.event?.access_mode === 'public_link' ? <Globe size={14} /> : <Lock size={14} />}{' '}
              Acesso à galeria: <strong>{diag?.event?.access_mode === 'public_link' ? 'Aberto por link' : 'Privado (só equipe)'}</strong>
            </span>
            <button type="button" className="mini-btn" onClick={() => void onToggleAccessMode()}>
              Alternar acesso
            </button>
          </div>
        )}
      </div>

      <div className="admin-panel-card" data-testid="ops-whatsapp-card">
        <div className="admin-row-wrap" style={{justifyContent: 'space-between'}}>
          <h2><Sparkles size={16} /> WhatsApp e Reações Automáticas</h2>
          <button type="button" className="mini-btn" onClick={() => void onRefreshWhatsApp(true)}>
            <RefreshCw size={13} /> Verificar conexão
          </button>
        </div>
        <div className="admin-row-wrap">
          <span className="state-pill" data-s={waStatus?.connected ? 'published' : 'processing'}>
            WhatsApp: {waStatus?.connected ? 'Conectado' : 'Verificando'}
          </span>
          <span className="state-pill" data-s={diag?.evogo?.live_outbound ? 'published' : 'processing'}>
            {diag?.evogo?.live_outbound ? 'Envio real ativo' : 'Modo simulação (não envia)'}
          </span>
          <span className="state-pill" data-s={diag?.evogo?.allow_from_me ? 'published' : 'processing'}>
            {diag?.evogo?.allow_from_me ? 'Próprio celular: fotos e vídeos ativos' : 'Próprio celular: desativado'}
          </span>
          {Object.entries(diag?.reaction_intents ?? {}).map(([st, count]) => (
            <span key={st} className="state-pill">
              Reações ({labelOf(WA_INTENT_STATE_LABELS, st)}): {count}
            </span>
          ))}
        </div>

        {waSettings && user?.role === 'admin' && (
          <div className="wa-settings-box">
            <div className="admin-row-wrap" style={{justifyContent: 'space-between'}}>
              <label className="small" style={{display: 'flex', alignItems: 'center', gap: 6}}>
                <input
                  type="checkbox"
                  checked={Boolean(waSettings.processing_reaction_enabled)}
                  onChange={(e) => void onSaveWhatsAppSettings({processing_reaction_enabled: e.target.checked})}
                />
                Reação ao receber foto ou vídeo
              </label>
              <div className="admin-row-wrap">
                {PROC_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    className={'mini-btn ' + (waSettings.processing_reaction_emoji === em ? 'gold' : '')}
                    onClick={() => void onSaveWhatsAppSettings({processing_reaction_emoji: em})}
                  >
                    {em}
                  </button>
                ))}
              </div>
            </div>
            <div className="admin-row-wrap" style={{justifyContent: 'space-between'}}>
              <label className="small" style={{display: 'flex', alignItems: 'center', gap: 6}}>
                <input
                  type="checkbox"
                  checked={Boolean(waSettings.reaction_enabled)}
                  onChange={(e) => void onSaveWhatsAppSettings({reaction_enabled: e.target.checked})}
                />
                Reação após publicado na galeria e telão
              </label>
              <div className="admin-row-wrap">
                {AUTO_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    className={'mini-btn ' + (waSettings.reaction_emoji === em ? 'gold' : '')}
                    onClick={() => void onSaveWhatsAppSettings({reaction_emoji: em})}
                  >
                    {em}
                  </button>
                ))}
              </div>
            </div>
            <label className="small" style={{display: 'flex', alignItems: 'center', gap: 6}}>
              <input
                type="checkbox"
                checked={Boolean(waSettings.auto_reply_text_enabled)}
                onChange={(e) => void onSaveWhatsAppSettings({auto_reply_text_enabled: e.target.checked})}
              />
              Enviar também resposta automática curta com emoji (opcional)
            </label>
            {waSettings.auto_reply_text_enabled && (
              <div className="wa-reply-row">
                <input
                  type="text"
                  className="wa-input"
                  value={autoReplyDraft}
                  onChange={(e) => onAutoReplyDraftChange(e.target.value)}
                />
                <button
                  type="button"
                  className="mini-btn gold"
                  onClick={() => void onSaveWhatsAppSettings({auto_reply_text_template: autoReplyDraft})}
                >
                  Salvar texto
                </button>
              </div>
            )}
          </div>
        )}

        <div className="admin-row-wrap" style={{justifyContent: 'space-between'}}>
          <h3><MessageSquare size={14} /> Mensagens recebidas no WhatsApp (privado)</h3>
          <div className="admin-row-wrap">
            {[['all', 'Tudo'], ['text', 'Textos'], ['image', 'Fotos'], ['video', 'Vídeos']].map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                className={'mini-btn ' + (waKindFilter === k ? 'gold' : '')}
                onClick={() => onWaKindChange(k)}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        {waMessages.length === 0 ? (
          <p className="small muted">Nenhuma mensagem do WhatsApp recebida ainda.</p>
        ) : (
          waMessages.map((m) => (
            <div key={m.id} className="wa-msg-card" data-testid="wa-inbox-item">
              <div className="wa-msg-head">
                {m.thumb_url && <img className="upload-row-thumb" src={m.thumb_url} alt="" loading="lazy" />}
                <div style={{flex: 1, minWidth: 0}}>
                  <div className="admin-row-wrap">
                    <span className="state-pill">{labelOf(WA_KIND_LABELS, m.kind)}</span>
                    {m.group_context && <span className="state-pill">{m.group_context}</span>}
                    {m.sender_name ? (
                      <span className="state-pill">{m.sender_name}</span>
                    ) : m.sender_tag && !m.from_me ? (
                      <span className="state-pill">Participante {m.sender_tag}</span>
                    ) : null}
                    {m.from_me && <span className="state-pill" data-s="published">Conta própria</span>}
                    {m.last_intent && (
                      <span
                        className="state-pill"
                        data-s={m.last_intent.state === 'sent' ? 'published' : m.last_intent.state === 'failed' ? 'failed' : 'processing'}
                      >
                        {m.last_intent.emoji || '💬'} {labelOf(WA_INTENT_STATE_LABELS, m.last_intent.state)}
                      </span>
                    )}
                    <small className="muted">{formatSaoPauloCompact(m.received_at)}</small>
                  </div>
                  <p className="small" style={{marginTop: 4}}>
                    {m.text_body || m.caption || (m.kind === 'video' ? 'Vídeo recebido no grupo' : 'Foto recebida no grupo')}
                  </p>
                </div>
              </div>
              <div className="admin-row-wrap">
                {QUICK_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    className="mini-btn"
                    data-testid={`wa-react-${em}`}
                    onClick={() => void onWhatsAppReact(m.id, em)}
                  >
                    {em}
                  </button>
                ))}
                {templates.slice(0, 2).map((tpl, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className="mini-btn"
                    onClick={() => onReplyDraftChange(m.id, tpl)}
                  >
                    {tpl.slice(0, 26)}…
                  </button>
                ))}
              </div>
              <div className="wa-reply-row">
                <input
                  type="text"
                  className="wa-input"
                  placeholder="Responder citando esta mensagem…"
                  value={replyDrafts[m.id] || ''}
                  onChange={(e) => onReplyDraftChange(m.id, e.target.value)}
                />
                <button
                  type="button"
                  className="mini-btn gold"
                  disabled={!(replyDrafts[m.id] || '').trim()}
                  onClick={() => void onWhatsAppReply(m.id, (replyDrafts[m.id] || '').trim())}
                >
                  <Send size={13} /> Responder
                </button>
              </div>
            </div>
          ))
        )}

        {waIntents.length > 0 && (
          <>
            <h3>Últimas reações e respostas enviadas</h3>
            <div className="wa-intent-list">
              {waIntents.slice(0, 12).map((it) => (
                <div key={it.id} className="policy-box" style={{justifyContent: 'space-between'}}>
                  <span className="small">
                    {it.emoji ? `${it.emoji} ` : '💬 '}
                    {it.preview_text || 'Envio no WhatsApp'}
                    {it.last_error ? ` · ${it.last_error}` : ''}
                  </span>
                  <span
                    className="state-pill"
                    data-s={it.state === 'sent' ? 'published' : it.state === 'failed' || it.state === 'unknown' ? 'failed' : 'processing'}
                  >
                    {labelOf(WA_INTENT_STATE_LABELS, it.state)}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="admin-panel-card adm-ops-span" data-testid="ops-audit-card">
        <div className="admin-row-wrap" style={{justifyContent: 'space-between'}}>
          <h2><Activity size={16} /> Registro de Atividades e Desempenho (24h)</h2>
          <button type="button" className="mini-btn" onClick={() => void onRefreshAudit()}>
            <RefreshCw size={13} /> Atualizar
          </button>
        </div>

        {auditSummary && (
          <>
            <div className="admin-row-wrap">
              <span className="state-pill" data-s="published">Normais: {auditSummary.by_level?.info ?? 0}</span>
              <span className="state-pill" data-s={(auditSummary.by_level?.warning ?? 0) > 0 ? 'processing' : undefined}>
                Alertas: {auditSummary.by_level?.warning ?? 0}
              </span>
              <span className="state-pill" data-s={(auditSummary.by_level?.error ?? 0) > 0 ? 'failed' : undefined}>
                Erros: {auditSummary.by_level?.error ?? 0}
              </span>
            </div>

            <div className="audit-metrics-grid">
              {[
                ['Processamento de foto', auditSummary.latency_ms?.photo_processing],
                ['Processamento de vídeo', auditSummary.latency_ms?.video_processing],
                ['Tempo total até publicar', auditSummary.latency_ms?.publication_e2e],
                ['Envio de reação (WhatsApp)', auditSummary.latency_ms?.whatsapp_outbound],
                ['Espera na fila de mídia', auditSummary.queue_wait_ms?.processing],
                ['Espera na fila de envio', auditSummary.queue_wait_ms?.whatsapp_outbound],
              ].map(([label, st]) => (
                <div key={label} className="audit-metric-box">
                  <span className="small muted">{label}</span>
                  <strong>{st && st.samples > 0 ? formatDurationMsPt(st.avg_ms) : '—'}</strong>
                  <small className="muted">
                    {st && st.samples > 0 ? `95% até ${formatDurationMsPt(st.p95_ms)} · ${st.samples} itens` : 'sem amostras em 24h'}
                  </small>
                </div>
              ))}
            </div>

            {Object.keys(auditSummary.ignored_by_reason ?? {}).length > 0 && (
              <div className="admin-row-wrap">
                <span className="small muted">Mensagens ignoradas:</span>
                {Object.entries(auditSummary.ignored_by_reason).map(([reason, count]) => (
                  <span key={reason} className="state-pill">
                    {labelOf(IGNORED_REASON_LABELS, reason)}: {count}
                  </span>
                ))}
              </div>
            )}
          </>
        )}

        <div className="admin-row-wrap">
          {[['all', 'Todos'], ['error', 'Erros'], ['warning', 'Alertas'], ['info', 'Normais']].map(([lvl, lbl]) => (
            <button
              key={lvl}
              type="button"
              className={'mini-btn ' + (auditLevel === lvl ? 'gold' : '')}
              onClick={() => onAuditLevelChange(lvl)}
            >
              {lbl}
            </button>
          ))}
        </div>

        <div className="admin-row-wrap">
          {[
            ['all', 'Tudo'],
            ['editorial', 'Moderação'],
            ['webhook', 'Recebimento WA'],
            ['processing', 'Processamento'],
            ['publication', 'Publicação'],
            ['realtime', 'Tempo real'],
            ['whatsapp_outbound', 'Envio WA'],
            ['upload', 'Envio câmera'],
            ['branding', 'Identidade'],
            ['auth', 'Acesso'],
          ].map(([cat, lbl]) => (
            <button
              key={cat}
              type="button"
              className={'mini-btn ' + (auditCategory === cat ? 'gold' : '')}
              onClick={() => onAuditCategoryChange(cat)}
            >
              {lbl}
            </button>
          ))}
        </div>

        <div className="wa-reply-row">
          <input
            type="text"
            className="wa-input"
            placeholder="Buscar por atividade, código da mídia ou rastreio…"
            value={auditQuery}
            onChange={(e) => onAuditQueryChange(e.target.value)}
          />
          {auditQuery && (
            <button type="button" className="mini-btn" onClick={() => onAuditQueryChange('')}>
              Limpar
            </button>
          )}
        </div>

        {auditLogs.length === 0 ? (
          <p className="small muted">Nenhuma atividade encontrada para este filtro.</p>
        ) : (
          <div className="audit-log-list" data-testid="audit-log-list">
            {auditLogs.map((log) => {
              const friendlyCtx = formatAuditContextPt(log.context);
              return (
                <div key={log.id} className="audit-log-row" data-level={log.level}>
                  <div className="admin-row-wrap" style={{justifyContent: 'space-between'}}>
                    <div className="admin-row-wrap">
                      <span
                        className="state-pill"
                        data-s={log.level === 'error' ? 'failed' : log.level === 'warning' ? 'processing' : 'published'}
                      >
                        {labelOf(AUDIT_LEVEL_LABELS, log.level)}
                      </span>
                      <strong className="audit-action-pt" title={`${log.category}.${log.action}`}>
                        {formatAuditAction(log.category, log.action)}
                      </strong>
                      {log.duration_ms !== null && (
                        <span className="state-pill">{formatDurationMsPt(log.duration_ms)}</span>
                      )}
                    </div>
                    <small className="muted">{formatSaoPauloCompact(log.created_at)}</small>
                  </div>
                  {(friendlyCtx || log.media_public_id || log.actor_username) && (
                    <div className="audit-meta small muted">
                      {log.actor_username && <span>Operador: {log.actor_name || log.actor_username}</span>}
                      {log.actor_username && (friendlyCtx || log.media_public_id) && ' · '}
                      {friendlyCtx}
                      {log.media_public_id && (friendlyCtx ? ' · ' : '')}
                      {log.media_public_id && <span>código {log.media_public_id.slice(0, 10)}</span>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
