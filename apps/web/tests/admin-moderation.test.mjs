import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyEditorialReceipt,
  computeGridColumns,
  formatDuration,
  formatSaoPauloCompact,
  formatSaoPauloFull,
  getSenderDisplay,
  getSenderRoleInfo,
  isIncomingStale,
  mergeAdminItems,
  replaceAdminItem,
} from '../src/app/admin/admin-media-store.js';

function makeItem(n, overrides = {}) {
  return {
    id: `m-${String(n).padStart(4, '0')}`,
    cursorId: n,
    seq: n,
    version: 1,
    editorialRevision: 0,
    type: n % 5 === 0 ? 'video' : 'image',
    sourceKind: n % 2 === 0 ? 'whatsapp' : 'manual',
    senderName: n % 2 === 0 ? `Convidado ${n}` : 'Admin',
    senderFromMe: false,
    originalFilename: n % 2 === 0 ? null : `IMG_${n}.JPG`,
    hidden: false,
    featured: false,
    processingStatus: 'ready',
    safetyStatus: 'approved',
    reactionState: null,
    reactionEmoji: null,
    src: `/media/m-${n}/gallery_1600/1?v=1`,
    poster: n % 5 === 0 ? `/media/m-${n}/poster_960/1?v=1` : null,
    publishedAt: '2026-12-17T11:30:33+00:00',
    ...overrides,
  };
}

test('computeGridColumns maps mobile(2), tablet(3), notebook(4), desktop(5-6)', () => {
  assert.equal(computeGridColumns(390), 2);
  assert.equal(computeGridColumns(640), 3);
  assert.equal(computeGridColumns(960), 4);
  assert.equal(computeGridColumns(1280), 5);
  assert.equal(computeGridColumns(1600), 6);
});

test('ADM08 formatting: America/Sao_Paulo timezone, duration, and non-invented sender display', () => {
  // 11:30:33 UTC == 08:30:33 America/Sao_Paulo (-03:00)
  assert.equal(formatSaoPauloCompact('2026-12-17T11:30:33Z'), '17/12 08:30');
  assert.equal(formatSaoPauloFull('2026-12-17T11:30:33Z'), '17/12/2026 08:30:33');
  assert.equal(formatSaoPauloFull(null), 'Não informado');
  assert.equal(formatDuration(5534), '0:06');
  assert.equal(formatDuration(65000), '1:05');
  assert.equal(formatDuration(null), null);

  assert.equal(getSenderDisplay({sourceKind: 'whatsapp', senderName: 'Maria Silva', senderFromMe: false}), 'Maria Silva');
  assert.equal(getSenderDisplay({sourceKind: 'whatsapp', senderName: null, senderFromMe: false}), 'WhatsApp');
  assert.equal(getSenderDisplay({sourceKind: 'whatsapp', senderName: null, senderFromMe: true}), 'Próprio celular');
  assert.equal(getSenderDisplay({sourceKind: 'manual', senderName: 'Fotógrafo', senderFromMe: false}), 'Fotógrafo');
});

test('ADM01/ADM03/ADM04: applyEditorialReceipt updates revision, version, hidden, featured cleanly', () => {
  const list = [makeItem(2), makeItem(1)];
  const hiddenList = applyEditorialReceipt(list, {
    media_id: 'm-0002',
    action: 'hide',
    hidden: true,
    featured: false,
    feature_sequence: null,
    safety_status: 'approved',
    revision: 1,
    public_version: 2,
    published_sequence: 2,
  }, 'all');
  assert.equal(hiddenList.length, 2);
  assert.equal(hiddenList[0].hidden, true);
  assert.equal(hiddenList[0].editorialRevision, 1);
  assert.equal(hiddenList[0].version, 2);
  assert.strictEqual(hiddenList[1], list[1], 'unchanged cards preserve identity');

  // On published tab, hiding removes item from view
  const publishedTabAfterHide = applyEditorialReceipt(list, {
    media_id: 'm-0002',
    action: 'hide',
    hidden: true,
    featured: false,
    revision: 1,
    public_version: 2,
  }, 'published');
  assert.equal(publishedTabAfterHide.length, 1);
  assert.equal(publishedTabAfterHide[0].id, 'm-0001');

  // Replace single item after 409 sync
  const synced = replaceAdminItem(hiddenList, makeItem(2, {hidden: false, featured: true, editorialRevision: 3}), 'all');
  assert.equal(synced[0].hidden, false);
  assert.equal(synced[0].featured, true);
  assert.equal(synced[0].editorialRevision, 3);
});

test('ADM09/ADM10/ADM15: 3000-item incremental merge preserves object references & appends pages cleanly', () => {
  const page1 = Array.from({length: 48}, (_, i) => makeItem(3000 - i));
  const page2 = Array.from({length: 48}, (_, i) => makeItem(2952 - i));
  const appended = mergeAdminItems(page1, page2, 'append');
  assert.equal(appended.length, 96);
  assert.strictEqual(appended[0], page1[0]);
  assert.equal(appended[95].cursorId, 2905);

  // Prepend 3 new items while keeping all 96 loaded items below and preserving references
  const incomingTop = [makeItem(3003), makeItem(3002), makeItem(3001), makeItem(3000)];
  const merged = mergeAdminItems(appended, incomingTop, 'prepend');
  assert.equal(merged.length, 99);
  assert.equal(merged[0].cursorId, 3003);
  assert.strictEqual(merged[3], page1[0], 'unchanged top existing item keeps identity');

  // Scale benchmark: merge 3,000 items incrementally well under 50ms
  const big = Array.from({length: 3000}, (_, i) => makeItem(3000 - i));
  const t0 = performance.now();
  const refresh = mergeAdminItems(big, [makeItem(3001), makeItem(3000, {featured: true, editorialRevision: 1})], 'prepend');
  const elapsed = performance.now() - t0;
  assert.equal(refresh.length, 3001);
  assert.equal(refresh[0].cursorId, 3001);
  assert.equal(refresh[1].featured, true);
  assert.strictEqual(refresh[2], big[1]);
  assert.ok(elapsed < 100, `3000-item merge took ${elapsed.toFixed(1)}ms (expected < 100ms)`);
});

test('Phase 3.1/3.2/3.4: role badges, Safari PG timestamp normalization, and stale-poll monotonic guard', () => {
  // Legacy PostgreSQL space-separated timestamptz must normalize cleanly to America/Sao_Paulo
  assert.equal(formatSaoPauloCompact('2026-12-17 11:30:33+00'), '17/12 08:30');
  assert.equal(formatSaoPauloFull('2026-12-17 11:30:33+00'), '17/12/2026 08:30:33');

  // Distinct sender roles: own_account, participant, operator
  const ownRole = getSenderRoleInfo({sourceKind: 'whatsapp', senderFromMe: true, groupContext: 'Grupo autorizado'});
  assert.equal(ownRole.role, 'own_account');
  assert.equal(ownRole.badgeLabel, 'Conta própria');

  const partRole = getSenderRoleInfo({sourceKind: 'whatsapp', senderFromMe: false, groupContext: 'Grupo autorizado'});
  assert.equal(partRole.role, 'participant');
  assert.equal(partRole.badgeLabel, 'Grupo WA');

  const opRole = getSenderRoleInfo({sourceKind: 'manual', operatorUsername: 'admin'});
  assert.equal(opRole.role, 'operator');
  assert.match(opRole.fullLabel, /@admin/);

  assert.equal(
    getSenderDisplay({sourceKind: 'whatsapp', senderName: null, senderFromMe: false, senderTag: '••3954'}),
    'Participante ••3954'
  );

  // Stale in-flight poll (rev 0, hidden=false) MUST NOT clobber confirmed receipt (rev 1, hidden=true)
  const confirmed = makeItem(10, {hidden: true, editorialRevision: 1, version: 2});
  const stalePoll = makeItem(10, {hidden: false, editorialRevision: 0, version: 1});
  assert.equal(isIncomingStale(confirmed, stalePoll), true);
  const afterPoll = mergeAdminItems([confirmed], [stalePoll], 'prepend');
  assert.equal(afterPoll[0].hidden, true);
  assert.equal(afterPoll[0].editorialRevision, 1);

  const afterReplaceStale = replaceAdminItem([confirmed], stalePoll, 'all');
  assert.equal(afterReplaceStale[0].hidden, true);
  assert.equal(afterReplaceStale[0].editorialRevision, 1);
});
