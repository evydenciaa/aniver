// Deliberately synthetic artwork: no real attendees, remote URLs or production data.
const palettes=[['#152e4b','#af925f'],['#551b26','#e1bd80'],['#313349','#bf9c69'],['#32483f','#e9c3a0'],['#1f3d59','#ae7953'],['#653438','#e6cf99']];
export const defaultEvent={title:'Nossa celebração',honorees:[{name:'Aniversariante A',age:null},{name:'Aniversariante B',age:null}],startsAt:null};
function art(id,portrait=false){
  const [a,b]=palettes[id%palettes.length],w=portrait?540:800,h=portrait?800:540;
  const stars=Array.from({length:17},(_,i)=>'<circle cx="'+((i*113+id*29)%w)+'" cy="'+((i*67+id*31)%h)+'" r="'+(2+i%8)+'" fill="#efd7a3" opacity=".3"/>').join('');
  const s='<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="'+a+'"/><stop offset="1" stop-color="'+b+'"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>'+stars+'<circle cx="'+w*.5+'" cy="'+h*.45+'" r="'+Math.min(w,h)*.24+'" fill="#f2e9da" opacity=".13"/><rect x="24" y="24" width="'+(w-48)+'" height="'+(h-48)+'" rx="24" fill="none" stroke="#e7c68b" stroke-width="2" opacity=".8"/><text x="50%" y="48%" text-anchor="middle" fill="#fff4de" font-family="Georgia" font-size="38">Momento '+id+'</text><text x="50%" y="58%" text-anchor="middle" fill="#fff4de" font-family="sans-serif" font-size="15" letter-spacing="4">AMOSTRA VISUAL</text></svg>';
  return 'data:image/svg+xml,'+encodeURIComponent(s);
}
export function makePhoto(id){return {id:'demo-'+id,seq:id,type:'image',src:art(id,id%3===0),width:id%3===0?540:800,height:id%3===0?800:540,label:'Momento demonstrativo '+id,featured:id===4||id===11,hidden:false};}
export function makeDemo(count=24){return Array.from({length:count},(_,i)=>makePhoto(i+1)).reverse();}
export function visible(items,type='all'){return items.filter(x=>!x.hidden&&(type==='all'||x.type===type)).sort((a,b)=>b.seq-a.seq);}
export function selectFeatured(items){return items.filter(x=>x.featured&&!x.hidden).sort((a,b)=>(b.featureSeq??b.seq)-(a.featureSeq??a.seq));}
