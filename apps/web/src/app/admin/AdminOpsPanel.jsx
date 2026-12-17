import React from 'react';
import {Activity, Globe, Lock, MessageSquare, RefreshCw, Send, Sparkles} from 'lucide-react';
import {formatSaoPauloCompact} from './admin-media-store.js';

const PROC_EMOJIS = ['🕒', '⏳'];
const AUTO_EMOJIS = ['📸', '📷', '❤️', '👍', '🎉'];
const QUICK_EMOJIS = ['📸', '🕒', '❤️', '👍', '🎉'];

function fmtStorage(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 ** 3) return (n / 1024 ** 3).toFixed(2) + ' GiB';
  if (n >= 1024 ** 2) return (n / 1024 ** 2).toFixed(1) + ' MiB';
  return Math.round(n / 1024) + ' KiB';
}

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
          <h2><Activity size={16} /> Filas e Saúde na VPS</h2>
          <button type="button" className="mini-btn" onClick={() => void onTriggerReconcile()}>
            <RefreshCw size={13} /> Reconciliar agora
          </button>
        </div>
        <p className="small muted">
          Armazenamento: {fmtStorage(diag?.event?.used_bytes)} / {fmtStorage(diag?.event?.quota_bytes)} ({quotaPct}%) · Outbox: {diag?.outbox_pending ?? 0} · Failed jobs: {diag?.failed_jobs ?? 0}
        </p>
        <p className="small muted">
          Scheduler reconciler: {diag?.scheduler_last_run_at ? `último tick ${formatSaoPauloCompact(diag.scheduler_last_run_at)}` : 'aguardando próximo tick (1 min)'}
        </p>
        <div className="admin-row-wrap">
          {Object.entries(diag?.queues ?? {}).map(([q, len]) => (
            <span key={q} className="state-pill" data-s={len > 0 ? 'processing' : 'published'}>
              {q}: {len}
            </span>
          ))}
        </div>
        {user?.role === 'admin' && (
          <div className="policy-box" style={{justifyContent: 'space-between'}}>
            <span>
              {diag?.event?.access_mode === 'public_link' ? <Globe size={14} /> : <Lock size={14} />}{' '}
              Acesso público: <strong>{diag?.event?.access_mode === 'public_link' ? 'Liberado (link)' : 'Privado'}</strong>
            </span>
            <button type="button" className="mini-btn" onClick={() => void onToggleAccessMode()}>
              Alternar acesso
            </button>
          </div>
        )}
      </div>

      <div className="admin-panel-card" data-testid="ops-whatsapp-card">
        <div className="admin-row-wrap" style={{justifyContent: 'space-between'}}>
          <h2><Sparkles size={16} /> Respostas com Emojis (Evolution Go 0.7.3)</h2>
          <button type="button" className="mini-btn" onClick={() => void onRefreshWhatsApp(true)}>
            <RefreshCw size={13} /> Status
          </button>
        </div>
        <div className="admin-row-wrap">
          <span className="state-pill" data-s={waStatus?.connected ? 'published' : 'processing'}>
            Instância: {waStatus?.connected ? 'conectada' : (waStatus?.state || 'verificando')}
          </span>
          <span className="state-pill" data-s={diag?.evogo?.live_outbound ? 'published' : 'processing'}>
            {diag?.evogo?.live_outbound ? 'Envio real ATIVO' : 'Modo DRY-RUN seguro'}
          </span>
          <span className="state-pill" data-s={diag?.evogo?.allow_from_me ? 'published' : 'processing'}>
            {diag?.evogo?.allow_from_me ? 'Celular conectado: fotos/vídeos ON' : 'Celular conectado: OFF'}
          </span>
          {Object.entries(diag?.reaction_intents ?? {}).map(([st, count]) => (
            <span key={st} className="state-pill">intents {st}: {count}</span>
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
                Reação ao recepcionar foto/vídeo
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
                Reação após processado e publicado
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
          <h3><MessageSquare size={14} /> Inbox WhatsApp (privado)</h3>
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
          <p className="small muted">Nenhuma mensagem WhatsApp recebida ainda.</p>
        ) : (
          waMessages.map((m) => (
            <div key={m.id} className="wa-msg-card" data-testid="wa-inbox-item">
              <div className="wa-msg-head">
                {m.thumb_url && <img className="upload-row-thumb" src={m.thumb_url} alt="" loading="lazy" />}
                <div style={{flex: 1, minWidth: 0}}>
                  <div className="admin-row-wrap">
                    <span className="state-pill">{m.kind}</span>
                    {m.sender_name && <span className="state-pill">{m.sender_name}</span>}
                    {m.from_me && <span className="state-pill" data-s="published">próprio celular</span>}
                    {m.last_intent && (
                      <span
                        className="state-pill"
                        data-s={m.last_intent.state === 'sent' ? 'published' : m.last_intent.state === 'failed' ? 'failed' : 'processing'}
                      >
                        {m.last_intent.emoji || '💬'} {m.last_intent.state}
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
                  placeholder="Responder citado com emojis…"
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
            <h3>Últimos envios na fila reaction</h3>
            <div className="wa-intent-list">
              {waIntents.slice(0, 12).map((it) => (
                <div key={it.id} className="policy-box" style={{justifyContent: 'space-between'}}>
                  <span className="small">
                    {it.emoji ? `${it.emoji} ` : '💬 '}
                    {it.preview_text || it.purpose}
                    {it.last_error ? ` · ${it.last_error}` : ''}
                  </span>
                  <span
                    className="state-pill"
                    data-s={it.state === 'sent' ? 'published' : it.state === 'failed' || it.state === 'unknown' ? 'failed' : 'processing'}
                  >
                    {it.state}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="admin-panel-card adm-ops-span" data-testid="ops-audit-card">
        <div className="admin-row-wrap" style={{justifyContent: 'space-between'}}>
          <h2><Activity size={16} /> Logs de Auditoria &amp; Telemetria (24h)</h2>
          <button type="button" className="mini-btn" onClick={() => void onRefreshAudit()}>
            <RefreshCw size={13} /> Atualizar
          </button>
        </div>

        {auditSummary && (
          <>
            <div className="admin-row-wrap">
              <span className="state-pill" data-s="published">info: {auditSummary.by_level?.info ?? 0}</span>
              <span className="state-pill" data-s={(auditSummary.by_level?.warning ?? 0) > 0 ? 'processing' : undefined}>
                alertas: {auditSummary.by_level?.warning ?? 0}
              </span>
              <span className="state-pill" data-s={(auditSummary.by_level?.error ?? 0) > 0 ? 'failed' : undefined}>
                erros: {auditSummary.by_level?.error ?? 0}
              </span>
            </div>

            <div className="audit-metrics-grid">
              {[
                ['Foto (libvips)', auditSummary.latency_ms?.photo_processing],
                ['Vídeo (FFmpeg)', auditSummary.latency_ms?.video_processing],
                ['Publicação E2E', auditSummary.latency_ms?.publication_e2e],
                ['WA Reação', auditSummary.latency_ms?.whatsapp_outbound],
                ['Espera fila proc.', auditSummary.queue_wait_ms?.processing],
                ['Espera fila WA/WS', auditSummary.queue_wait_ms?.whatsapp_outbound],
              ].map(([label, st]) => (
                <div key={label} className="audit-metric-box">
                  <span className="small muted">{label}</span>
                  <strong>{st && st.samples > 0 ? `${st.avg_ms} ms` : '—'}</strong>
                  <small className="muted">
                    {st && st.samples > 0 ? `p95 ${st.p95_ms} ms · n=${st.samples}` : 'sem amostras 24h'}
                  </small>
                </div>
              ))}
            </div>

            {Object.keys(auditSummary.ignored_by_reason ?? {}).length > 0 && (
              <div className="admin-row-wrap">
                <span className="small muted">Webhooks ignorados:</span>
                {Object.entries(auditSummary.ignored_by_reason).map(([reason, count]) => (
                  <span key={reason} className="state-pill">{reason}: {count}</span>
                ))}
              </div>
            )}
          </>
        )}

        <div className="admin-row-wrap">
          {[['all', 'Todos'], ['error', 'Erros'], ['warning', 'Alertas'], ['info', 'Info']].map(([lvl, lbl]) => (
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
            ['webhook', 'Webhook'],
            ['download', 'Download'],
            ['processing', 'Processamento'],
            ['publication', 'Publicação'],
            ['realtime', 'Realtime'],
            ['whatsapp_outbound', 'WA Saída'],
            ['upload', 'Upload'],
            ['auth', 'Auth'],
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
            placeholder="Filtrar por action, media_id ou correlation_id…"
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
          <p className="small muted">Nenhum evento de auditoria para este filtro.</p>
        ) : (
          <div className="audit-log-list" data-testid="audit-log-list">
            {auditLogs.map((log) => {
              const ctxEntries = Object.entries(log.context ?? {})
                .filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && v.length === 0))
                .slice(0, 8)
                .map(([k, v]) => `${k}=${Array.isArray(v) ? v.join(',') : typeof v === 'object' ? JSON.stringify(v) : String(v)}`);
              return (
                <div key={log.id} className="audit-log-row" data-level={log.level}>
                  <div className="admin-row-wrap" style={{justifyContent: 'space-between'}}>
                    <div className="admin-row-wrap">
                      <span
                        className="state-pill"
                        data-s={log.level === 'error' ? 'failed' : log.level === 'warning' ? 'processing' : 'published'}
                      >
                        {log.level}
                      </span>
                      <strong className="audit-action">{log.category}.{log.action}</strong>
                      {log.duration_ms !== null && <span className="state-pill">{log.duration_ms} ms</span>}
                    </div>
                    <small className="muted">{formatSaoPauloCompact(log.created_at)}</small>
                  </div>
                  <div className="audit-meta small muted">
                    {log.media_public_id && <span>media={log.media_public_id.slice(0, 12)} </span>}
                    {log.inbox_id !== null && <span>inbox=#{log.inbox_id} </span>}
                    {ctxEntries.join(' · ')}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
