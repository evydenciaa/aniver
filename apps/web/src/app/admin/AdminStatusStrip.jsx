import React from 'react';
import {AlertTriangle, CheckCircle2, Clock, EyeOff, MessageSquare, MonitorPlay, Tv} from 'lucide-react';
import {WALL_MODE_LABELS, labelOf} from './pt-br-labels.js';

export function AdminStatusStrip({diag, waStatus, onSelectTab}) {
  const m = diag?.media ?? {};
  const waOk = waStatus ? Boolean(waStatus.connected) : Boolean(diag?.evogo?.live_outbound);
  const wallOnline = (diag?.wall?.online_sessions ?? 0) > 0;
  const wallModeLabel = labelOf(WALL_MODE_LABELS, diag?.wall?.mode || 'live', 'Ao vivo');

  return (
    <section className="adm-status-strip" data-testid="admin-status-strip" aria-label="Indicadores operacionais">
      <button type="button" className="adm-kpi" onClick={() => onSelectTab?.('published')}>
        <CheckCircle2 size={14} />
        <strong>{m.published ?? 0}</strong>
        <span>Publicadas</span>
      </button>
      <button type="button" className="adm-kpi" onClick={() => onSelectTab?.('featured')}>
        <MonitorPlay size={14} />
        <strong>{m.featured ?? 0}</strong>
        <span>Só telão</span>
      </button>
      <button type="button" className="adm-kpi" onClick={() => onSelectTab?.('hidden')}>
        <EyeOff size={14} />
        <strong>{m.hidden ?? 0}</strong>
        <span>Ocultadas</span>
      </button>
      {(m.pending_purge ?? 0) > 0 && <div className="adm-kpi is-warn" title="Mídias revogadas; limpeza física pendente">
        <Clock size={14}/><strong>{m.pending_purge}</strong><span>Exclusão em andamento</span></div>}
      <button type="button" className={'adm-kpi' + ((m.processing ?? 0) > 0 ? ' is-warn' : '')} onClick={() => onSelectTab?.('processing')}>
        <Clock size={14} />
        <strong>{m.processing ?? 0}</strong>
        <span>Na fila</span>
      </button>
      <button type="button" className={'adm-kpi' + ((m.failed ?? 0) > 0 ? ' is-err' : '')} onClick={() => onSelectTab?.('failed')}>
        <AlertTriangle size={14} />
        <strong>{m.failed ?? 0}</strong>
        <span>Falhas</span>
      </button>
      <div className={'adm-kpi is-pill ' + (waOk ? 'is-ok' : 'is-warn')} title="Conexão com o WhatsApp da festa">
        <MessageSquare size={14} />
        <span>WhatsApp {waOk ? 'Ativo' : 'Desconectado'}</span>
      </div>
      <div className={'adm-kpi is-pill ' + (wallOnline ? 'is-ok' : '')} title={`Telão em modo ${wallModeLabel}`}>
        <Tv size={14} />
        <span>Telão {wallOnline ? 'Conectado' : wallModeLabel}</span>
      </div>
    </section>
  );
}

