import React from 'react';
import {Monitor, Pause, Play, SkipForward, SlidersHorizontal, Trash2, Tv} from 'lucide-react';
import {formatSaoPauloCompact} from './admin-media-store.js';
import {
  WALL_COMMAND_LABELS,
  WALL_COMMAND_STATUS_LABELS,
  WALL_HEALTH_LABELS,
  labelOf,
} from './pt-br-labels.js';

export function AdminWallPanel({wallSnap, onPatchWall, onSendCommand, onPairWall}) {
  const desired = wallSnap?.desired ?? {};

  return (
    <div className="admin-panel-card" style={{marginTop: 12}} data-testid="admin-wall-panel">
      <h2><Tv size={16} /> Controle remoto do telão</h2>
      <div className="admin-row-wrap">
        {[['waiting', 'Boas-vindas'], ['live', 'Reproduzir'], ['ended', 'Encerramento']].map(([m, label]) => (
          <button
            key={m}
            type="button"
            className={'mini-btn ' + (desired.mode === m ? 'gold' : '')}
            onClick={() => void onPatchWall({mode: m})}
          >
            {label}
          </button>
        ))}
        <button type="button" className="mini-btn" onClick={() => void onPatchWall({paused: !desired.paused})}>
          {desired.paused ? <Play size={14} /> : <Pause size={14} />} {desired.paused ? 'Continuar' : 'Pausar'}
        </button>
        <button type="button" className="mini-btn" onClick={() => void onSendCommand('skip')}>
          <SkipForward size={14} /> Avançar agora
        </button>
        <button type="button" className="mini-btn" onClick={() => void onSendCommand('clear_cache')}>
          <Trash2 size={14} /> Limpar memória da TV
        </button>
      </div>

      <div className="setting" style={{margin: 0}}>
        <SlidersHorizontal size={20} />
        <div>
          <strong>Mídias exclusivas do telão</strong>
          <p>Exibir em tela cheia após N mídias normais, em rodízio sem repetição até completar o ciclo.</p>
        </div>
        <div className="admin-row-wrap">
          <button type="button" className={'mini-btn '+(desired.feature_enabled!==false?'gold':'')} onClick={()=>void onPatchWall({feature_enabled:desired.feature_enabled===false})}>
            {desired.feature_enabled!==false?'Inserções ativas':'Inserções pausadas'}
          </button>
          {[5, 10, 15, 20].map((n) => (
            <button
              key={n}
              type="button"
              className={'mini-btn ' + ((desired.feature_interval ?? 10) === n ? 'gold' : '')}
              onClick={() => void onPatchWall({feature_interval: n})}
            >
              {n}
            </button>
          ))}
          <select
            aria-label="Intervalo das mídias exclusivas"
            value={desired.feature_interval ?? 10}
            onChange={(e) => void onPatchWall({feature_interval: Number(e.target.value)})}
          >
            {Array.from({length: 30}, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
          </select>
        </div>
      </div>

      <div className="setting" style={{margin: 0}}>
        <Monitor size={20} />
        <div>
          <strong>Tempo por foto e política de vídeos</strong>
          <p>Duração de exibição na TV Full HD</p>
        </div>
        <div className="admin-row-wrap">
          <select
            aria-label="Segundos por foto"
            value={desired.photo_seconds ?? 6}
            onChange={(e) => void onPatchWall({photo_seconds: Number(e.target.value)})}
          >
            {[4, 5, 6, 8, 10, 12, 15, 20].map((s) => <option key={s} value={s}>{s}s por foto</option>)}
          </select>
          <select
            aria-label="Política de vídeo"
            value={desired.video_policy ?? 'muted'}
            onChange={(e) => void onPatchWall({video_policy: e.target.value})}
          >
            <option value="muted">Vídeo sem som</option>
            <option value="auto">Vídeo com som</option>
            <option value="skip">Pular vídeos</option>
          </select>
        </div>
      </div>

      <div className="admin-row-wrap">
        <button type="button" className="mini-btn gold" onClick={onPairWall}>
          Conectar este navegador como TV oficial
        </button>
        <span className="small muted">
          Exibir agora, Avançar, Pausar e Modos funcionam em qualquer /tela aberto; parear ativa o sinal ao vivo e confirmação (ACK) da TV oficial.
        </span>
      </div>

      <h3>TVs conectadas (sinal em tempo real)</h3>
      {(wallSnap?.reported_sessions ?? []).length === 0 ? (
        <p className="small muted">Nenhuma TV pareada enviando sinal no momento.</p>
      ) : (
        wallSnap.reported_sessions.map((s) => (
          <div key={s.session_id} className="policy-box" style={{justifyContent: 'space-between'}}>
            <span>
              {s.player_id === 'tv-main' ? 'TV Principal' : s.player_id} · sinal #{s.heartbeat_seq} · há {s.age_seconds}s
              {s.last_seen_at ? ` (${formatSaoPauloCompact(s.last_seen_at)})` : ''}
            </span>
            <span className="state-pill" data-s={s.health === 'online' ? 'published' : 'failed'}>
              {labelOf(WALL_HEALTH_LABELS, s.health)}
            </span>
          </div>
        ))
      )}

      {(wallSnap?.commands ?? []).length > 0 && (
        <>
          <h3>Últimos comandos enviados</h3>
          {wallSnap.commands.slice(0, 5).map((c) => (
            <div key={c.command_id} className="policy-box" style={{justifyContent: 'space-between'}}>
              <span>
                {c.player_id === 'tv-main' ? 'TV Principal' : c.player_id} · {labelOf(WALL_COMMAND_LABELS, c.action)}
                {c.created_at ? ` · ${formatSaoPauloCompact(c.created_at)}` : ''}
              </span>
              <span className="state-pill" data-s={c.status === 'acknowledged' ? 'published' : c.status === 'failed' ? 'failed' : 'processing'}>
                {labelOf(WALL_COMMAND_STATUS_LABELS, c.status)}
              </span>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

