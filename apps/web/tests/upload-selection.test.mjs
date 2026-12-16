import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classify,selectFiles,totals,LIMITS} from '../src/features/admin/upload/selection.js';
const file=(name,size=20*1024**2)=>({name,size});
test('accepts camera JPEG and MOV regardless of empty browser mime',()=>{assert.equal(classify(file('IMG_1234.JPG')).kind,'image');assert.equal(classify(file('MVI.MOV',200*1024**2)).kind,'video')});
test('rejects unsupported, empty and oversized',()=>{for(const f of [file('a.CR3'),file('a.svg'),file('a.jpg',0),file('a.jpg',LIMITS.image+1),file('a.mp4',LIMITS.video+1)])assert.ok(classify(f).reason)});
test('500 files accepted, overflow explicitly rejected',()=>{const r=selectFiles(Array.from({length:501},(_,i)=>file(i+'.jpg')));assert.equal(r.accepted.length,500);assert.equal(r.rejected.length,1);assert.equal(totals(r.accepted).bytes,500*20*1024**2)});
test('remaining batch capacity and invalid files reported independently',()=>{const r=selectFiles([file('a.jpg'),file('b.jpg'),file('c.cr3')],1);assert.equal(r.accepted.length,1);assert.equal(r.rejected.length,2)});
