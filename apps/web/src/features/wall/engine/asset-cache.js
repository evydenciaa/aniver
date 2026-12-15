import {LIMITS,assetKey,cacheAllowed,evictionPlan} from './cache-policy.js';
// Dedicated wall cache. Preview persists synthetic art only. Local files already use
// object URLs; a production caller must supply an authorized, revocable event scope.
export class WallAssetCache {
 constructor({scope='demo-v7',limits=LIMITS}={}){
  this.scope=scope;this.limits={...limits};this.name='aniver-wall-v7-'+encodeURIComponent(scope);
  this.inflight=new Map();this.touched=new Map();this.allowed=new Set();this.serial=Promise.resolve();
  this.metrics={hits:0,misses:0,errors:0,evicted:0,bytes:0,entries:0};this.closed=false;this.epoch=0;
  this.cache=Promise.resolve().then(async()=>{
   if(!globalThis.caches)return null;
   try{const estimate=await globalThis.navigator?.storage?.estimate?.();if(Number.isFinite(estimate?.quota)&&Number.isFinite(estimate?.usage))this.limits.bytes=Math.min(this.limits.bytes,Math.max(0,Math.floor((estimate.quota-estimate.usage)*.25)));return await caches.open(this.name);}catch{return null;}
  });
 }
 key(item){return new URL('/__aniver_wall_cache__/'+encodeURIComponent(assetKey(item)),location.origin).href;}
 enqueue(fn){const run=this.serial.then(async()=>{if(globalThis.navigator?.locks)return navigator.locks.request(this.name,fn);return fn();});this.serial=run.catch(()=>{});return run;}
 async rows(c){const rows=[];for(const req of await c.keys()){const r=await c.match(req);if(!r)continue;const bytes=Number(r.headers.get('x-aniver-bytes')),stored=Number(r.headers.get('x-aniver-stored'));if(!Number.isFinite(bytes)||bytes<=0||!Number.isFinite(stored)||Date.now()-stored>24*3600000){await c.delete(req);continue;}rows.push({key:req.url,bytes,touched:this.touched.get(req.url)??stored});}return rows;}
 async refresh(c){const rows=await this.rows(c);this.metrics.entries=rows.length;this.metrics.bytes=rows.reduce((n,x)=>n+x.bytes,0);return rows;}
 reconcile(items){
  const next=new Set(items.filter(x=>cacheAllowed(x,this.scope,location.origin)).map(x=>this.key(x)));this.allowed=next;
  for(const [key,job] of this.inflight)if(!next.has(key))job.abort.abort();
  return this.enqueue(async()=>{const c=await this.cache;if(!c)return;for(const req of await c.keys())if(!this.allowed.has(req.url)){await c.delete(req);this.touched.delete(req.url);}await this.refresh(c);}).catch(()=>{this.metrics.errors++});
 }
 async load(item){
  if(!cacheAllowed(item,this.scope,location.origin))return {src:item.src,release:()=>{},source:'direct'};
  const key=this.key(item);
  if(!this.allowed.has(key)||this.closed)throw new Error('asset_revoked');
  let job=this.inflight.get(key);
  if(!job){const abort=new AbortController();job={abort,promise:this.getBlob(item,key,abort.signal,this.epoch)};this.inflight.set(key,job);job.promise.finally(()=>{if(this.inflight.get(key)===job)this.inflight.delete(key)}).catch(()=>{});}
  let blob;try{blob=await job.promise;}catch(e){if(this.closed||!this.allowed.has(key))throw e;this.metrics.errors++;return {src:item.src,release:()=>{},source:'direct'};}
  if(!this.allowed.has(key)||this.closed)throw new Error('asset_revoked');
  if(!blob)return {src:item.src,release:()=>{},source:'direct'};
  const src=URL.createObjectURL(blob);let released=false;
  return {src,source:'blob',release:()=>{if(!released){released=true;URL.revokeObjectURL(src);}}};
 }
 async getBlob(item,key,signal,epoch){
  const c=await this.cache;if(!c)return null;
  const existing=await c.match(key);
  if(existing&&Number(existing.headers.get('x-aniver-stored'))>Date.now()-24*3600000){const blob=await existing.blob();if(blob.size<=this.limits[item.type]&&blob.size>0){this.metrics.hits++;this.touched.set(key,Date.now());return blob;}}
  this.metrics.misses++;
  const timer=setTimeout(()=>this.inflight.get(key)?.abort.abort(),8000);
  try{
   const response=await fetch(item.src,{signal,cache:'no-store',redirect:'error',credentials:'same-origin'});
   if(response.status!==200||response.type==='opaque')return null;
   const mime=(response.headers.get('content-type')??'').split(';')[0].trim();
   if(!mime.startsWith(item.type+'/')||(!this.scope.startsWith('demo-')&&mime==='image/svg+xml'))return null;
   if(this.scope!=='demo-v7'&&response.headers.get('cache-control')?.includes('no-store'))return null;
   const max=Math.min(this.limits[item.type],this.limits.bytes);
   if(!response.body||Number(response.headers.get('content-length'))>max){await response.body?.cancel();return null;}
   const reader=response.body.getReader(),parts=[];let total=0;
   try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>max){await reader.cancel();return null;}parts.push(value);}}finally{reader.releaseLock();}
   if(!total||signal.aborted||!this.allowed.has(key))return null;
   const blob=new Blob(parts,{type:mime});
   await this.enqueue(async()=>{if(this.closed||epoch!==this.epoch||signal.aborted||!this.allowed.has(key))return;
    const rows=await this.rows(c),plan=evictionPlan(rows,{key,bytes:total,touched:Date.now()},this.limits);
    if(!plan.fits)return;
    for(const k of plan.remove){await c.delete(k);this.touched.delete(k);this.metrics.evicted++;}
    await c.put(key,new Response(blob,{headers:{'content-type':mime,'x-aniver-bytes':String(total),'x-aniver-stored':String(Date.now())}}));
    if(epoch!==this.epoch||!this.allowed.has(key)){await c.delete(key);return;}this.touched.set(key,Date.now());await this.refresh(c);
   }).catch(()=>{this.metrics.errors++});
   return blob;
  }finally{clearTimeout(timer);}
 }
 async clear(){this.epoch++;for(const job of this.inflight.values())job.abort.abort();return this.enqueue(async()=>{const c=await this.cache;if(c)for(const r of await c.keys())await c.delete(r);this.touched.clear();this.metrics.entries=0;this.metrics.bytes=0;}).catch(()=>{this.metrics.errors++});}
 close(){this.closed=true;for(const j of this.inflight.values())j.abort.abort();}
}
