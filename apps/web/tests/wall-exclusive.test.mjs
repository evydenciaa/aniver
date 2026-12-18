import test from 'node:test';
import assert from 'node:assert/strict';
import {choose,complete,initialState,skip} from '../src/features/wall/engine/scheduler.js';
import {applyDelta,applySnapshot,createStoreState,galleryDelta} from '../src/app/store/media-store.js';
import {applyEditorialReceipt} from '../src/app/admin/admin-media-store.js';
const normal=Array.from({length:12},(_,i)=>({id:'n'+i,seq:i+1,type:'image'}));
const inserts=Array.from({length:3},(_,i)=>({id:'s'+i,seq:20+i,featured:true,wallOnly:true,type:'video'}));
const all=[...normal,...inserts];

test('V18: exactly 10 regular completions, then one exclusive, rotating indefinitely without repeats per cycle',()=>{
 let s={...initialState(),specialSeed:123},slots=[],norms=0;
 for(let i=0;i<132;i++){
  const sel=choose(all,s,10); assert.ok(sel);
  assert.deepEqual(choose(all,s,10),sel,'preload prediction must be stable');
  if(sel.kind==='normal'){assert.ok(normal.some(m=>m.id===sel.id));norms++;}
  else {assert.equal(norms,10);norms=0;slots.push(sel.id);}
  s=complete(s,sel,all,10);
 }
 assert.equal(slots.length,12);
 for(let i=0;i<slots.length;i+=3)assert.equal(new Set(slots.slice(i,i+3)).size,3);
 for(let i=1;i<slots.length;i++)assert.notEqual(slots[i],slots[i-1]);
});
test('V18: only exclusives have continuous fallback, disabled slots return no selection',()=>{
 let s=initialState();
 for(let i=0;i<9;i++){const sel=choose(inserts,s,10);assert.equal(sel.kind,'featured');s=complete(s,sel,inserts,10);}
 assert.equal(choose(inserts,s,10,{enabled:false}),null);
 assert.equal(choose(all,{...s,normalSince:10},10,{enabled:false}).kind,'normal');
});
test('V18: skip, hide, single normal and photo-only credit',()=>{
 const items=[normal[0],{...inserts[0],hidden:true},inserts[1]];
 let s=initialState();
 for(let i=0;i<10;i++){const slot=choose(items,s,10);assert.equal(slot.id,normal[0].id);s=complete(s,slot,items,10);}
 const sel=choose(items,s,10);assert.equal(sel.id,inserts[1].id);
 assert.equal(skip(s,sel).normalSince,10);
 const vid={...normal[0],type:'video'};
 const x=complete(initialState(),{id:vid.id,kind:'normal',seq:1},[vid,inserts[0]],10,{unit:'photo'});
 assert.equal(x.normalSince,0);
});
test('V18: gallery change turns exclusive into a tombstone even over a gap, stale snapshots cannot resurrect it',()=>{
 const m={id:'m',seq:1,version:1};
 let s=applySnapshot(createStoreState(),[m],1,{replace:true});
 const delta={public_id:'m',public_version:2,change_sequence:3,operation:'upsert',media:{...m,version:2,featured:true}};
 s=applyDelta(s,galleryDelta(delta),{fromRealtime:true});
 assert.equal(s.byId.has('m'),false);assert.equal(s.needsGapSync,true);
 s=applySnapshot(s,[m],1,{replace:true});assert.equal(s.byId.has('m'),false);
 s=applyDelta(s,galleryDelta({...delta,public_version:3,change_sequence:4,media:{...m,version:3,featured:false}}));
 assert.equal(s.byId.has('m'),true);
});
test('V18: confirmed permanent delete removes the admin card in every tab',()=>{
 const item={id:'m',editorialRevision:2};
 for(const tab of ['all','published','hidden','featured'])assert.deepEqual(applyEditorialReceipt([item],{media_id:'m',action:'delete',deleted:true},tab),[]);
});

test('V18: show_now (forced: true) preserves normalSince, specialSeen, and specialRound without breaking 10-normal cadence',()=>{
 let s={...initialState(),specialSeed:42,normalSince:7,specialSeen:['s0'],specialRound:1};
 const forcedNormal={id:'n3',kind:'normal',seq:4,forced:true};
 const afterForcedNormal=complete(s,forcedNormal,all,10);
 assert.equal(afterForcedNormal.normalSince,7);
 assert.deepEqual(afterForcedNormal.specialSeen,['s0']);
 assert.equal(afterForcedNormal.specialRound,1);

 const forcedExcl={id:'s1',kind:'featured',seq:21,forced:true};
 const afterForcedExcl=complete(s,forcedExcl,all,10);
 assert.equal(afterForcedExcl.normalSince,7);
 assert.deepEqual(afterForcedExcl.specialSeen,['s0']);
 assert.equal(afterForcedExcl.specialRound,1);
});

test('V18: 2-video exclusive set rotates fairly without back-to-back repeats across 4 full rounds (all seeds)',()=>{
 const twoVideos=[
  {id:'vid1',seq:100,featured:true,wallOnly:true,type:'video',durationMs:18000},
  {id:'vid2',seq:101,featured:true,wallOnly:true,type:'video',durationMs:24000},
 ];
 const pool=[...normal,...twoVideos];
 for(let seed=0;seed<20;seed++){
  let s={...initialState(),specialSeed:seed};
  const playedExcl=[];
  for(let i=0;i<88;i++){
   const sel=choose(pool,s,10);
   assert.ok(sel);
   if(sel.kind==='featured')playedExcl.push(sel.id);
   s=complete(s,sel,pool,10);
  }
  assert.equal(playedExcl.length,8);
  for(let i=0;i<playedExcl.length;i+=2)assert.equal(new Set(playedExcl.slice(i,i+2)).size,2);
  for(let i=1;i<playedExcl.length;i++)assert.notEqual(playedExcl[i],playedExcl[i-1]);
 }
});
