import test from 'node:test';import assert from 'node:assert/strict';
import {evictionPlan,assetKey,cacheAllowed} from '../src/features/wall/engine/cache-policy.js';
import {computeSlideFit,eligibleItems,tickPhoto,videoStalled} from '../src/features/wall/engine/playback-policy.js';
test('evict least recently used and honor limits',()=>{const r=[{key:'a',bytes:4,touched:1},{key:'b',bytes:4,touched:2}];assert.deepEqual(evictionPlan(r,{key:'c',bytes:5},{bytes:10,entries:3}),{remove:['a'],fits:true});assert.equal(evictionPlan(r,{key:'c',bytes:9},{bytes:10,entries:3},['a','b']).fits,false)});
test('version changes cache key and hidden not authorized',()=>{const m={id:'demo-1',seq:1,type:'image',src:'data:image/svg+xml,x'};assert.notEqual(assetKey(m),assetKey({...m,assetVersion:2}));assert.equal(cacheAllowed(m,'demo-v7','https://example.invalid'),true);assert.equal(cacheAllowed({...m,hidden:true},'demo-v7','https://example.invalid'),false);assert.equal(cacheAllowed({...m,id:'local-1'},'demo-v7','https://example.invalid'),false)});
test('remote caching requires explicit scope, version, same origin and authorization',()=>{const m={id:'1',assetVersion:2,type:'video',src:'https://example.invalid/asset',cacheAuthorized:true};assert.equal(cacheAllowed(m,'authorized-event','https://example.invalid'),true);assert.equal(cacheAllowed({...m,src:'https://other.invalid/asset'},'authorized-event','https://example.invalid'),false);assert.equal(cacheAllowed({...m,cacheAuthorized:false},'authorized-event','https://example.invalid'),false)});
test('pause preserves remaining photo duration',()=>{assert.equal(tickPhoto(6000,2000,true),4000);assert.equal(tickPhoto(4000,5000,false),4000)});
test('stall budget not immediate, cooldown excludes failed media',()=>{assert.equal(videoStalled(0,9999,true),false);assert.equal(videoStalled(0,10000,true),true);assert.equal(videoStalled(0,20000,false),false);assert.deepEqual(eligibleItems([{id:'a'},{id:'b'},{id:'c',hidden:true}],new Map([['a',30000]]),100).map(x=>x.id),['b'])});
test('computeSlideFit chooses exact axis for portrait, landscape, ultrawide and invalid dims',()=>{
 assert.equal(computeSlideFit(900,1600,1744,892),'tall');
 assert.equal(computeSlideFit(6000,4000,1744,892),'tall');
 assert.equal(computeSlideFit(1920,1080,1744,892),'tall');
 assert.equal(computeSlideFit(2400,900,1744,892),'wide');
 assert.equal(computeSlideFit(6000,4000,1024,900),'wide');
 assert.equal(computeSlideFit(0,0,1744,892),'tall');
});
