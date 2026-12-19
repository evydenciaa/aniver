// Pure wall scheduler engine: regular rotation, V18 exclusive slots, and V19 interactive presentations.
export const MAX_CONSECUTIVE_PRESENTATIONS = 3;
export const initialState=()=>({current:null,normalSince:0,lastFeatured:null,lastNormalSeq:null,played:[],freshRun:0,specialSeen:[],specialRound:0,specialSeed:Math.floor(Math.random()*0xffffffff),presentationsSinceMedia:0});
const sorted=(items)=>items.filter(x=>!x.hidden).sort((a,b)=>a.seq-b.seq);
function after(list,key,keyFn){if(!list.length)return null;const next=list.find(x=>keyFn(x)>key);return next??list[0];}
// Stable pseudo-random order per completed cycle; pure even during repeated preload predictions.
function rank(id,seed,round){
 let h=(seed^Math.imul(round+1,0x9e3779b1))>>>0;
 for(const ch of id)h=Math.imul(h^ch.charCodeAt(0),16777619)>>>0;
 h^=h>>>16;h=Math.imul(h,0x85ebca6b);h^=h>>>13;
 return h>>>0;
}
function chooseExclusive(all,state,interval,enabled){
 const normal=all.filter(m=>!m.wallOnly), special=enabled?all.filter(m=>m.wallOnly):[];
 if(special.length && (!normal.length || state.normalSince>=interval)){
  const seen=new Set(state.specialSeen??[]);
  let pool=special.filter(m=>!seen.has(m.id));
  const round=(state.specialRound??0)+(pool.length?0:1);
  if(!pool.length)pool=special;
  const avoidId=state.lastFeatured??state.current?.id;
  if(pool.length>1&&avoidId)pool=pool.filter(m=>m.id!==avoidId);
  pool.sort((a,b)=>rank(a.id,state.specialSeed??1,round)-rank(b.id,state.specialSeed??1,round)||a.id.localeCompare(b.id));
  const m=pool[0];
  return {id:m.id,kind:'featured',key:m.id,seq:m.seq,exclusive:true,round};
 }
 if(!normal.length)return null;
 // Keep the existing fresh/replay fairness for normal items; no exclusive item enters this pool.
 return choose(normal.map(m=>({...m,featured:false})),state,interval);
}
export function choose(items,state,interval=5,options={}){
 const exclusive=items.some(m=>m.wallOnly);
 if(exclusive)return chooseExclusive(sorted(items),state,interval,options.enabled!==false);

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
export function complete(state,selection,items,interval=5,options={}){
 if(!selection)return state;
 if(selection.forced){
  // Operator show_now override preserves accumulated normal credits and exclusive cycle fairness.
  return {...state,current:selection};
 }
 if(selection.exclusive){
  const round=selection.round??state.specialRound??0;
  const seen=round===(state.specialRound??0)?(state.specialSeen??[]):[];
  return {...state,current:selection,normalSince:0,lastFeatured:selection.key,
   specialRound:round,specialSeen:[...new Set([...seen,selection.id])],presentationsSinceMedia:0};
 }
 if(items.some(m=>m.wallOnly)){
  if(selection.kind==='featured')return {...state,current:selection,normalSince:0,presentationsSinceMedia:0};
  const base=complete(state,selection,items.filter(m=>!m.wallOnly),interval);
  const active=options.enabled!==false&&items.some(m=>m.wallOnly&&!m.hidden);
  const item=items.find(m=>m.id===selection.id);
  const qualifies=!item?.wallOnly&&(options.unit!=='photo'||item?.type==='image');
  return {...base,normalSince:active?Math.min(interval,state.normalSince+(qualifies?1:0)):0,presentationsSinceMedia:0};
 }

 if(!selection)return state;const known=state.played.includes(selection.id),active=items.some(x=>x.featured&&!x.hidden);
 return {...state,current:selection,played:known?state.played:[...state.played,selection.id],normalSince:!active||selection.kind==='featured'?0:Math.min(interval,state.normalSince+1),lastFeatured:selection.kind==='featured'?selection.key:state.lastFeatured,lastNormalSeq:selection.kind==='normal'?selection.seq:state.lastNormalSeq,freshRun:selection.kind==='normal'&&!known?state.freshRun+1:selection.kind==='normal'?0:state.freshRun,presentationsSinceMedia:0};
}
export function skip(state,selection){return {...state,current:selection,lastNormalSeq:selection?.kind==='normal'?selection.seq:state.lastNormalSeq};}

/**
 * Select the next eligible interactive presentation according to strict V19 priorities:
 * 1. Explicit immediate override (displayMode === 'show_now' or priority >= 10)
 * 2. Queued presentation at the next safe transition, subject to anti-starvation cap when media exists
 *
 * Returns null if no presentation should run now (allowing exclusive or normal media to play).
 */
export function chooseNextPresentation(
 presentations,
 state,
 eligibleMediaCount = 0,
 seenIds = null,
 maxConsecutive = MAX_CONSECUTIVE_PRESENTATIONS,
){
 const list = (presentations ?? []).filter((p) => {
  if (!p || typeof p.id !== 'string' || !p.id) return false;
  if (p.state !== 'queued' && p.state !== 'displaying') return false;
  if (seenIds && seenIds.has(p.id)) return false;
  if (p.kind === 'image_caption' && (!p.media || p.media.hidden)) return false;
  return true;
 });
 if (!list.length) return null;

 // Priority 1: explicit show_now always interrupts/leads immediately (ignores anti-starvation cap)
 const immediate = list.find((p) => p.displayMode === 'show_now' || Number(p.priority || 0) >= 10);
 if (immediate) {
  return {id: immediate.id, kind: 'presentation', presentation: immediate, forced: true};
 }

 // Anti-starvation: after maxConsecutive presentations, interleave 1 regular/exclusive media when available
 const consecutive = Number(state?.presentationsSinceMedia ?? 0);
 if (eligibleMediaCount > 0 && consecutive >= maxConsecutive) {
  return null;
 }

 const next = list[0];
 return {id: next.id, kind: 'presentation', presentation: next, forced: false};
}

/**
 * Update wall scheduler state when an interactive presentation finishes cleanly:
 * - text_notice: does NOT increment normalSince or alter media played/cycle history.
 * - image_caption: records the photo in played + lastNormalSeq (preventing immediate repeat as unseen fresh)
 *   and counts as 1 normal media completion when applicable (!wallOnly).
 */
export function completePresentation(state, presentation, mediaItems = [], interval = 10, options = {}) {
 const nextConsecutive = Number(state?.presentationsSinceMedia ?? 0) + 1;
 if (!presentation || presentation.kind !== 'image_caption' || !presentation.media?.id) {
  return {...state, presentationsSinceMedia: nextConsecutive};
 }

 const media = presentation.media;
 const known = (state.played ?? []).includes(media.id);
 const nextPlayed = known ? state.played : [...(state.played ?? []), media.id];
 const isWallOnly = Boolean(media.wallOnly || media.featured);
 const hasActiveExclusive = options.enabled !== false && mediaItems.some((m) => m.wallOnly && !m.hidden);
 const qualifiesNormal = !isWallOnly && (options.unit !== 'photo' || (media.type ?? 'image') === 'image');
 const nextNormalSince = hasActiveExclusive
  ? Math.min(interval, Number(state.normalSince ?? 0) + (qualifiesNormal ? 1 : 0))
  : Number(state.normalSince ?? 0);

 return {
  ...state,
  current: {id: media.id, kind: isWallOnly ? 'featured' : 'normal', seq: Number(media.seq ?? 0)},
  played: nextPlayed,
  lastNormalSeq: !isWallOnly && Number.isFinite(Number(media.seq)) ? Number(media.seq) : state.lastNormalSeq,
  normalSince: nextNormalSince,
  freshRun: !isWallOnly && !known ? Number(state.freshRun ?? 0) + 1 : state.freshRun,
  presentationsSinceMedia: nextConsecutive,
 };
}

