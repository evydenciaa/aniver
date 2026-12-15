import test from 'node:test';
import assert from 'node:assert/strict';
import {initialBurst,stepBurst} from '../src/features/admin/moderation/burst-model.js';
test('simulated photo and video progress are independent and bounded',()=>{let s=initialBurst();for(let i=0;i<5;i++)s=stepBurst(s);assert.deepEqual(s,{photosPublished:100,videosCompleted:10});for(let i=0;i<10;i++)s=stepBurst(s);assert.deepEqual(s,{photosPublished:100,videosCompleted:20});});
