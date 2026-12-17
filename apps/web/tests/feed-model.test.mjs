import {test} from 'node:test';
import assert from 'node:assert/strict';
import {visibleMedia,feedWindow,mediaRatio,estimateCard,formatMediaDuration,responsiveMedia} from '../src/features/gallery/feed/model.js';
test('feed order newest first, excludes hidden and filters',()=>{
 const a=[{id:'a',seq:2,type:'image'},{id:'b',seq:4,type:'video'},{id:'c',seq:5,hidden:true,type:'image'}];
 assert.deepEqual(visibleMedia(a).map(m=>m.id),['b','a']);assert.deepEqual(visibleMedia(a,'image').map(m=>m.id),['a']);
});
test('3000 media: paging and live boundary preserve current window',()=>{
 const all=Array.from({length:3000},(_,i)=>({id:'m'+i,seq:3000-i,type:'image'}));
 const old=feedWindow(all,3000,24);
 const next=feedWindow([{id:'new',seq:3001},...all],3000,24);
 assert.deepEqual(next.items,old.items);assert.equal(next.pending,1);assert.equal(next.hasMore,true);
 assert.equal(feedWindow(all,3000,48).items.length,48);
 assert.equal(feedWindow(all,3000,3000).hasMore,false);
});
test('portrait/landscape preserve stable ratio, invalid geometry safe, frameless estimate',()=>{
 assert.equal(mediaRatio({width:6000,height:4000}),1.5);assert.equal(mediaRatio({width:4000,height:6000}),2/3);assert.equal(estimateCard({width:6000,height:4000},360),254);assert.equal(mediaRatio({width:0,height:0,type:'video'}),16/9);
});
test('formatMediaDuration formats video durations safely',()=>{
 assert.equal(formatMediaDuration(null),null);
 assert.equal(formatMediaDuration(0),null);
 assert.equal(formatMediaDuration(5400),'0:05');
 assert.equal(formatMediaDuration(11230),'0:11');
 assert.equal(formatMediaDuration(65000),'1:05');
 assert.equal(formatMediaDuration(3665000),'1:01:05');
});
test('responsive sources use actual widths, sort and exclude oversize',()=>{
 const m={src:'/gallery.jpg',variants:{large:{src:'/1600.jpg',width:1600},small:{src:'/640.jpg',width:640},bad:{src:'/original.jpg',width:6000},portrait:{src:'/480.jpg',width:480}}};
 assert.deepEqual(responsiveMedia(m),{src:'/640.jpg',srcSet:'/480.jpg 480w, /640.jpg 640w, /1600.jpg 1600w'});
 assert.equal(responsiveMedia(m,{poster:true}).src,undefined);
 assert.equal(responsiveMedia({src:'data:image/svg+xml,abc'}).srcSet,undefined);
});
