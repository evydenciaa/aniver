// Pure shared parser, style catalog, and typography sizing for V19 interactive wall presentations.
// Mirrors apps/api/app/Modules/Presentations/Support/PresentationTextParser.php with zero DOM dependencies.

export const MIN_DURATION_SECONDS = 1;
export const MAX_DURATION_SECONDS = 120;
export const DEFAULT_DURATION_SECONDS = 30;
export const MAX_TEXT_NOTICE_CHARS = 500;
export const MAX_IMAGE_CAPTION_CHARS = 280;
export const MAX_LINES = 12;

export const PRESENTATION_STYLES = [
  {
    id: 'royal_gold',
    label: 'Dourado Real',
    description: 'Azul-marinho, bordô e moldura dourada da festa',
  },
  {
    id: 'navy_velvet',
    label: 'Azul-Marinho',
    description: 'Fundo azul-marinho profundo com filetes dourados',
  },
  {
    id: 'wine_gala',
    label: 'Bordô Gala',
    description: 'Veludo bordô festivo com alto contraste creme e dourado',
  },
];

export const PRESENTATION_STYLE_IDS = new Set(PRESENTATION_STYLES.map((s) => s.id));

/**
 * Pure parser mirroring PresentationTextParser::parse().
 * - "5-Texto" => 5s, "Texto"
 * - "10-Texto" => 10s, "Texto"
 * - Without prefix => defaultDuration (30s)
 * - Accepted duration range: 1..120s
 * - Preserves Unicode, accents, internal spaces, emojis, and line breaks.
 */
export function parsePresentationInput(
  raw,
  {
    kind = 'text_notice',
    explicitDuration = null,
    parsePrefix = true,
    defaultDuration = DEFAULT_DURATION_SECONDS,
  } = {},
) {
  if (kind !== 'text_notice' && kind !== 'image_caption') {
    return {ok: false, error: 'invalid_kind'};
  }
  if (typeof raw !== 'string') {
    return {ok: false, error: 'empty_text'};
  }

  let clean = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  // Strip ASCII control characters except \n and \t
  clean = clean.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]+/g, '');
  if (!clean.trim()) {
    return {ok: false, error: 'empty_text'};
  }

  let duration = Math.max(MIN_DURATION_SECONDS, Math.min(MAX_DURATION_SECONDS, Number(defaultDuration) || DEFAULT_DURATION_SECONDS));
  let prefixUsed = false;
  let body = clean;

  if (explicitDuration !== null && explicitDuration !== undefined && explicitDuration !== '') {
    const n = Number(explicitDuration);
    if (!Number.isInteger(n) || n < MIN_DURATION_SECONDS || n > MAX_DURATION_SECONDS) {
      return {ok: false, error: 'invalid_duration'};
    }
    duration = n;
  }

  if (parsePrefix) {
    const leadTrimmed = clean.replace(/^[ \t]+/, '');
    const match = leadTrimmed.match(/^([+-]?\d+)-([\s\S]*)$/);
    if (match) {
      const rawNum = match[1];
      if (rawNum.startsWith('-') || rawNum.startsWith('+') || rawNum.length > 6) {
        return {ok: false, error: 'invalid_duration'};
      }
      const parsedSec = Number.parseInt(rawNum, 10);
      if (!Number.isFinite(parsedSec) || parsedSec < MIN_DURATION_SECONDS || parsedSec > MAX_DURATION_SECONDS) {
        return {ok: false, error: 'invalid_duration'};
      }
      if (explicitDuration === null || explicitDuration === undefined || explicitDuration === '') {
        duration = parsedSec;
      }
      prefixUsed = true;
      body = match[2];
    }
  }

  body = body.trim();
  if (!body) {
    return {ok: false, error: 'empty_text'};
  }

  const lineCount = body.split('\n').length;
  if (lineCount > MAX_LINES) {
    return {ok: false, error: 'too_many_lines'};
  }

  const charCount = Array.from(body).length;
  const maxChars = kind === 'image_caption' ? MAX_IMAGE_CAPTION_CHARS : MAX_TEXT_NOTICE_CHARS;
  if (charCount > maxChars) {
    return {ok: false, error: 'text_too_long'};
  }

  return {
    ok: true,
    text: body,
    durationSeconds: duration,
    prefixUsed,
    charCount,
    lineCount,
  };
}

/**
 * Compute adaptive Full HD typography tier by Unicode character count and line count.
 * Shared between /tela renderer and /admin 16:9 preview so proportions match cleanly.
 */
export function computePresentationTypography(text, kind = 'text_notice') {
  const safe = typeof text === 'string' ? text : '';
  const charCount = Array.from(safe).length;
  const lineCount = safe ? safe.split('\n').length : 1;

  if (kind === 'image_caption') {
    if (charCount <= 45 && lineCount <= 2) return {sizeTier: 'lg', charCount, lineCount};
    if (charCount <= 120 && lineCount <= 3) return {sizeTier: 'md', charCount, lineCount};
    if (charCount <= 200 && lineCount <= 4) return {sizeTier: 'sm', charCount, lineCount};
    return {sizeTier: 'xs', charCount, lineCount};
  }

  if (charCount <= 36 && lineCount <= 2) return {sizeTier: 'xl', charCount, lineCount};
  if (charCount <= 95 && lineCount <= 4) return {sizeTier: 'lg', charCount, lineCount};
  if (charCount <= 185 && lineCount <= 6) return {sizeTier: 'md', charCount, lineCount};
  if (charCount <= 320 && lineCount <= 9) return {sizeTier: 'sm', charCount, lineCount};
  return {sizeTier: 'xs', charCount, lineCount};
}

/**
 * Compute proportional [minPx, maxPx] font-size bounds for the auto-fit binary search
 * in /tela so short messages look bold and monumental across 1280x720, 1920x1080, and 3840x2160
 * while long messages always stay strictly inside the 5% safe area.
 */
export function getPresentationFontBounds(sizeTier, kind = 'text_notice', hostWidth = 1920) {
  const w = Math.max(320, Number(hostWidth) || 1920);
  if (kind === 'image_caption') {
    const map = {
      lg: Math.min(104, w * 0.028),
      md: Math.min(84, w * 0.023),
      sm: Math.min(68, w * 0.019),
      xs: Math.min(56, w * 0.0155),
    };
    const maxPx = Math.max(18, Math.round(map[sizeTier] ?? map.md));
    const minPx = Math.max(13, Math.round(w * 0.009));
    return {minPx: Math.min(minPx, maxPx), maxPx};
  }

  const map = {
    xl: Math.min(300, w * 0.078),
    lg: Math.min(230, w * 0.06),
    md: Math.min(176, w * 0.046),
    sm: Math.min(138, w * 0.036),
    xs: Math.min(112, w * 0.029),
  };
  const maxPx = Math.max(24, Math.round(map[sizeTier] ?? map.md));
  const minPx = Math.max(16, Math.round(w * 0.0115));
  return {minPx: Math.min(minPx, maxPx), maxPx};
}
