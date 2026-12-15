import test from 'node:test';
import assert from 'node:assert/strict';
import {choose,complete,initialState,skip} from '../src/features/wall/engine/scheduler.js';
import {makeDemo,visible,selectFeatured} from '../src/preview/demo-data.js';
test('5 normal completions before featured insertion',()=>{let s=initialState();const a=makeDemo();for(let i=0;i<5;i++){const x=choose(a,s,5);assert.equal(x.kind,'normal');s=complete(s,x,a,5)}const x=choose(a,s,5);assert.equal(x.kind,'featured');s=complete(s,x,a,5);assert.equal(s.normalSince,0);assert.equal(choose(a,s,5).kind,'normal')});
test('hidden excluded from all outputs',()=>{const a=makeDemo().map(x=>({...x,hidden:true}));assert.equal(choose(a,initialState(),5),null);assert.equal(visible(a).length,0);assert.equal(selectFeatured(a).length,0)});
test('skip does not add credit',()=>{const a=makeDemo(),s=initialState();assert.equal(skip(s,choose(a,s,5)).normalSince,0)});
test('single media keeps running and never loops featured slots',()=>{const a=[{id:'a',seq:1,featured:true}],s=complete(initialState(),{id:'a',seq:1,kind:'normal'},a,1);assert.equal(choose(a,s,1).kind,'normal')});
test('round robin among three active stars',()=>{const a=Array.from({length:10},(_,i)=>({id:'m'+i,seq:i+1,featured:i<3}));let s=initialState(),stars=[];for(let i=0;i<30;i++){const x=choose(a,s,2);if(x.kind==='featured')stars.push(x.id);s=complete(s,x,a,2)}assert.equal(new Set(stars.slice(0,3)).size,3)});
