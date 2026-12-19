import test from 'node:test';import assert from 'node:assert/strict';
import {evictionPlan,assetKey,cacheAllowed} from '../src/features/wall/engine/cache-policy.js';
import {computeSlideFit,eligibleItems,tickPhoto,videoStalled} from '../src/features/wall/engine/playback-policy.js';
import {WallAssetCache} from '../src/features/wall/engine/asset-cache.js';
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

test('WallAssetCache never blocks on cold cache miss, warms asynchronously, hits Cache API, and revokes on reconcile', async () => {
 const store = new Map();
 const fakeCache = {
  async keys() { return [...store.keys()].map((url) => ({url})); },
  async match(req) { return store.get(typeof req === 'string' ? req : req.url) ?? null; },
  async put(key, resp) { store.set(key, resp); },
  async delete(req) { store.delete(typeof req === 'string' ? req : req.url); },
 };
 const prevLocation = globalThis.location;
 const prevCaches = globalThis.caches;
 const prevFetch = globalThis.fetch;
 const prevCreateObj = URL.createObjectURL;
 const prevRevokeObj = URL.revokeObjectURL;
 let fetchStarted = 0;
 let releaseSlowFetch;
 const slowPromise = new Promise((r) => { releaseSlowFetch = r; });

 globalThis.location = {origin: 'https://foto.example.invalid'};
 globalThis.caches = {open: async () => fakeCache};
 URL.createObjectURL = () => 'blob:mock-hit';
 URL.revokeObjectURL = () => {};
 globalThis.fetch = async () => {
  fetchStarted++;
  await slowPromise;
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  return new Response(bytes, {status: 200, headers: {'content-type': 'image/jpeg', 'content-length': String(bytes.byteLength)}});
 };

 try {
  const cache = new WallAssetCache({scope: 'aniver-live-v1'});
  const item = {id: 'm-1', seq: 1, assetVersion: 1, type: 'image', src: 'https://foto.example.invalid/media/m-1/wall_1920/1', cacheAuthorized: true};
  await cache.reconcile([item]);

  // Cold miss returns direct immediately even while fetch is still hanging!
  const t0 = Date.now();
  const lease1 = await cache.load(item);
  assert.equal(lease1.source, 'direct');
  assert.equal(lease1.src, item.src);
  assert.ok(Date.now() - t0 < 500, 'cold cache miss must return immediately without blocking on slow fetch');
  assert.equal(cache.has(item), false);

  // Release background warm fetch -> Cache API populated -> next load is instant blob hit!
  releaseSlowFetch();
  await cache.inflight.get(cache.key(item))?.promise;
  assert.equal(fetchStarted, 1);
  assert.equal(cache.has(item), true);

  const lease2 = await cache.load(item);
  assert.equal(lease2.source, 'blob');
  assert.equal(lease2.src, 'blob:mock-hit');
  lease2.release();

  // Revoking item via reconcile clears Cache API & sync has()
  await cache.reconcile([]);
  assert.equal(cache.has(item), false);
  await assert.rejects(() => cache.load(item), /asset_revoked/);
  cache.close();
 } finally {
  globalThis.location = prevLocation;
  globalThis.caches = prevCaches;
  globalThis.fetch = prevFetch;
  URL.createObjectURL = prevCreateObj;
  URL.revokeObjectURL = prevRevokeObj;
 }
});
