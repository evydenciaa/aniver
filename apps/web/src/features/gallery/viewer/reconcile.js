// Keep the opened order, but never retain deleted/hidden or stale assets.
export function reconcileViewer(snapshot,items){
 const live=new Map(items.filter(m=>!m.hidden).map(m=>[m.id,m]));
 return snapshot.items.flatMap(m=>live.has(m.id)?[live.get(m.id)]:[]);
}
