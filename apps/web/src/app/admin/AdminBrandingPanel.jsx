import React, {useEffect, useState} from 'react';
import {Save, Sparkles} from 'lucide-react';

function toLocalDatetimeInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value || '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

export function AdminBrandingPanel({branding, isAdmin, onSaveBranding}) {
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!branding) return;
    const h0 = branding.honorees?.[0] ?? {name: '', age: '', accent: 'navy'};
    const h1 = branding.honorees?.[1] ?? {name: '', age: '', accent: 'wine'};
    setForm({
      title: branding.title || '',
      subtitle: branding.subtitle || '',
      h0Name: h0.name || '',
      h0Age: h0.age ?? '',
      h1Name: h1.name || '',
      h1Age: h1.age ?? '',
      startsAtLocal: toLocalDatetimeInput(branding.starts_at),
      venueName: branding.venue_name || '',
      venueAddress: branding.venue_address || '',
      showDate: branding.show_date !== false,
      showTime: Boolean(branding.show_time),
      showVenue: Boolean(branding.show_venue),
      wallShowDate: branding.wall_show_date !== false,
      wallShowVenue: Boolean(branding.wall_show_venue),
      wallShowQr: branding.wall_show_qr !== false,
      copyWaiting: branding.copy_waiting || '',
      copyEnded: branding.copy_ended || '',
      copyInvitation: branding.copy_invitation || '',
    });
  }, [branding]);

  if (!form) return null;

  const set = (key, val) => setForm((prev) => ({...prev, [key]: val}));

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isAdmin || saving) return;
    setSaving(true);
    try {
      const honorees = [];
      if (form.h0Name.trim()) {
        honorees.push({
          name: form.h0Name.trim(),
          age: form.h0Age === '' ? null : Number(form.h0Age),
          accent: 'navy',
        });
      }
      if (form.h1Name.trim()) {
        honorees.push({
          name: form.h1Name.trim(),
          age: form.h1Age === '' ? null : Number(form.h1Age),
          accent: 'wine',
        });
      }
      await onSaveBranding({
        title: form.title.trim(),
        subtitle: form.subtitle.trim(),
        honorees,
        starts_at: form.startsAtLocal ? `${form.startsAtLocal}:00-03:00` : null,
        venue_name: form.venueName.trim() || null,
        venue_address: form.venueAddress.trim() || null,
        show_date: form.showDate,
        show_time: form.showTime,
        show_venue: form.showVenue,
        wall_show_date: form.wallShowDate,
        wall_show_venue: form.wallShowVenue,
        wall_show_qr: form.wallShowQr,
        copy_waiting: form.copyWaiting.trim(),
        copy_ended: form.copyEnded.trim(),
        copy_invitation: form.copyInvitation.trim(),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="admin-panel-card" onSubmit={handleSubmit} data-testid="admin-branding-panel">
      <div className="admin-row-wrap" style={{justifyContent: 'space-between'}}>
        <h2><Sparkles size={16} /> Identidade da Festa (Galeria e Telão)</h2>
        {isAdmin && (
          <button type="submit" className="mini-btn gold" disabled={saving}>
            <Save size={13} /> {saving ? 'Salvando…' : 'Salvar identidade'}
          </button>
        )}
      </div>

      <p className="small muted">
        Nomes, idades e frases exibidos no topo da galeria mobile e no telão Full HD. O endereço físico nunca aparece para os convidados.
      </p>

      <div className="adm-branding-grid">
        <label className="adm-field">
          <span>Aniversariante 1 (lado azul-marinho)</span>
          <input
            type="text"
            className="wa-input"
            disabled={!isAdmin}
            value={form.h0Name}
            onChange={(e) => set('h0Name', e.target.value)}
            placeholder="Ex.: Nome do 1º homenageado"
          />
        </label>
        <label className="adm-field adm-field-sm">
          <span>Idade 1</span>
          <input
            type="number"
            min="0"
            max="130"
            className="wa-input"
            disabled={!isAdmin}
            value={form.h0Age}
            onChange={(e) => set('h0Age', e.target.value)}
            placeholder="60"
          />
        </label>
        <label className="adm-field">
          <span>Aniversariante 2 (lado vinho)</span>
          <input
            type="text"
            className="wa-input"
            disabled={!isAdmin}
            value={form.h1Name}
            onChange={(e) => set('h1Name', e.target.value)}
            placeholder="Ex.: Nome do 2º homenageado"
          />
        </label>
        <label className="adm-field adm-field-sm">
          <span>Idade 2</span>
          <input
            type="number"
            min="0"
            max="130"
            className="wa-input"
            disabled={!isAdmin}
            value={form.h1Age}
            onChange={(e) => set('h1Age', e.target.value)}
            placeholder="14"
          />
        </label>
      </div>

      <div className="adm-branding-grid-2">
        <label className="adm-field">
          <span>Data e horário da festa (Horário de Brasília)</span>
          <input
            type="datetime-local"
            className="wa-input"
            disabled={!isAdmin}
            value={form.startsAtLocal}
            onChange={(e) => set('startsAtLocal', e.target.value)}
          />
        </label>
        <label className="adm-field">
          <span>Nome do local (opcional)</span>
          <input
            type="text"
            className="wa-input"
            disabled={!isAdmin}
            value={form.venueName}
            onChange={(e) => set('venueName', e.target.value)}
            placeholder="Ex.: Espaço de Eventos"
          />
        </label>
        <label className="adm-field">
          <span>Frase de boas-vindas no telão</span>
          <input
            type="text"
            className="wa-input"
            disabled={!isAdmin}
            value={form.copyWaiting}
            onChange={(e) => set('copyWaiting', e.target.value)}
          />
        </label>
        <label className="adm-field">
          <span>Frase do convite / assinatura</span>
          <input
            type="text"
            className="wa-input"
            disabled={!isAdmin}
            value={form.copyInvitation}
            onChange={(e) => set('copyInvitation', e.target.value)}
          />
        </label>
      </div>

      <div className="adm-branding-checks">
        <label className="small">
          <input type="checkbox" disabled={!isAdmin} checked={form.showDate} onChange={(e) => set('showDate', e.target.checked)} />
          Mostrar data na galeria
        </label>
        <label className="small">
          <input type="checkbox" disabled={!isAdmin} checked={form.showTime} onChange={(e) => set('showTime', e.target.checked)} />
          Mostrar horário (ex.: 19h)
        </label>
        <label className="small">
          <input type="checkbox" disabled={!isAdmin} checked={form.showVenue} onChange={(e) => set('showVenue', e.target.checked)} />
          Mostrar nome do local na galeria
        </label>
        <label className="small">
          <input type="checkbox" disabled={!isAdmin} checked={form.wallShowDate} onChange={(e) => set('wallShowDate', e.target.checked)} />
          Mostrar data no telão
        </label>
        <label className="small">
          <input type="checkbox" disabled={!isAdmin} checked={form.wallShowVenue} onChange={(e) => set('wallShowVenue', e.target.checked)} />
          Mostrar local no telão
        </label>
        <label className="small">
          <input type="checkbox" disabled={!isAdmin} checked={form.wallShowQr} onChange={(e) => set('wallShowQr', e.target.checked)} />
          Mostrar QR Code no telão
        </label>
      </div>
    </form>
  );
}
