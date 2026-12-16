import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  Activity,
  ChevronRight,
  Eye,
  EyeOff,
  Images,
  LogOut,
  MessageSquare,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  SkipForward,
  SlidersHorizontal,
  Star,
  Tv,
  X,
} from 'lucide-react';
import {MediaGrid} from '../../features/gallery/components/MediaGrid.jsx';
import {apiFetch, setCsrfToken} from '../api/client.js';
import LiveBulkUpload from '../admin/LiveBulkUpload.jsx';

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

function MediaActionSheet({media, onClose, onAction}) {
  const dialog = useRef(null);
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
          <h2>{media.type === 'video' ? 'Vídeo' : 'Foto'} · {media.hidden ? 'Ocultada' : media.featured ? 'Destaque' : media.processingStatus}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Fechar"><X /></button>
        </div>
        {media.src && (media.type === 'video'
          ? <video src={media.src} poster={media.poster || undefined} controls playsInline preload="metadata" />
          : <img src={media.src} alt="" />)}
        {media.safetyStatus !== 'approved' && (
          <button className="action gold" onClick={() => onAction(media, 'approve')}>
            Aprovar e publicar
          </button>
        )}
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
    setTimeout(() => setNotice(''), 3000);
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

  const loadWhatsApp = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiFetch('/api/admin/whatsapp/messages?limit=30');
      setWaMessages(res.messages ?? []);
    } catch {}
  }, [user]);

  useEffect(() => {
    if (!user) return;
    void loadAdminData();
    const id = setInterval(() => void loadAdminData(), 5000);
    return () => clearInterval(id);
  }, [user, loadAdminData]);

  useEffect(() => {
    if (user && section === 'ops') void loadWhatsApp();
  }, [user, section, loadWhatsApp]);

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
              eventAutoPublish={Boolean(diag?.event?.manual_auto_publish)}
              onMediaMutated={loadAdminData}
            />

            <div className="chips" aria-label="Filtro de estado">
              {[['all', 'Todas'], ['featured', 'Destaques'], ['hidden', 'Ocultadas'], ['pending', 'Pendentes']].map(([v, l]) => (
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
            </div>

            <div className="setting" style={{margin: 0}}>
              <SlidersHorizontal size={20} />
              <div>
                <strong>Frequência dos destaques</strong>
                <p>1 destaque extra a cada N mídias</p>
              </div>
              <select
                aria-label="Intervalo dos destaques"
                value={desired.feature_interval ?? 5}
                onChange={(e) => void patchWall({feature_interval: Number(e.target.value)})}
              >
                {Array.from({length: 30}, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
              </select>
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
          </div>
        )}

        {section === 'ops' && (
          <>
            <div className="admin-panel-card" style={{marginTop: 12}}>
              <h2><Activity size={16} /> Filas e Capacidade</h2>
              <p className="small muted">Armazenamento: {quotaPct}% da cota do evento · Outbox pendente: {diag?.outbox_pending ?? 0} · Failed jobs: {diag?.failed_jobs ?? 0}</p>
              <div className="admin-row-wrap">
                {Object.entries(diag?.queues ?? {}).map(([q, len]) => (
                  <span key={q} className="state-pill">{q}: {len}</span>
                ))}
              </div>
            </div>

            <div className="admin-panel-card">
              <h2><MessageSquare size={16} /> Mensagens de texto WhatsApp (privadas)</h2>
              <p className="small muted">Mensagens de texto nunca aparecem na galeria nem no telão.</p>
              {waMessages.length === 0 ? (
                <p className="small muted">Nenhuma mensagem de texto recebida.</p>
              ) : (
                waMessages.map((m) => (
                  <div key={m.id} className="policy-box" style={{flexDirection: 'column', alignItems: 'flex-start'}}>
                    <span>{m.text_body}</span>
                    <small className="muted">{m.received_at}</small>
                  </div>
                ))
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
          <Activity size={21} /><span>WhatsApp & Ops</span>
        </button>
      </nav>

      {selected && <MediaActionSheet media={selected} onClose={() => setSelectedId(null)} onAction={handleMediaAction} />}
      {notice && <div className="toast" role="status">{notice}</div>}
    </main>
  );
}
