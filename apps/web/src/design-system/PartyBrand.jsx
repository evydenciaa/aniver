import React from 'react';
import {Calendar, MapPin} from 'lucide-react';

export function normalizeHonorees(event) {
  const raw = Array.isArray(event?.honorees) ? event.honorees : [];
  return raw
    .filter((h) => h && typeof h.name === 'string' && h.name.trim())
    .slice(0, 2)
    .map((h, i) => ({
      name: h.name.trim(),
      age: h.age !== null && h.age !== undefined && Number.isFinite(Number(h.age)) ? Number(h.age) : null,
      accent: h.accent === 'wine' ? 'wine' : (h.accent === 'navy' ? 'navy' : (i === 0 ? 'navy' : 'wine')),
    }));
}

/**
 * Refined honoree signature (elegant serif names + age pills) shared between
 * /admin 16:9 presentation preview and /tela Royal Duo presentation cards.
 * Zero hardcoded names — consumes manifest.event.honorees dynamically.
 */
export function PresentationHonoreesSignature({event}) {
  const honorees = normalizeHonorees(event);
  if (honorees.length === 0) {
    const title = typeof event?.title === 'string' ? event.title.trim() : '';
    if (!title) return null;
    return (
      <div className="wall-pres-brand" data-testid="wall-presentation-brand">
        <span className="wall-pres-event-label">{title}</span>
      </div>
    );
  }

  return (
    <div className="wall-pres-brand" data-testid="wall-presentation-brand">
      {honorees.map((h, i) => (
        <React.Fragment key={i}>
          {i > 0 && <span className="wall-pres-brand-amp" aria-hidden="true">&amp;</span>}
          <span className={`wall-pres-honoree accent-${h.accent}`}>
            <strong className="wall-pres-honoree-name">{h.name}</strong>
            {h.age !== null && <span className="wall-pres-honoree-age">{h.age} anos</span>}
          </span>
        </React.Fragment>
      ))}
    </div>
  );
}

export function formatEventTitle(event, suffix = 'Galeria ao Vivo') {
  const honorees = Array.isArray(event?.honorees) ? event.honorees.filter((h) => h?.name) : [];
  if (honorees.length >= 2) {
    const a = honorees[0].age !== null && honorees[0].age !== undefined ? `${honorees[0].name} ${honorees[0].age}` : honorees[0].name;
    const b = honorees[1].age !== null && honorees[1].age !== undefined ? `${honorees[1].name} ${honorees[1].age}` : honorees[1].name;
    return `${a} & ${b} • ${suffix}`;
  }
  if (honorees.length === 1) {
    const a = honorees[0].age !== null && honorees[0].age !== undefined ? `${honorees[0].name} ${honorees[0].age} anos` : honorees[0].name;
    return `${a} • ${suffix}`;
  }
  return `${event?.title || 'ANIVER'} • ${suffix}`;
}

export function formatShortNames(event) {
  const honorees = Array.isArray(event?.honorees) ? event.honorees.filter((h) => h?.name) : [];
  if (honorees.length >= 2) {
    const a = honorees[0].age !== null && honorees[0].age !== undefined ? `${honorees[0].name} ${honorees[0].age}` : honorees[0].name;
    const b = honorees[1].age !== null && honorees[1].age !== undefined ? `${honorees[1].name} ${honorees[1].age}` : honorees[1].name;
    return `${a} & ${b}`;
  }
  if (honorees.length === 1) {
    return honorees[0].age !== null && honorees[0].age !== undefined
      ? `${honorees[0].name} • ${honorees[0].age} anos`
      : honorees[0].name;
  }
  return event?.title || 'Galeria ao Vivo';
}

function formatEventDate(startsAt, showTime = false) {
  if (!startsAt) return null;
  const d = new Date(startsAt);
  if (Number.isNaN(d.getTime())) return null;
  const dateStr = new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    timeZone: 'America/Sao_Paulo',
  }).format(d);
  if (!showTime) return dateStr;
  const timeStr = new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'America/Sao_Paulo',
  }).format(d);
  return `${dateStr} · ${timeStr.replace(':00', 'h')}`;
}

export function PartyBrand({
  event,
  compact = false,
  showDate = false,
  showTime = false,
  showVenue = false,
  variant = 'hero',
}) {
  const honorees = Array.isArray(event?.honorees) ? event.honorees.filter((h) => h?.name) : [];
  const day = showDate ? formatEventDate(event?.startsAt, showTime) : null;
  const venueName = showVenue && event?.venueName ? event.venueName : null;
  const invitationNote = variant === 'hero' && typeof event?.copy?.invitationNote === 'string' && event.copy.invitationNote.trim()
    ? event.copy.invitationNote.trim()
    : null;

  if (compact) {
    return (
      <div className="party-brand compact">
        <div className="brand-names brand-names-inline">
          {honorees.length > 0 ? (
            honorees.map((h, i) => (
              <React.Fragment key={i}>
                {i > 0 && <span className="brand-amp-inline" aria-hidden>&amp;</span>}
                <div className={`honoree accent-${h.accent || (i === 0 ? 'navy' : 'wine')}`}>
                  <strong>{h.name}</strong>
                  {h.age !== null && h.age !== undefined && <span className="honoree-age">{h.age} anos</span>}
                </div>
              </React.Fragment>
            ))
          ) : (
            <div className="honoree"><strong>{event?.title || 'Nossa celebração'}</strong></div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={`party-brand party-brand--${variant}`}>
      <div className="brand-crest" aria-hidden="true">
        <span className="crest-line" />
        <svg width="26" height="14" viewBox="0 0 26 14" fill="none">
          <path d="M13 1.5L16.5 7L13 12.5L9.5 7L13 1.5Z" stroke="#E7C68B" strokeWidth="1" />
          <circle cx="13" cy="7" r="1.5" fill="#E7C68B" />
          <path d="M6.5 7C4.5 5 2.5 5.2 1.2 7C2.5 8.8 4.5 9 6.5 7Z" stroke="#E7C68B" strokeOpacity="0.65" strokeWidth="0.9" />
          <path d="M19.5 7C21.5 5 23.5 5.2 24.8 7C23.5 8.8 21.5 9 19.5 7Z" stroke="#E7C68B" strokeOpacity="0.65" strokeWidth="0.9" />
        </svg>
        <span className="crest-line" />
      </div>

      <div className="brand-kicker">
        {honorees.length >= 2 ? 'Celebração Especial' : (event?.title || 'Celebração')}
      </div>

      <div className={'brand-names' + (honorees.length === 2 ? ' is-duo' : ' is-single')}>
        {honorees.length > 0 ? (
          honorees.map((h, i) => (
            <React.Fragment key={i}>
              {i === 1 && (
                <div className="brand-divider" aria-hidden="true">
                  <span className="brand-divider-line" />
                  <span className="brand-amp">&amp;</span>
                  <span className="brand-divider-line" />
                </div>
              )}
              <div className={`honoree honoree-${i} accent-${h.accent || (i === 0 ? 'navy' : 'wine')}`}>
                <strong>{h.name}</strong>
                {h.age !== null && h.age !== undefined && (
                  <span className="honoree-age">{h.age} anos</span>
                )}
              </div>
            </React.Fragment>
          ))
        ) : (
          <div className="honoree">
            <strong>{event?.title || 'Nossa celebração'}</strong>
          </div>
        )}
      </div>

      <div className="gold-rule" aria-hidden="true" />

      {(day || venueName) ? (
        <div className="brand-meta-row">
          {day && (
            <span className="brand-meta-chip brand-date">
              <Calendar size={11} aria-hidden /> {day}
            </span>
          )}
          {venueName && (
            <span className="brand-meta-chip">
              <MapPin size={11} aria-hidden /> {venueName}
            </span>
          )}
        </div>
      ) : (
        <p className="brand-sub">{event?.subtitle || 'Memórias da nossa festa'}</p>
      )}

      {invitationNote && <p className="brand-note">{invitationNote}</p>}
    </div>
  );
}

/**
 * Refined modern architectural Royal Duo backdrop:
 * subtle dual-tone navy/wine ambient light + golden arch & geometric champagne filigree.
 */
export function Ornaments() {
  return (
    <div className="ornaments ornaments-editorial" aria-hidden="true">
      <div className="orn-glow orn-glow-left" />
      <div className="orn-glow orn-glow-right" />
      <div className="orn-arch" />
      <div className="orn-frame" />
      <svg className="orn-corner orn-tl" width="32" height="32" viewBox="0 0 32 32" fill="none">
        <path d="M1 31V9C1 4.582 4.582 1 9 1H31" stroke="#E7C68B" strokeOpacity="0.48" strokeWidth="1" />
        <path d="M5 26V11C5 7.686 7.686 5 11 5H26" stroke="#E7C68B" strokeOpacity="0.22" strokeWidth="1" />
        <circle cx="9.5" cy="9.5" r="1.4" fill="#E7C68B" fillOpacity="0.55" />
      </svg>
      <svg className="orn-corner orn-tr" width="32" height="32" viewBox="0 0 32 32" fill="none">
        <path d="M31 31V9C31 4.582 27.418 1 23 1H1" stroke="#E7C68B" strokeOpacity="0.48" strokeWidth="1" />
        <path d="M27 26V11C27 7.686 24.314 5 21 5H6" stroke="#E7C68B" strokeOpacity="0.22" strokeWidth="1" />
        <circle cx="22.5" cy="9.5" r="1.4" fill="#E7C68B" fillOpacity="0.55" />
      </svg>
      <svg className="orn-corner orn-bl" width="28" height="28" viewBox="0 0 28 28" fill="none">
        <path d="M1 1V21C1 24.314 3.686 27 7 27H27" stroke="#E7C68B" strokeOpacity="0.34" strokeWidth="1" />
      </svg>
      <svg className="orn-corner orn-br" width="28" height="28" viewBox="0 0 28 28" fill="none">
        <path d="M27 1V21C27 24.314 24.314 27 21 27H1" stroke="#E7C68B" strokeOpacity="0.34" strokeWidth="1" />
      </svg>
    </div>
  );
}
