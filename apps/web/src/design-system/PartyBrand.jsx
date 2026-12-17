import React from 'react';
import {Calendar, MapPin} from 'lucide-react';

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

export function PartyBrand({event, compact = false, showDate = false, showTime = false, showVenue = false, variant = 'hero'}) {
  const honorees = Array.isArray(event?.honorees) ? event.honorees.filter((h) => h?.name) : [];
  const day = showDate ? formatEventDate(event?.startsAt, showTime) : null;
  const venueName = showVenue && event?.venueName ? event.venueName : null;

  if (compact) {
    return (
      <div className="party-brand compact">
        <div className="brand-names brand-names-inline">
          {honorees.length > 0 ? (
            honorees.map((h, i) => (
              <React.Fragment key={i}>
                {i > 0 && <span className="brand-amp-inline" aria-hidden>&amp;</span>}
                <div className={`honoree honoree-${h.accent || (i === 0 ? 'navy' : 'wine')}`}>
                  <strong>{h.name}</strong>
                  {h.age !== null && h.age !== undefined && <span>{h.age} anos</span>}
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
        <svg width="16" height="10" viewBox="0 0 16 10" fill="none">
          <path d="M8 1L11.5 5L8 9L4.5 5L8 1Z" stroke="#E7C68B" strokeWidth="1" />
          <circle cx="8" cy="5" r="1.3" fill="#E7C68B" />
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
    </div>
  );
}

/**
 * Refined modern architectural Royal Duo backdrop:
 * subtle dual-tone navy/wine ambient light + crisp geometric champagne hairlines (zero cartoonish circles).
 */
export function Ornaments() {
  return (
    <div className="ornaments ornaments-editorial" aria-hidden="true">
      <div className="orn-glow orn-glow-left" />
      <div className="orn-glow orn-glow-right" />
      <div className="orn-frame" />
      <svg className="orn-corner orn-tl" width="28" height="28" viewBox="0 0 28 28" fill="none">
        <path d="M1 27V7C1 3.686 3.686 1 7 1H27" stroke="#E7C68B" strokeOpacity="0.45" strokeWidth="1" />
        <path d="M5 23V9C5 6.791 6.791 5 9 5H23" stroke="#E7C68B" strokeOpacity="0.2" strokeWidth="1" />
      </svg>
      <svg className="orn-corner orn-tr" width="28" height="28" viewBox="0 0 28 28" fill="none">
        <path d="M27 27V7C27 3.686 24.314 1 21 1H1" stroke="#E7C68B" strokeOpacity="0.45" strokeWidth="1" />
        <path d="M23 23V9C23 6.791 21.209 5 19 5H5" stroke="#E7C68B" strokeOpacity="0.2" strokeWidth="1" />
      </svg>
      <svg className="orn-corner orn-bl" width="28" height="28" viewBox="0 0 28 28" fill="none">
        <path d="M1 1V21C1 24.314 3.686 27 7 27H27" stroke="#E7C68B" strokeOpacity="0.35" strokeWidth="1" />
      </svg>
      <svg className="orn-corner orn-br" width="28" height="28" viewBox="0 0 28 28" fill="none">
        <path d="M27 1V21C27 24.314 24.314 27 21 27H1" stroke="#E7C68B" strokeOpacity="0.35" strokeWidth="1" />
      </svg>
    </div>
  );
}
