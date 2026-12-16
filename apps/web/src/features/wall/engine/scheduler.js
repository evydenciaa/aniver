// Pure preview engine. Production still requires durable completion receipts and checkpoints.
export const initialState=()=>({current:null,normalSince:0,lastFeatured:null,lastNormalSeq:null,played:[],freshRun:0});
const sorted=(items)=>items.filter(x=>!x.hidden).sort((a,b)=>a.seq-b.seq);
function after(list,key,keyFn){if(!list.length)return null;const next=list.find(x=>keyFn(x)>key);return next??list[0];}
export function choose(items,state,interval=5){
 const all=sorted(items);if(!all.length)return null;
 const alternates=all.length>1?all.filter(x=>x.id!==state.current?.id):all;
 const stars=alternates.filter(x=>x.featured).sort((a,b)=>(a.featureSeq??a.seq)-(b.featureSeq??b.seq)||a.seq-b.seq);
 if(state.normalSince>=interval&&state.current?.kind!=='featured'&&stars.length&&(all.length>1||state.current?.id!==stars[0].id)){
  const key=x=>String(x.featureSeq??x.seq).padStart(20,'0')+':'+x.id;
  const m=after(stars,state.lastFeatured??'',key);return {id:m.id,kind:'featured',key:key(m),seq:m.seq};
 }
 const played=new Set(state.played),fresh=[],replays=[];
 for(const item of alternates)(played.has(item.id)?replays:fresh).push(item);
 const pool=fresh.length&&(state.freshRun<3||!replays.length)?fresh:replays.length?replays:alternates;
 const m=pool===fresh?pool[0]:after(pool,state.lastNormalSeq??-1,x=>x.seq);
 return {id:m.id,kind:'normal',seq:m.seq};
}
export function complete(state,selection,items,interval=5){
 if(!selection)return state;const known=state.played.includes(selection.id),active=items.some(x=>x.featured&&!x.hidden);
 return {...state,current:selection,played:known?state.played:[...state.played,selection.id],normalSince:!active||selection.kind==='featured'?0:Math.min(interval,state.normalSince+1),lastFeatured:selection.kind==='featured'?selection.key:state.lastFeatured,lastNormalSeq:selection.kind==='normal'?selection.seq:state.lastNormalSeq,freshRun:selection.kind==='normal'&&!known?state.freshRun+1:selection.kind==='normal'?0:state.freshRun};
}
export function skip(state,selection){return {...state,current:selection,lastNormalSeq:selection?.kind==='normal'?selection.seq:state.lastNormalSeq};}
