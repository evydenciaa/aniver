// Pure state & formatting helpers for the admin moderation center (zero DOM/React coupling).

const SP_TZ = 'America/Sao_Paulo';

const compactFmt = new Intl.DateTimeFormat('pt-BR', {
  timeZone: SP_TZ,
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const fullFmt = new Intl.DateTimeFormat('pt-BR', {
  timeZone: SP_TZ,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

export function computeGridColumns(width) {
  const w = Number(width) || 0;
  if (w >= 1600) return 6;
  if (w >= 1280) return 5;
  if (w >= 960) return 4;
  if (w >= 640) return 3;
  return 2;
}

function parseTimestamp(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  let str = String(value).trim();
  if (!str) return null;
  // Normalize legacy Postgres "YYYY-MM-DD HH:MM:SS+00" for WebKit/Safari compatibility
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(str)) {
    str = str.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00');
  }
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatSaoPauloCompact(iso) {
  const d = parseTimestamp(iso);
  if (!d) return '—';
  return compactFmt.format(d).replace(',', '');
}

export function formatSaoPauloFull(iso) {
  const d = parseTimestamp(iso);
  if (!d) return 'Não informado';
  return fullFmt.format(d).replace(',', '');
}

export function formatDuration(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return null;
  const totalSec = Math.max(1, Math.round(n / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function getSenderDisplay(item) {
  if (!item) return '—';
  if (item.sourceKind === 'whatsapp') {
    if (item.senderName && String(item.senderName).trim() !== '') {
      return String(item.senderName).trim();
    }
    if (item.senderFromMe || item.senderRole === 'own_account') {
      return 'Próprio celular';
    }
    if (item.senderTag && String(item.senderTag).trim() !== '') {
      return `Participante ${String(item.senderTag).trim()}`;
    }
    return 'WhatsApp';
  }
  if (item.senderName && String(item.senderName).trim() !== '') {
    return String(item.senderName).trim();
  }
  return 'Envio da câmera';
}

export function getSenderRoleInfo(item) {
  if (!item) return {role: 'unknown', badgeLabel: 'Mídia', fullLabel: 'Origem desconhecida'};
  const isWa = item.sourceKind === 'whatsapp';
  if (isWa && (item.senderFromMe || item.senderRole === 'own_account')) {
    return {
      role: 'own_account',
      badgeLabel: 'Conta própria',
      fullLabel: item.groupContext ? `${item.groupContext} · Conta própria` : 'Conta própria (WhatsApp)',
    };
  }
  if (isWa) {
    return {
      role: 'participant',
      badgeLabel: 'Grupo WA',
      fullLabel: item.groupContext ? `${item.groupContext} · Participante` : 'Participante (WhatsApp)',
    };
  }
  const opUser = item.operatorUsername ? `@${item.operatorUsername}` : '';
  return {
    role: 'operator',
    badgeLabel: 'Operador',
    fullLabel: opUser ? `Operador ${opUser} (Câmera)` : 'Operador (Envio da câmera)',
  };
}

export function matchesAdminTab(item, activeTab = 'all') {
  if (!item) return false;
  switch (activeTab) {
    case 'published':
      return !item.featured && Boolean(item.publishedAt) && item.processingStatus === 'ready' && item.safetyStatus === 'approved' && !item.hidden;
    case 'featured':
      return Boolean(item.publishedAt) && item.processingStatus === 'ready' && item.safetyStatus === 'approved' && Boolean(item.featured) && !item.hidden;
    case 'hidden':
      return Boolean(item.hidden);
    case 'processing':
      return ['received', 'downloading', 'queued', 'processing', 'retrying'].includes(item.processingStatus);
    case 'failed':
      return item.processingStatus === 'failed' || item.safetyStatus === 'quarantined';
    default:
      return true;
  }
}

export function isIncomingStale(oldItem, incomingItem) {
  if (!oldItem || !incomingItem || oldItem.id !== incomingItem.id) return false;
  const oldRev = Number(oldItem.editorialRevision) || 0;
  const incRev = Number(incomingItem.editorialRevision) || 0;
  if (incRev < oldRev) return true;
  if (incRev === oldRev) {
    const oldVer = Number(oldItem.version) || 0;
    const incVer = Number(incomingItem.version) || 0;
    if (incVer < oldVer) return true;
  }
  return false;
}

export function isAdminItemUnchanged(a, b) {
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    a.cursorId === b.cursorId &&
    a.editorialRevision === b.editorialRevision &&
    a.version === b.version &&
    a.hidden === b.hidden &&
    a.featured === b.featured &&
    a.processingStatus === b.processingStatus &&
    a.safetyStatus === b.safetyStatus &&
    a.reactionState === b.reactionState &&
    a.reactionEmoji === b.reactionEmoji &&
    a.src === b.src &&
    a.poster === b.poster &&
    a.senderName === b.senderName &&
    a.errorCode === b.errorCode
  );
}

/**
 * Incremental stable merge by media ID. Preserves object identity for unchanged cards
 * so React.memo cards and TanStack Virtual rows do not flicker or reset scroll.
 */
export function mergeAdminItems(existing, incoming, mode = 'replace') {
  const prev = Array.isArray(existing) ? existing : [];
  const next = Array.isArray(incoming) ? incoming : [];
  const prevById = new Map(prev.map((item) => [item.id, item]));

  const reuseOrNew = (item, guardMonotonic = false) => {
    const old = prevById.get(item.id);
    if (old && guardMonotonic && isIncomingStale(old, item)) {
      return old;
    }
    return old && isAdminItemUnchanged(old, item) ? old : item;
  };

  if (mode === 'replace') {
    return next.map((item) => reuseOrNew(item, false));
  }

  if (mode === 'append') {
    const out = prev.slice();
    const indexById = new Map(out.map((item, idx) => [item.id, idx]));
    for (const item of next) {
      const resolved = reuseOrNew(item, true);
      const idx = indexById.get(item.id);
      if (idx === undefined) {
        indexById.set(item.id, out.length);
        out.push(resolved);
      } else if (out[idx] !== resolved) {
        out[idx] = resolved;
      }
    }
    return out;
  }

  if (mode === 'prepend') {
    const incomingById = new Map(next.map((item) => [item.id, reuseOrNew(item, true)]));
    const brandNew = [];
    for (const item of next) {
      if (!prevById.has(item.id)) {
        brandNew.push(incomingById.get(item.id));
      }
    }
    brandNew.sort((a, b) => (Number(b.cursorId) || 0) - (Number(a.cursorId) || 0));
    const updatedPrev = prev.map((item) => incomingById.get(item.id) ?? item);
    return [...brandNew, ...updatedPrev];
  }

  return next.map((item) => reuseOrNew(item, false));
}

/**
 * Apply a single confirmed server editorial receipt (from POST /api/admin/media/:id/:action)
 * without re-fetching the entire grid.
 */
export function applyEditorialReceipt(items, receipt, activeTab = 'all') {
  if (!Array.isArray(items) || !receipt?.media_id) return items ?? [];
  if (receipt.deleted || receipt.action === 'delete') return items.filter(item => item.id !== receipt.media_id);
  const next = [];
  for (const item of items) {
    if (item.id !== receipt.media_id) {
      next.push(item);
      continue;
    }
    const updated = {
      ...item,
      hidden: Boolean(receipt.hidden),
      featured: Boolean(receipt.featured) && !receipt.hidden,
      featureSeq: receipt.feature_sequence ?? null,
      safetyStatus: receipt.safety_status ?? item.safetyStatus,
      editorialRevision: Number.isFinite(Number(receipt.revision)) ? Number(receipt.revision) : item.editorialRevision,
      version: Number.isFinite(Number(receipt.public_version)) ? Number(receipt.public_version) : item.version,
      seq: receipt.published_sequence !== null && receipt.published_sequence !== undefined
        ? Number(receipt.published_sequence)
        : item.seq,
      processingStatus: receipt.action === 'reprocess' ? 'queued' : item.processingStatus,
    };
    if (matchesAdminTab(updated, activeTab)) {
      next.push(updated);
    }
  }
  return next;
}

/**
 * Replace a single hydrated admin item (e.g., after 409 conflict sync from GET /api/admin/media/:id).
 */
export function replaceAdminItem(items, freshItem, activeTab = 'all') {
  if (!Array.isArray(items) || !freshItem?.id) return items ?? [];
  const next = [];
  for (const item of items) {
    if (item.id !== freshItem.id) {
      next.push(item);
      continue;
    }
    const chosen = isIncomingStale(item, freshItem) ? item : freshItem;
    if (matchesAdminTab(chosen, activeTab)) {
      next.push(isAdminItemUnchanged(item, chosen) ? item : chosen);
    }
  }
  return next;
}

