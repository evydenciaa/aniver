import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reconcileViewer} from '../src/features/gallery/viewer/reconcile.js';
const a={id:'a',src:'/v1',version:1},b={id:'b',src:'/b'};
test('new arrivals do not change snapshot order; URLs and versions refresh',()=>{
 const updated={...a,src:'/v2',version:2};
 assert.deepEqual(reconcileViewer({items:[a,b]},[{id:'new'},b,updated]),[updated,b]);
});
test('hidden and removed assets never survive snapshot',()=>{
 assert.deepEqual(reconcileViewer({items:[a,b]},[{...a,hidden:true}]),[]);
});
