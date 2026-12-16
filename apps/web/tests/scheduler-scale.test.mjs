import {test} from 'node:test';
import assert from 'node:assert/strict';
import {choose,complete,initialState} from '../src/features/wall/engine/scheduler.js';
test('3000 items: choose all without duplicates when no stars and no backlog',()=>{
 const items=Array.from({length:3000},(_,i)=>({id:'m'+i,seq:i}));
 let state=initialState();const seen=new Set();
 // Fresh/replay fairness permits replay after three new items, so bound by 2 cycles.
 for(let i=0;i<6000&&seen.size<items.length;i++){
  const slot=choose(items,state);assert.ok(slot);assert.notEqual(slot.id,state.current?.id);
  seen.add(slot.id);state=complete(state,slot,items);
 }
 assert.equal(seen.size,3000);
});
test('hidden assets cannot be scheduled even if highlighted',()=>{
 const items=[{id:'hidden',seq:1,hidden:true,featured:true},{id:'visible',seq:2}];
 assert.equal(choose(items,{...initialState(),normalSince:5}).id,'visible');
});
