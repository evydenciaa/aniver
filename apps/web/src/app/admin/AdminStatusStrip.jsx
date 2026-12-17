import React from 'react';
import {AlertTriangle, CheckCircle2, Clock, EyeOff, MessageSquare, Star, Tv} from 'lucide-react';

export function AdminStatusStrip({diag, waStatus, onSelectTab}) {
  const m = diag?.media ?? {};
  const waOk = waStatus ? Boolean(waStatus.connected) : Boolean(diag?.evogo?.live_outbound);
  const wallOnline = (diag?.wall?.online_sessions ?? 0) > 0;

  return (
    <section className="adm-status-strip" data-testid="admin-status-strip" aria-label="Indicadores operacionais">
      <button type="button" className="adm-kpi" onClick={() => onSelectTab?.('all')}>
        <CheckCircle2 size={14} />
        <strong>{m.published ?? 0}</strong>
        <span>Publicadas</span>
      </button>
      <button type="button" className="adm-kpi" onClick={() => onSelectTab?.('featured')}>
        <Star size={14} />
        <strong>{m.featured ?? 0}</strong>
        <span>Destaques</span>
      </button>
      <button type="button" className="adm-kpi" onClick={() => onSelectTab?.('hidden')}>
        <EyeOff size={14} />
        <strong>{m.hidden ?? 0}</strong>
        <span>Ocultadas</span>
      </button>
      <button type="button" className={'adm-kpi' + ((m.processing ?? 0) > 0 ? ' is-warn' : '')} onClick={() => onSelectTab?.('processing')}>
        <Clock size={14} />
        <strong>{m.processing ?? 0}</strong>
        <span>Fila</span>
      </button>
      <button type="button" className={'adm-kpi' + ((m.failed ?? 0) > 0 ? ' is-err' : '')} onClick={() => onSelectTab?.('failed')}>
        <AlertTriangle size={14} />
        <strong>{m.failed ?? 0}</strong>
        <span>Falhas</span>
      </button>
      <div className={'adm-kpi is-pill ' + (waOk ? 'is-ok' : 'is-warn')} title="Integração WhatsApp Evolution Go">
        <MessageSquare size={14} />
        <span>WA {waOk ? 'ON' : 'OFF'}</span>
      </div>
      <div className={'adm-kpi is-pill ' + (wallOnline ? 'is-ok' : '')} title={`Telão modo ${diag?.wall?.mode || 'live'}`}>
        <Tv size={14} />
        <span>TV {wallOnline ? 'Online' : (diag?.wall?.mode || 'live')}</span>
      </div>
    </section>
  );
}
