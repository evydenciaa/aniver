// Public projection only. Adapter must never expose originals in src or variants.
export const PAGE_SIZE=24;
export function visibleMedia(items,kind='all'){
 return items.filter(m=>!m.hidden&&(kind==='all'||m.type===kind)).sort((a,b)=>b.seq-a.seq||a.id.localeCompare(b.id));
}
export function feedWindow(items,boundary,limit){
 const settled=[],pending=[];
 for(const m of items)(m.seq>boundary?pending:settled).push(m);
 return {items:settled.slice(0,limit),pending:pending.length,hasMore:settled.length>limit};
}
export function mediaRatio(m){
 const w=Number(m.width),h=Number(m.height);
 // Extreme panoramas/portraits fit inside a stable frame; contain never crops.
 return w>0&&h>0&&Number.isFinite(w/h)?Math.max(.5,Math.min(2.4,w/h)):m.type==='video'?16/9:3/2;
}
export function estimateCard(m,width){return Math.round(Math.max(1,width)/mediaRatio(m))+14;}
export function formatMediaDuration(ms){
 const n=Number(ms);
 if(!Number.isFinite(n)||n<=0)return null;
 const total=Math.max(1,Math.round(n/1000));
 const h=Math.floor(total/3600),m=Math.floor((total%3600)/60),s=total%60;
 const pad=v=>String(v).padStart(2,'0');
 return h>0?`${h}:${pad(m)}:${pad(s)}`:`${m}:${pad(s)}`;
}
export function responsiveMedia(m,{poster=false,grid=false}={}){
 const collection=poster?m.posterVariants:m.variants;
 const candidates=Object.values(collection??{}).filter(v=>typeof v?.src==='string'&&v.src&&!/[\s,]/.test(v.src)&&Number.isSafeInteger(v.width)&&v.width>0&&v.width<=1600);
 const byWidth=new Map();
 for(const v of candidates)if(!byWidth.has(v.width))byWidth.set(v.width,v);
 const sorted=[...byWidth.values()].sort((a,b)=>a.width-b.width);
 const target=grid?320:640;
 const chosen=sorted.find(v=>v.width>=target)??sorted.at(-1);
 return {src:chosen?.src??(poster?m.poster:m.src),srcSet:sorted.length>1?sorted.map(v=>v.src+' '+v.width+'w').join(', '):undefined};
}
