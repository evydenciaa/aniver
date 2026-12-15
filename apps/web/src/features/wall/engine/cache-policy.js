export const LIMITS={bytes:128*1024*1024,entries:64,image:8*1024*1024,video:32*1024*1024};
export function evictionPlan(rows,incoming,limits=LIMITS,protectedKeys=[]){
 const protectedSet=new Set(protectedKeys),remaining=rows.filter(x=>x.key!==incoming.key);
 let bytes=remaining.reduce((n,x)=>n+x.bytes,0)+incoming.bytes,count=remaining.length+1;
 const remove=[];
 for(const r of [...remaining].sort((a,b)=>a.touched-b.touched)){
  if(bytes<=limits.bytes&&count<=limits.entries)break;
  if(protectedSet.has(r.key))continue;
  remove.push(r.key);bytes-=r.bytes;count--;
 }
 return {remove,fits:bytes<=limits.bytes&&count<=limits.entries};
}
export function assetKey(item){return JSON.stringify([item.id,item.assetVersion??item.seq,item.type]);}
export function cacheAllowed(item,scope,origin){
 if(item.hidden||!item.src)return false;
 if(scope==='demo-v7')return item.id.startsWith('demo-')&&item.type==='image'&&item.src.startsWith('data:image/svg+xml,');
 if(!item.cacheAuthorized||!item.assetVersion||!scope||scope==='demo-v7')return false;
 try{const u=new URL(item.src,origin);return u.origin===origin&&u.protocol==='https:'&&!u.username&&!u.password;}catch{return false;}
}
