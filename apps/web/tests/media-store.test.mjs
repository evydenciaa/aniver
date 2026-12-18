import test from 'node:test';
import assert from 'node:assert/strict';
import {applyDelta, applySnapshot, createStoreState, toVisibleList} from '../src/app/store/media-store.js';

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
