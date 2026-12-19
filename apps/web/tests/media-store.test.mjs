import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDelta,
  applySnapshot,
  createCommandLedger,
  createHeartbeatTracker,
  createStoreState,
  shouldAcceptWallCommand,
  toVisibleList,
} from '../src/app/store/media-store.js';

const media = (id, seq, version = 1, extra = {}) => ({
  id, seq, version, type: 'image', src: `/media/${id}/gallery_1600/1`, hidden: false, featured: false, ...extra,
});

test('handles out-of-order realtime 5, 3, 4, 5 without advancing over gap', () => {
  let s = createStoreState();
  s = applySnapshot(s, [media('m1', 1, 1), media('m2', 2, 1)], 2);
  assert.equal(s.watermark, 2);

  // Realtime event 5 arrives before 3 and 4 -> flags gap sync, watermark stays 2
  s = applyDelta(s, {change_sequence: 5, operation: 'upsert', public_id: 'm5', public_version: 1, media: media('m5', 5, 1)}, {fromRealtime: true});
  assert.equal(s.watermark, 2);
  assert.equal(s.needsGapSync, true);

  // Contiguous HTTP catchup 3, 4, 5
  s = applyDelta(s, {change_sequence: 3, operation: 'upsert', public_id: 'm3', public_version: 1, media: media('m3', 3, 1)});
  s = applyDelta(s, {change_sequence: 4, operation: 'upsert', public_id: 'm4', public_version: 1, media: media('m4', 4, 1)});
  s = applyDelta(s, {change_sequence: 5, operation: 'upsert', public_id: 'm5', public_version: 1, media: media('m5', 5, 1)});
  // Duplicate 5 ignored
  s = applyDelta(s, {change_sequence: 5, operation: 'upsert', public_id: 'm5', public_version: 1, media: media('m5', 5, 1)});
  assert.equal(s.watermark, 5);
  assert.deepEqual(toVisibleList(s).map((x) => x.id), ['m5', 'm4', 'm3', 'm2', 'm1']);
});

test('tombstone prevents stale history page from resurrecting hidden media, restore with higher version succeeds', () => {
  let s = createStoreState();
  s = applySnapshot(s, [media('m1', 1, 1), media('m2', 2, 1)], 2);

  // Hide m2 at version 2
  s = applyDelta(s, {change_sequence: 3, operation: 'remove', public_id: 'm2', public_version: 2});
  assert.deepEqual(toVisibleList(s).map((x) => x.id), ['m1']);

  // Delayed paginated response still containing m2 v1 MUST NOT resurrect it
  s = applySnapshot(s, [media('m2', 2, 1)], 2);
  assert.deepEqual(toVisibleList(s).map((x) => x.id), ['m1']);

  // Restore m2 at version 3 succeeds
  s = applyDelta(s, {change_sequence: 4, operation: 'upsert', public_id: 'm2', public_version: 3, media: media('m2', 2, 3)});
  assert.deepEqual(toVisibleList(s).map((x) => x.id), ['m2', 'm1']);
});

test('Phase 1.5: loadMore (replace=false) NEVER advances watermark and never skips unseen hides; replace=true adopts exact watermark', () => {
  let s = createStoreState();
  s = applySnapshot(s, [media('m20', 20, 1), media('m19', 19, 1)], 10, {replace: true});
  assert.equal(s.watermark, 10);

  // While user scrolls to page 2, server advances to wm=13 (seq 11 hides m20, seq 12 adds m21).
  // loadMore fetches older page [m18] whose response carries watermark=13.
  s = applySnapshot(s, [media('m18', 18, 1)], 13, {replace: false});
  assert.equal(s.watermark, 10, 'loadMore MUST keep watermark at 10 so changes 11..13 are not skipped');
  assert.deepEqual(toVisibleList(s).map((x) => x.id), ['m20', 'm19', 'm18']);

  // Now catchup from watermark=10 receives seq 11 (hide m20) and seq 12 (m21)
  s = applyDelta(s, {change_sequence: 11, operation: 'remove', public_id: 'm20', public_version: 2});
  s = applyDelta(s, {change_sequence: 12, operation: 'upsert', public_id: 'm21', public_version: 1, media: media('m21', 21, 1)});
  assert.equal(s.watermark, 12);
  assert.deepEqual(toVisibleList(s).map((x) => x.id), ['m21', 'm19', 'm18']);

  // Switching filter with replace=true that reads an older cached snapshot (wm=11) sets watermark=11 (NOT 12)
  s = applySnapshot(s, [media('m19', 19, 1)], 11, {replace: true});
  assert.equal(s.watermark, 11, 'replace=true must adopt exact snapshot watermark');
  // Hidden item m20 still protected by tombstone even if stale snapshot tries to include it
  s = applySnapshot(s, [media('m20', 20, 1), media('m19', 19, 1)], 11, {replace: true});
  assert.deepEqual(toVisibleList(s).map((x) => x.id), ['m19']);
});

test('Phase 1.6: realtime remove arriving across a sequence gap hides media immediately without advancing watermark', () => {
  let s = createStoreState();
  s = applySnapshot(s, [media('m1', 1, 1), media('m2', 2, 1)], 2, {replace: true});

  // Realtime hide at seq=5 (gap over 3,4) MUST remove m2 immediately AND flag needsGapSync
  s = applyDelta(s, {change_sequence: 5, operation: 'remove', public_id: 'm2', public_version: 2}, {fromRealtime: true});
  assert.equal(s.watermark, 2, 'watermark stays frozen until gap sync fills 3,4');
  assert.equal(s.needsGapSync, true);
  assert.deepEqual(toVisibleList(s).map((x) => x.id), ['m1']);
});

test('Phase 1.7: heartbeat tracker persists across reload and fast-forwards on 409 stale_seq', () => {
  const mem = new Map();
  const fakeStorage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };

  const t1 = createHeartbeatTracker(fakeStorage);
  assert.equal(t1.next(42), 1);
  assert.equal(t1.next(42), 2);

  // Simulated browser reload (new tracker instance reading same localStorage)
  const t2 = createHeartbeatTracker(fakeStorage);
  assert.equal(t2.next(42), 3, 'survives reload monotonically');

  // If server is ahead (e.g. storage cleared, server says current_heartbeat_seq=240), fast-forward recovers immediately
  t2.fastForward(42, 240);
  assert.equal(t2.next(42), 241);

  // Re-pairing with new session_id resets cleanly to 1
  assert.equal(t2.next(43), 1);
});

test('Phase 1.7: wall command ledger executes each command_id at most once across WS + heartbeat + reload', () => {
  const mem = new Map();
  const fakeSession = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, String(v)),
  };

  const ledger1 = createCommandLedger(fakeSession);
  // First delivery via WebSocket -> execute
  assert.equal(ledger1.begin('cmd-skip-1'), 'execute');
  // Concurrent delivery via heartbeat while in-flight -> skip!
  assert.equal(ledger1.begin('cmd-skip-1'), 'skip');
  // Side effect finished, ack failed transiently
  ledger1.finish('cmd-skip-1', true, false);
  // Redelivery via next heartbeat -> ack_only (MUST NOT re-execute skipNow!)
  assert.equal(ledger1.begin('cmd-skip-1'), 'ack_only');
  ledger1.markAcked('cmd-skip-1');
  // Subsequent redelivery -> skip completely
  assert.equal(ledger1.begin('cmd-skip-1'), 'skip');

  // Reloading tab preserves executed command_id from sessionStorage
  const ledger2 = createCommandLedger(fakeSession);
  assert.equal(ledger2.begin('cmd-skip-1'), 'skip');
});

test('shouldAcceptWallCommand allows global playback commands on unpaired /tela while keeping targeted & clear_cache scoped', () => {
  const globalShow = {command_id: 'c1', player_id: 'tv-main', expected_session_id: null, action: 'show_now', payload: {media_id: 'm1'}};
  const globalSkip = {command_id: 'c2', player_id: 'tv-main', expected_session_id: null, action: 'skip'};
  const clearCache = {command_id: 'c3', player_id: 'tv-main', expected_session_id: null, action: 'clear_cache'};
  const targeted7 = {command_id: 'c4', player_id: 'tv-main', expected_session_id: 7, action: 'show_now', payload: {media_id: 'm1'}};
  const otherPlayer = {command_id: 'c5', player_id: 'tv-side', expected_session_id: null, action: 'show_now', payload: {media_id: 'm1'}};

  // Unpaired /tela screen: accepts global playback commands, rejects clear_cache and targeted session commands
  assert.equal(shouldAcceptWallCommand(globalShow, null), true);
  assert.equal(shouldAcceptWallCommand(globalSkip, null), true);
  assert.equal(shouldAcceptWallCommand({command_id: 'c6', action: 'pause'}, null), true);
  assert.equal(shouldAcceptWallCommand({command_id: 'c7', action: 'resume'}, null), true);
  assert.equal(shouldAcceptWallCommand({command_id: 'c8', action: 'mode', payload: {mode: 'live'}}, null), true);
  assert.equal(shouldAcceptWallCommand(clearCache, null), false);
  assert.equal(shouldAcceptWallCommand(targeted7, null), false);
  assert.equal(shouldAcceptWallCommand(null, null), false);

  // Paired tv-main session 7: accepts global tv-main, clear_cache, and matching expected_session_id=7; rejects other sessions/players
  const paired7 = {player_id: 'tv-main', session_id: 7, session_token: 'tok'};
  assert.equal(shouldAcceptWallCommand(globalShow, paired7), true);
  assert.equal(shouldAcceptWallCommand(clearCache, paired7), true);
  assert.equal(shouldAcceptWallCommand(targeted7, paired7), true);
  assert.equal(shouldAcceptWallCommand({...targeted7, expected_session_id: 8}, paired7), false);
  assert.equal(shouldAcceptWallCommand(otherPlayer, paired7), false);
});
