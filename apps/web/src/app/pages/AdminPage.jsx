import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  Activity,
  ChevronRight,
  Eye,
  EyeOff,
  Globe,
  Images,
  Lock,
  LogOut,
  MessageSquare,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  Send,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import {MediaGrid} from '../../features/gallery/components/MediaGrid.jsx';
import {apiFetch, setCsrfToken} from '../api/client.js';
import LiveBulkUpload from '../admin/LiveBulkUpload.jsx';

const PROC_EMOJIS = ['🕒', '⏳'];
const AUTO_EMOJIS = ['📸', '📷', '❤️', '👍', '🎉'];
const QUICK_EMOJIS = ['📸', '🕒', '❤️', '👍', '🎉'];

function fmtStorage(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 ** 3) return (n / 1024 ** 3).toFixed(2) + ' GiB';
  if (n >= 1024 ** 2) return (n / 1024 ** 2).toFixed(1) + ' MiB';
  return Math.round(n / 1024) + ' KiB';
}

function LoginView({onAuthenticated}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: {username, password},
      });
      if (res.csrf_token) setCsrfToken(res.csrf_token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err?.status === 401 ? 'Usuário ou senha inválidos.' : 'Erro ao autenticar.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-shell" data-theme="royal-duo">
      <form className="auth-card" onSubmit={submit}>
        <span className="eyebrow">ANIVER · PAINEL OPERACIONAL</span>
        <h1>Acesso restrito</h1>
        <label className="auth-field">
          <span>Operador</span>
          <input
            type="text"
            autoComplete="username"
            required
            data-testid="login-user"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label className="auth-field">
          <span>Senha</span>
          <input
            type="password"
            autoComplete="current-password"
            required
            data-testid="login-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && <div className="auth-error" role="alert">{error}</div>}
        <button type="submit" className="action gold" data-testid="login-submit" disabled={busy}>
          {busy ? 'Entrando…' : 'Entrar no painel'}
        </button>
      </form>
    </main>
  );
}

function MediaActionSheet({media, templates, onClose, onAction, onReact, onReply}) {
  const dialog = useRef(null);
  const [replyDraft, setReplyDraft] = useState('');

  useEffect(() => {
    const d = dialog.current;
    d?.showModal();
    return () => { if (d?.open) d.close(); };
  }, []);

  return (
    <dialog ref={dialog} className="sheet" onCancel={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sheet-inner">
        <div className="sheet-grip" />
        <div className="section-head">
          <h2>
            {media.type === 'video' ? 'Vídeo' : 'Foto'} · {media.hidden ? 'Ocultada' : media.featured ? 'Destaque' : media.processingStatus}
          </h2>
          <button className="icon-btn" onClick={onClose} aria-label="Fechar"><X /></button>
        </div>
        {media.src && (media.type === 'video'
          ? <video src={media.src} poster={media.poster || undefined} controls playsInline preload="metadata" />
          : <img src={media.src} alt="" />)}
        <div className="admin-row-wrap">
          <span className="state-pill">{media.sourceKind === 'whatsapp' ? 'WhatsApp' : 'Upload profissional'}</span>
          {media.reactionState && (
            <span className="state-pill" data-s={media.reactionState === 'sent' ? 'published' : media.reactionState === 'failed' ? 'failed' : 'processing'}>
              Reação {media.reactionEmoji || ''}: {media.reactionState}
            </span>
          )}
        </div>
        <button className="action gold" disabled={media.hidden} onClick={() => onAction(media, media.featured ? 'unfeature' : 'feature')}>
          <Star fill={media.featured ? 'currentColor' : 'none'} />
          {media.featured ? 'Retirar destaque' : 'Destacar nos dois destinos'}
        </button>
        <button className="action secondary" onClick={() => onAction(media, media.hidden ? 'restore' : 'hide')}>
          {media.hidden ? <Eye /> : <EyeOff />}
          {media.hidden ? 'Restaurar mídia' : 'Ocultar da galeria e telão'}
        </button>
        <button className="action secondary" onClick={() => onAction(media, 'reprocess')}>
          <RefreshCw size={16} /> Reprocessar variantes
        </button>

        {media.whatsappInboxId && (
          <div className="wa-sheet-box">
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

export default function AdminPage() {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(true);
  const [section, setSection] = useState('media'); // media | wall | ops
  const [tab, setTab] = useState('all');
  const [kind, setKind] = useState('all');
  const [items, setItems] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [diag, setDiag] = useState(null);
  const [wallSnap, setWallSnap] = useState(null);
  const [waMessages, setWaMessages] = useState([]);
  const [waIntents, setWaIntents] = useState([]);
  const [waSettings, setWaSettings] = useState(null);
  const [waStatus, setWaStatus] = useState(null);
  const [waKindFilter, setWaKindFilter] = useState('all');
  const [auditLogs, setAuditLogs] = useState([]);
  const [auditSummary, setAuditSummary] = useState(null);
  const [auditLevel, setAuditLevel] = useState('all');
  const [auditCategory, setAuditCategory] = useState('all');
  const [auditQuery, setAuditQuery] = useState('');
  const [replyDrafts, setReplyDrafts] = useState({});
  const [autoReplyDraft, setAutoReplyDraft] = useState('');
  const [notice, setNotice] = useState('');
  const scrollRef = useRef(null);

  useEffect(() => {
    apiFetch('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  const flash = useCallback((msg) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 3500);
  }, []);

  const loadAdminData = useCallback(async () => {
    if (!user) return;
    try {
      const [m, d, w] = await Promise.all([
        apiFetch(`/api/admin/media?tab=${encodeURIComponent(tab)}&type=${encodeURIComponent(kind)}&limit=60`),
        apiFetch('/api/admin/diagnostics'),
        apiFetch('/api/admin/wall/snapshot'),
      ]);
      setItems(m.items ?? []);
      setDiag(d);
      setWallSnap(w);
    } catch (e) {
      if (e?.status === 401) setUser(null);
    }
  }, [user, tab, kind]);

  const loadWhatsApp = useCallback(async (freshStatus = false) => {
    if (!user) return;
    try {
      const [msgRes, intRes, stRes] = await Promise.all([
        apiFetch(`/api/admin/whatsapp/messages?limit=40&kind=${encodeURIComponent(waKindFilter)}`),
        apiFetch('/api/admin/whatsapp/intents?limit=40'),
        apiFetch(`/api/admin/whatsapp/status${freshStatus ? '?fresh=1' : ''}`),
      ]);
      setWaMessages(msgRes.messages ?? []);
      if (msgRes.settings) {
        setWaSettings(msgRes.settings);
        setAutoReplyDraft((prev) => prev || msgRes.settings.auto_reply_text_template || '');
      }
      setWaIntents(intRes.intents ?? []);
      setWaStatus(stRes);
    } catch {}
  }, [user, waKindFilter]);

  const loadAuditLogs = useCallback(async () => {
    if (!user) return;
    try {
      const qs = new URLSearchParams({limit: '60'});
      if (auditLevel !== 'all') qs.set('level', auditLevel);
      if (auditCategory !== 'all') qs.set('category', auditCategory);
      if (auditQuery.trim()) qs.set('q', auditQuery.trim());
      const res = await apiFetch(`/api/admin/audit-logs?${qs.toString()}`);
      setAuditLogs(res.logs ?? []);
      setAuditSummary(res.summary ?? null);
    } catch {}
  }, [user, auditLevel, auditCategory, auditQuery]);

  useEffect(() => {
    if (!user) return;
    void loadAdminData();
    const id = setInterval(() => void loadAdminData(), 5000);
    return () => clearInterval(id);
  }, [user, loadAdminData]);

  useEffect(() => {
    if (user && section === 'ops') {
      void loadWhatsApp(false);
      void loadAuditLogs();
      const id = setInterval(() => {
        void loadWhatsApp(false);
        void loadAuditLogs();
      }, 6000);
      return () => clearInterval(id);
    }
  }, [user, section, loadWhatsApp, loadAuditLogs]);

  const handleMediaAction = async (media, action) => {
    try {
      await apiFetch(`/api/admin/media/${encodeURIComponent(media.id)}/${action}`, {
        method: 'POST',
        headers: {'Idempotency-Key': crypto.randomUUID()},
        body: {expected_revision: media.editorialRevision},
      });
      setSelectedId(null);
      flash(`Ação "${action}" aplicada com sucesso.`);
      void loadAdminData();
    } catch (e) {
      flash(e?.status === 409 ? 'Conflito de revisão; recarregando estado.' : (e?.message || 'Erro na ação.'));
      void loadAdminData();
    }
  };

  const handleWhatsAppReact = async (inboxId, emoji) => {
    try {
      const res = await apiFetch('/api/admin/whatsapp/react', {
        method: 'POST',
        headers: {'Idempotency-Key': crypto.randomUUID()},
        body: {inbox_id: inboxId, emoji},
      });
      flash(res.dry_run
        ? `Reação ${emoji} registrada em modo dry-run (sem envio externo).`
        : `Reação ${emoji} enfileirada na fila reaction.`);
      void loadWhatsApp(false);
      void loadAdminData();
    } catch (e) {
      flash(e?.message || 'Falha ao enviar reação.');
    }
  };

  const handleWhatsAppReply = async (inboxId, text) => {
    if (!text) return;
    try {
      const res = await apiFetch('/api/admin/whatsapp/reply', {
        method: 'POST',
        headers: {'Idempotency-Key': crypto.randomUUID()},
        body: {inbox_id: inboxId, text},
      });
      flash(res.dry_run
        ? 'Resposta com emojis registrada em modo dry-run (sem envio externo).'
        : 'Resposta citada enfileirada na fila reaction.');
      setReplyDrafts((prev) => ({...prev, [inboxId]: ''}));
      void loadWhatsApp(false);
    } catch (e) {
      flash(e?.message || 'Falha ao enviar resposta.');
    }
  };

  const saveWhatsAppSettings = async (patch) => {
    try {
      const res = await apiFetch('/api/admin/whatsapp/settings', {
        method: 'PATCH',
        body: patch,
      });
      if (res.settings) setWaSettings(res.settings);
      flash('Configurações de emojis WhatsApp salvas.');
      void loadAdminData();
    } catch (e) {
      flash(e?.status === 403 ? 'Somente admin pode alterar regras de emojis.' : (e?.message || 'Erro ao salvar regras.'));
    }
  };

  const toggleAccessMode = async () => {
    const next = diag?.event?.access_mode === 'public_link' ? 'private' : 'public_link';
    if (!window.confirm(`Alterar acesso da galeria/telão para "${next}"?`)) return;
    try {
      await apiFetch('/api/admin/event/settings', {
        method: 'PATCH',
        body: {access_mode: next},
      });
      flash(`Acesso alterado para ${next}.`);
      void loadAdminData();
    } catch (e) {
      flash(e?.message || 'Erro ao alterar acesso.');
    }
  };

  const triggerReconcile = async () => {
    try {
      const res = await apiFetch('/api/admin/ops/reconcile', {method: 'POST'});
      const s = res.stats || {};
      flash(`Reconciler OK: runs=${s.recovered_runs ?? 0}, pub=${s.published_stragglers ?? 0}, outbox=${s.dispatched_outbox ?? 0}, react=${s.dispatched_reactions ?? 0}`);
      void loadAdminData();
      void loadWhatsApp(false);
    } catch (e) {
      flash(e?.message || 'Erro ao executar reconciler.');
    }
  };

  const patchWall = async (patch) => {
    try {
      const rev = wallSnap?.desired?.revision;
      await apiFetch('/api/admin/wall/settings', {
        method: 'PATCH',
        body: {expected_revision: rev, ...patch},
      });
      flash('Configuração do telão atualizada.');
      void loadAdminData();
    } catch (e) {
      flash(e?.status === 409 ? 'Outro operador atualizou o telão; recarregando.' : (e?.message || 'Erro ao atualizar telão.'));
      void loadAdminData();
    }
  };

  const sendWallCmd = async (action, playerId = 'tv-main') => {
    if (action === 'clear_cache' && !window.confirm('Limpar cache local de mídia da TV oficial?')) return;
    try {
      await apiFetch('/api/admin/wall/commands', {
        method: 'POST',
        body: {command_id: crypto.randomUUID(), player_id: playerId, action},
      });
      flash(`Comando "${action}" enviado.`);
      void loadAdminData();
    } catch (e) {
      flash(e?.message || 'Falha ao enviar comando.');
    }
  };

  const pairThisDeviceAsWall = async () => {
    try {
      const res = await apiFetch('/api/wall/pair', {
        method: 'POST',
        body: {wall_id: 'main', player_id: 'tv-main'},
      });
      localStorage.setItem('aniver_wall_session_v1', JSON.stringify(res));
      flash('Dispositivo pareado como TV oficial! Abra /tela neste navegador.');
      void loadAdminData();
    } catch (e) {
      flash(e?.message || 'Falha no pareamento.');
    }
  };

  const logout = async () => {
    try { await apiFetch('/api/auth/logout', {method: 'POST'}); } catch {}
    setUser(null);
  };

  if (checking) return <div className="loading">Verificando sessão…</div>;
  if (!user) return <LoginView onAuthenticated={setUser} />;

  const selected = items.find((x) => x.id === selectedId);
  const desired = wallSnap?.desired ?? {};
  const quotaPct = diag?.event?.quota_bytes > 0
    ? Math.round((diag.event.used_bytes / diag.event.quota_bytes) * 100)
    : 0;
  const templates = waSettings?.quick_templates ?? [
    '📸 Foto linda! Já entrou na galeria e no telão ao vivo ✨🎉',
    '🎬 Vídeo publicado no telão! Obrigado por compartilhar 🥳🙌',
    '⭐ Momento especial! Destacamos essa lembrança na festa 💛✨',
    '💛 Obrigado pelo carinho! Mensagem recebida pela organização 🎉',
  ];

  return (
    <main className="phone-app admin" data-theme="royal-duo">
      <div className="scroll-body" ref={scrollRef}>
        <header className="admin-head">
          <div>
            <span className="eyebrow">ANIVER · {user.username} ({user.role})</span>
            <h1>Controle da festa</h1>
          </div>
          <div className="admin-row-wrap">
            <a className="icon-btn" href="/tela" target="_blank" rel="noreferrer" aria-label="Abrir telão"><Monitor /></a>
            <button type="button" className="icon-btn" onClick={logout} aria-label="Sair"><LogOut size={19} /></button>
          </div>
        </header>

        <div className="stat-grid">
          <div><strong>{diag?.media?.published ?? 0}</strong><span>Publicadas</span></div>
          <div><strong>{diag?.media?.featured ?? 0}</strong><span>Destaques</span></div>
          <div><strong>{diag?.media?.hidden ?? 0}</strong><span>Ocultadas</span></div>
        </div>

        {section === 'media' && (
          <>
            <LiveBulkUpload
              eventAutoPublish={true}
              onMediaMutated={loadAdminData}
            />

            <div className="chips" aria-label="Filtro de estado">
              {[['all', 'Todas'], ['featured', 'Destaques'], ['hidden', 'Ocultadas'], ['processing', 'Processando'], ['failed', 'Falhas']].map(([v, l]) => (
                <button key={v} aria-pressed={tab === v} onClick={() => setTab(v)}>{l}</button>
              ))}
            </div>
            <div className="chips" style={{marginTop: 6}} aria-label="Tipo de mídia">
              {[['all', 'Todas'], ['image', 'Fotos'], ['video', 'Vídeos']].map(([v, l]) => (
                <button key={v} aria-pressed={kind === v} onClick={() => setKind(v)}>{l}</button>
              ))}
            </div>

            <div className="section-head admin-section">
              <h2>Acervo do evento</h2>
              <span className="muted small">{items.length} itens</span>
            </div>
            {items.length > 0 ? (
              <MediaGrid items={items} onOpen={setSelectedId} scrollRef={scrollRef} />
            ) : (
              <div className="empty"><Images /><p>Nenhuma mídia neste filtro.</p></div>
            )}
          </>
        )}

        {section === 'wall' && (
          <div className="admin-panel-card" style={{marginTop: 12}}>
            <h2><Tv size={16} /> Controle remoto do telão</h2>
            <div className="admin-row-wrap">
              {[['waiting', 'Boas-vindas'], ['live', 'Reproduzir'], ['ended', 'Encerramento']].map(([m, label]) => (
                <button
                  key={m}
                  className={'mini-btn ' + (desired.mode === m ? 'gold' : '')}
                  onClick={() => void patchWall({mode: m})}
                >
                  {label}
                </button>
              ))}
              <button className="mini-btn" onClick={() => void patchWall({paused: !desired.paused})}>
                {desired.paused ? <Play size={14} /> : <Pause size={14} />} {desired.paused ? 'Continuar' : 'Pausar'}
              </button>
              <button className="mini-btn" onClick={() => void sendWallCmd('skip')}>
                <SkipForward size={14} /> Avançar agora
              </button>
              <button className="mini-btn" onClick={() => void sendWallCmd('clear_cache')}>
                <Trash2 size={14} /> Limpar cache TV
              </button>
            </div>

            <div className="setting" style={{margin: 0}}>
              <SlidersHorizontal size={20} />
              <div>
                <strong>Frequência dos destaques</strong>
                <p>1 destaque extra a cada N mídias</p>
              </div>
              <div className="admin-row-wrap">
                {[3, 5, 10, 15].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={'mini-btn ' + ((desired.feature_interval ?? 5) === n ? 'gold' : '')}
                    onClick={() => void patchWall({feature_interval: n})}
                  >
                    {n}
                  </button>
                ))}
                <select
                  aria-label="Intervalo dos destaques"
                  value={desired.feature_interval ?? 5}
                  onChange={(e) => void patchWall({feature_interval: Number(e.target.value)})}
                >
                  {Array.from({length: 30}, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
                </select>
              </div>
            </div>

            <div className="setting" style={{margin: 0}}>
              <Monitor size={20} />
              <div>
                <strong>Tempo por foto e vídeos</strong>
                <p>Duração de exibição na TV Full HD</p>
              </div>
              <div className="admin-row-wrap">
                <select
                  aria-label="Segundos por foto"
                  value={desired.photo_seconds ?? 6}
                  onChange={(e) => void patchWall({photo_seconds: Number(e.target.value)})}
                >
                  {[4, 5, 6, 8, 10, 12, 15, 20].map((s) => <option key={s} value={s}>{s}s/foto</option>)}
                </select>
                <select
                  aria-label="Política de vídeo"
                  value={desired.video_policy ?? 'muted'}
                  onChange={(e) => void patchWall({video_policy: e.target.value})}
                >
                  <option value="muted">Vídeo mudo</option>
                  <option value="auto">Vídeo com som</option>
                  <option value="skip">Pular vídeos</option>
                </select>
              </div>
            </div>

            <div className="admin-row-wrap">
              <button type="button" className="mini-btn gold" onClick={pairThisDeviceAsWall}>
                Parear este navegador como TV oficial
              </button>
            </div>

            <h3>TVs reportadas (heartbeat real)</h3>
            {(wallSnap?.reported_sessions ?? []).length === 0 ? (
              <p className="small muted">Nenhuma TV pareada reportando heartbeat ainda.</p>
            ) : (
              wallSnap.reported_sessions.map((s) => (
                <div key={s.session_id} className="policy-box" style={{justifyContent: 'space-between'}}>
                  <span>{s.player_id} · seq #{s.heartbeat_seq} · {s.age_seconds}s atrás</span>
                  <span className="state-pill" data-s={s.health === 'online' ? 'published' : 'failed'}>{s.health}</span>
                </div>
              ))
            )}

            {(wallSnap?.commands ?? []).length > 0 && (
              <>
                <h3>Últimos comandos remotos</h3>
                {wallSnap.commands.slice(0, 5).map((c) => (
                  <div key={c.command_id} className="policy-box" style={{justifyContent: 'space-between'}}>
                    <span>{c.player_id} · {c.action}</span>
                    <span className="state-pill" data-s={c.status === 'acknowledged' ? 'published' : c.status === 'failed' ? 'failed' : 'processing'}>
                      {c.status}
                    </span>
                  </div>
                ))}
              </>
            )}
          </div>
        )}

        {section === 'ops' && (
          <>
            <div className="admin-panel-card" style={{marginTop: 12}} data-testid="ops-queues-card">
              <div className="admin-row-wrap" style={{justifyContent: 'space-between'}}>
                <h2><Activity size={16} /> Filas e Saúde na VPS</h2>
                <button type="button" className="mini-btn" onClick={() => void triggerReconcile()}>
                  <RefreshCw size={13} /> Reconciliar agora
                </button>
              </div>
              <p className="small muted">
                Armazenamento: {fmtStorage(diag?.event?.used_bytes)} / {fmtStorage(diag?.event?.quota_bytes)} ({quotaPct}%) · Outbox: {diag?.outbox_pending ?? 0} · Failed jobs: {diag?.failed_jobs ?? 0}
              </p>
              <p className="small muted">
                Scheduler reconciler: {diag?.scheduler_last_run_at ? `último tick ${diag.scheduler_last_run_at}` : 'aguardando próximo tick (1 min)'}
              </p>
              <div className="admin-row-wrap">
                {Object.entries(diag?.queues ?? {}).map(([q, len]) => (
                  <span key={q} className="state-pill" data-s={len > 0 ? 'processing' : 'published'}>
                    {q}: {len}
                  </span>
                ))}
              </div>
              {user.role === 'admin' && (
                <div className="policy-box" style={{justifyContent: 'space-between'}}>
                  <span>
                    {diag?.event?.access_mode === 'public_link' ? <Globe size={14} /> : <Lock size={14} />}{' '}
                    Acesso público: <strong>{diag?.event?.access_mode === 'public_link' ? 'Liberado (link)' : 'Privado'}</strong>
                  </span>
                  <button type="button" className="mini-btn" onClick={() => void toggleAccessMode()}>
                    Alternar acesso
                  </button>
                </div>
              )}
            </div>

            <div className="admin-panel-card" data-testid="ops-whatsapp-card">
              <div className="admin-row-wrap" style={{justifyContent: 'space-between'}}>
                <h2><Sparkles size={16} /> Respostas com Emojis (Evolution Go 0.7.3)</h2>
                <button type="button" className="mini-btn" onClick={() => void loadWhatsApp(true)}>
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

              {waSettings && user.role === 'admin' && (
                <div className="wa-settings-box">
                  <div className="admin-row-wrap" style={{justifyContent: 'space-between'}}>
                    <label className="small" style={{display: 'flex', alignItems: 'center', gap: 6}}>
                      <input
                        type="checkbox"
                        checked={Boolean(waSettings.processing_reaction_enabled)}
                        onChange={(e) => void saveWhatsAppSettings({processing_reaction_enabled: e.target.checked})}
                      />
                      Reação ao recepcionar foto/vídeo
                    </label>
                    <div className="admin-row-wrap">
                      {PROC_EMOJIS.map((em) => (
                        <button
                          key={em}
                          type="button"
                          className={'mini-btn ' + (waSettings.processing_reaction_emoji === em ? 'gold' : '')}
                          onClick={() => void saveWhatsAppSettings({processing_reaction_emoji: em})}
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
                        onChange={(e) => void saveWhatsAppSettings({reaction_enabled: e.target.checked})}
                      />
                      Reação após processado e publicado
                    </label>
                    <div className="admin-row-wrap">
                      {AUTO_EMOJIS.map((em) => (
                        <button
                          key={em}
                          type="button"
                          className={'mini-btn ' + (waSettings.reaction_emoji === em ? 'gold' : '')}
                          onClick={() => void saveWhatsAppSettings({reaction_emoji: em})}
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
                      onChange={(e) => void saveWhatsAppSettings({auto_reply_text_enabled: e.target.checked})}
                    />
                    Enviar também resposta automática curta com emoji (opcional)
                  </label>
                  {waSettings.auto_reply_text_enabled && (
                    <div className="wa-reply-row">
                      <input
                        type="text"
                        className="wa-input"
                        value={autoReplyDraft}
                        onChange={(e) => setAutoReplyDraft(e.target.value)}
                      />
                      <button
                        type="button"
                        className="mini-btn gold"
                        onClick={() => void saveWhatsAppSettings({auto_reply_text_template: autoReplyDraft})}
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
                      onClick={() => setWaKindFilter(k)}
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
                          {m.from_me && (
                            <span className="state-pill" data-s="published">próprio celular</span>
                          )}
                          {m.last_intent && (
                            <span
                              className="state-pill"
                              data-s={m.last_intent.state === 'sent' ? 'published' : m.last_intent.state === 'failed' ? 'failed' : 'processing'}
                            >
                              {m.last_intent.emoji || '💬'} {m.last_intent.state}
                            </span>
                          )}
                          <small className="muted">{m.received_at}</small>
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
                          onClick={() => void handleWhatsAppReact(m.id, em)}
                        >
                          {em}
                        </button>
                      ))}
                      {templates.slice(0, 2).map((tpl, idx) => (
                        <button
                          key={idx}
                          type="button"
                          className="mini-btn"
                          onClick={() => setReplyDrafts((prev) => ({...prev, [m.id]: tpl}))}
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
                        onChange={(e) => setReplyDrafts((prev) => ({...prev, [m.id]: e.target.value}))}
                      />
                      <button
                        type="button"
                        className="mini-btn gold"
                        disabled={!(replyDrafts[m.id] || '').trim()}
                        onClick={() => void handleWhatsAppReply(m.id, (replyDrafts[m.id] || '').trim())}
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

            <div className="admin-panel-card" data-testid="ops-audit-card">
              <div className="admin-row-wrap" style={{justifyContent: 'space-between'}}>
                <h2><Activity size={16} /> Logs de Auditoria &amp; Telemetria (24h)</h2>
                <button type="button" className="mini-btn" onClick={() => void loadAuditLogs()}>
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
                    ].map(([label, st]) => (
                      <div key={label} className="audit-metric-box">
                        <span className="small muted">{label}</span>
                        <strong>
                          {st && st.samples > 0 ? `${st.avg_ms} ms` : '—'}
                        </strong>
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
                        <span key={reason} className="state-pill">
                          {reason}: {count}
                        </span>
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
                    onClick={() => setAuditLevel(lvl)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <div className="admin-row-wrap">
                {[
                  ['all', 'Tudo'],
                  ['webhook', 'Webhook'],
                  ['download', 'Download'],
                  ['processing', 'Processamento'],
                  ['publication', 'Publicação'],
                  ['whatsapp_outbound', 'WA Saída'],
                  ['upload', 'Upload'],
                  ['auth', 'Auth'],
                ].map(([cat, lbl]) => (
                  <button
                    key={cat}
                    type="button"
                    className={'mini-btn ' + (auditCategory === cat ? 'gold' : '')}
                    onClick={() => setAuditCategory(cat)}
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
                  onChange={(e) => setAuditQuery(e.target.value)}
                />
                {auditQuery && (
                  <button type="button" className="mini-btn" onClick={() => setAuditQuery('')}>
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
                            {log.duration_ms !== null && (
                              <span className="state-pill">{log.duration_ms} ms</span>
                            )}
                          </div>
                          <small className="muted">{String(log.created_at || '').slice(11, 19)}</small>
                        </div>
                        <div className="audit-meta small muted">
                          {log.media_public_id && <span>media={log.media_public_id.slice(0, 10)} </span>}
                          {log.inbox_id !== null && <span>inbox=#{log.inbox_id} </span>}
                          {ctxEntries.join(' · ')}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        <div className="admin-foot">
          <a href="/">Abrir galeria <ChevronRight size={15} /></a>
          <span className="muted">Acesso: {diag?.event?.access_mode ?? 'private'}</span>
        </div>
      </div>

      <nav className="bottom-nav" aria-label="Navegação administrativa">
        <button aria-current={section === 'media' ? 'page' : undefined} onClick={() => setSection('media')}>
          <Images size={21} /><span>Mídias & Upload</span>
        </button>
        <button aria-current={section === 'wall' ? 'page' : undefined} onClick={() => setSection('wall')}>
          <Tv size={21} /><span>Telão</span>
        </button>
        <button aria-current={section === 'ops' ? 'page' : undefined} onClick={() => setSection('ops')}>
          <Activity size={21} /><span>WhatsApp & Filas</span>
        </button>
      </nav>

      {selected && (
        <MediaActionSheet
          media={selected}
          templates={templates}
          onClose={() => setSelectedId(null)}
          onAction={handleMediaAction}
          onReact={handleWhatsAppReact}
          onReply={handleWhatsAppReply}
        />
      )}
      {notice && <div className="toast" role="status">{notice}</div>}
    </main>
  );
}
