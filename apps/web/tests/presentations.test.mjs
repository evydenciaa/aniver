import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePresentationTypography,
  getPresentationFontBounds,
  parsePresentationInput,
} from '../src/features/wall/presentation-parser.js';
import {
  MAX_CONSECUTIVE_PRESENTATIONS,
  choose,
  chooseNextPresentation,
  complete,
  completePresentation,
  initialState,
} from '../src/features/wall/engine/scheduler.js';
import {createSeenPresentationsLedger} from '../src/app/store/media-store.js';

test('V19 parser: handles 5-Texto, 10-Texto, 30s default, 1..120 bounds, Unicode, emojis, spaces & newlines', () => {
  const r5 = parsePresentationInput('5-Texto curto');
  assert.equal(r5.ok, true);
  assert.equal(r5.durationSeconds, 5);
  assert.equal(r5.text, 'Texto curto');
  assert.equal(r5.prefixUsed, true);

  const r10 = parsePresentationInput('10-Parabéns   à família 🎉\r\nLinha 2 — nota 5-estrelas');
  assert.equal(r10.ok, true);
  assert.equal(r10.durationSeconds, 10);
  assert.equal(r10.text, 'Parabéns   à família 🎉\nLinha 2 — nota 5-estrelas');

  const rDef = parsePresentationInput('Aviso sem prefixo');
  assert.equal(rDef.ok, true);
  assert.equal(rDef.durationSeconds, 30);
  assert.equal(rDef.prefixUsed, false);

  assert.equal(parsePresentationInput('1-Min').durationSeconds, 1);
  assert.equal(parsePresentationInput('120-Max').durationSeconds, 120);

  // Rejections
  assert.equal(parsePresentationInput('').error, 'empty_text');
  assert.equal(parsePresentationInput('   \n  ').error, 'empty_text');
  assert.equal(parsePresentationInput('10-   ').error, 'empty_text');
  assert.equal(parsePresentationInput('0-Inválido').error, 'invalid_duration');
  assert.equal(parsePresentationInput('121-Inválido').error, 'invalid_duration');
  assert.equal(parsePresentationInput('-5-Inválido').error, 'invalid_duration');
  assert.equal(parsePresentationInput('é'.repeat(501), {kind: 'text_notice'}).error, 'text_too_long');
  assert.equal(parsePresentationInput('🎉'.repeat(281), {kind: 'image_caption'}).error, 'text_too_long');
  assert.equal(parsePresentationInput(Array(13).fill('L').join('\n')).error, 'too_many_lines');

  // Admin explicit duration with parsePrefix=false preserves numeric date prefix
  const rAdmin = parsePresentationInput('20-12-2026 Festa!', {explicitDuration: 45, parsePrefix: false});
  assert.equal(rAdmin.ok, true);
  assert.equal(rAdmin.durationSeconds, 45);
  assert.equal(rAdmin.text, '20-12-2026 Festa!');
});

test('V19 typography adapts tier cleanly by Unicode length and line count', () => {
  assert.equal(computePresentationTypography('Parabéns! 🎉', 'text_notice').sizeTier, 'xl');
  assert.equal(computePresentationTypography('A'.repeat(70), 'text_notice').sizeTier, 'lg');
  assert.equal(computePresentationTypography('A'.repeat(150), 'text_notice').sizeTier, 'md');
  assert.equal(computePresentationTypography('A'.repeat(260), 'text_notice').sizeTier, 'sm');
  assert.equal(computePresentationTypography('A'.repeat(400), 'text_notice').sizeTier, 'xs');
  assert.equal(computePresentationTypography('Foto linda!', 'image_caption').sizeTier, 'lg');
  assert.equal(computePresentationTypography('B'.repeat(240), 'image_caption').sizeTier, 'xs');

  // Auto-fit font bounds scale monotonically and give short notices bold Full HD presence
  const xl = getPresentationFontBounds('xl', 'text_notice', 1920);
  const lg = getPresentationFontBounds('lg', 'text_notice', 1920);
  const md = getPresentationFontBounds('md', 'text_notice', 1920);
  const sm = getPresentationFontBounds('sm', 'text_notice', 1920);
  const xs = getPresentationFontBounds('xs', 'text_notice', 1920);
  assert.ok(xl.maxPx >= 130 && xl.maxPx <= 160, `Expected bold xl ceiling, got ${xl.maxPx}`);
  assert.ok(xl.maxPx > lg.maxPx && lg.maxPx > md.maxPx && md.maxPx > sm.maxPx && sm.maxPx > xs.maxPx);
  assert.ok(xs.minPx >= 16 && xs.minPx <= xs.maxPx);

  const capLg = getPresentationFontBounds('lg', 'image_caption', 1920);
  const capXs = getPresentationFontBounds('xs', 'image_caption', 1920);
  assert.ok(capLg.maxPx > capXs.maxPx && capXs.minPx >= 13);
});

test('V19 scheduler: 10 consecutive presentations obey FIFO + anti-starvation (3 pres : 1 media) and show_now priority', () => {
  const media = Array.from({length: 5}, (_, i) => ({
    id: `m${i + 1}`,
    seq: i + 1,
    type: 'image',
    hidden: false,
    featured: false,
    wallOnly: false,
  }));
  const queue = Array.from({length: 10}, (_, i) => ({
    id: `p${i + 1}`,
    kind: 'text_notice',
    displayMode: 'next_transition',
    priority: 0,
    state: 'queued',
    text: `Aviso ${i + 1}`,
    durationSeconds: 10,
  }));

  let state = initialState();
  const seen = new Set();
  const timeline = [];

  // Run until all 10 presentations finish
  for (let step = 0; step < 20 && seen.size < 10; step++) {
    const pSel = chooseNextPresentation(queue, state, media.length, seen, MAX_CONSECUTIVE_PRESENTATIONS);
    if (pSel) {
      timeline.push(`P:${pSel.id}`);
      seen.add(pSel.id);
      state = completePresentation(state, pSel.presentation, media, 10);
    } else {
      const mSel = choose(media, state, 10);
      timeline.push(`M:${mSel.id}`);
      state = complete(state, mSel, media, 10);
    }
  }

  assert.equal(seen.size, 10, 'all 10 queued presentations completed');
  const playedOrder = timeline.filter((x) => x.startsWith('P:')).map((x) => x.slice(2));
  assert.deepEqual(playedOrder, queue.map((q) => q.id), 'strict FIFO order preserved');
  // Exactly 3 presentations then 1 media interleave (anti-starvation!)
  assert.equal(timeline[0], 'P:p1');
  assert.equal(timeline[1], 'P:p2');
  assert.equal(timeline[2], 'P:p3');
  assert.ok(timeline[3].startsWith('M:'), 'media interleaved after 3 consecutive presentations');
  assert.equal(timeline[4], 'P:p4');

  // With 0 media available, all 10 play consecutively without blocking
  let emptyState = initialState();
  const emptySeen = new Set();
  for (let i = 0; i < 10; i++) {
    const sel = chooseNextPresentation(queue, emptyState, 0, emptySeen);
    assert.equal(sel?.id, `p${i + 1}`);
    emptySeen.add(sel.id);
    emptyState = completePresentation(emptyState, sel.presentation, [], 10);
  }

  // show_now always preempts even at anti-starvation cap
  const withShowNow = [
    ...queue,
    {id: 'p-urgent', kind: 'text_notice', displayMode: 'show_now', priority: 10, state: 'queued', text: 'Urgente', durationSeconds: 5},
  ];
  const atCapState = {...initialState(), presentationsSinceMedia: MAX_CONSECUTIVE_PRESENTATIONS};
  const urgentSel = chooseNextPresentation(withShowNow, atCapState, media.length, new Set());
  assert.equal(urgentSel?.id, 'p-urgent');
  assert.equal(urgentSel?.forced, true);
});

test('V19 scheduler: text_notice does NOT increment normalSince; image_caption marks photo played & counts +1 normal without immediate repeat', () => {
  const media = [
    {id: 'm1', seq: 1, type: 'image', hidden: false, featured: false, wallOnly: false},
    {id: 'm2', seq: 2, type: 'image', hidden: false, featured: false, wallOnly: false},
    {id: 'ex1', seq: 3, type: 'video', hidden: false, featured: true, wallOnly: true},
  ];

  let state = initialState();
  // Text notice leaves normalSince and played completely unchanged
  state = completePresentation(state, {id: 'pt1', kind: 'text_notice', text: 'Oi', durationSeconds: 5}, media, 10, {enabled: true, unit: 'media'});
  assert.equal(state.normalSince, 0);
  assert.deepEqual(state.played, []);

  // Image caption for m1 marks m1 in played, sets lastNormalSeq=1, increments normalSince to 1
  state = completePresentation(
    state,
    {id: 'pi1', kind: 'image_caption', text: 'Legenda', durationSeconds: 10, media: media[0]},
    media,
    10,
    {enabled: true, unit: 'media'},
  );
  assert.equal(state.normalSince, 1);
  assert.deepEqual(state.played, ['m1']);
  assert.equal(state.lastNormalSeq, 1);

  // Immediately next normal choice picks m2 (unseen fresh), NOT m1 again!
  const nextNormal = choose(media, state, 10, {enabled: true, unit: 'media'});
  assert.equal(nextNormal.id, 'm2');
});

test('V19 unpaired seen-presentations ledger persists locally and caps size', () => {
  const mem = new Map();
  const storage = {getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v))};
  const l1 = createSeenPresentationsLedger(storage, 'k1', 3);
  l1.mark('p1');
  l1.mark('p2');
  l1.mark('p3');
  l1.mark('p4');
  const l2 = createSeenPresentationsLedger(storage, 'k1', 3);
  assert.equal(l2.has('p1'), false, 'oldest evicted at cap=3');
  assert.equal(l2.has('p2'), true);
  assert.equal(l2.has('p4'), true);
});
