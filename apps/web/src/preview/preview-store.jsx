import React,{createContext,useContext,useEffect,useState,useRef} from 'react';
import {defaultEvent,makeDemo,makePhoto} from './demo-data.js';
const Ctx=createContext(null);
const KEY='aniver-preview-v5'; // demo preferences only; never actual event or assets.
function readDemo(){try{const raw=JSON.parse(localStorage.getItem(KEY));if(Array.isArray(raw?.items)&&raw.items.every(x=>typeof x.id==='string'&&x.id.startsWith('demo-')&&Number.isSafeInteger(x.seq))){return {items:raw.items.map(x=>({...makePhoto(x.seq),featured:!!x.featured,hidden:!!x.hidden,featureSeq:Number(x.featureSeq)||0})),interval:Math.max(1,Math.min(30,Number(raw.interval)||5))};}}catch{}return {items:makeDemo(),interval:5};}
export function PreviewProvider({children}){
  const [demo,setDemo]=useState(readDemo),[local,setLocal]=useState([]),[event,setEvent]=useState(defaultEvent),[notice,setNotice]=useState('');
  const urls=useRef([]);
  useEffect(()=>{if(import.meta.env.DEV)fetch('/__local_event',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(x=>{if(x?.honorees?.length)setEvent(x);}).catch(()=>{});return()=>urls.current.forEach(x=>URL.revokeObjectURL(x));},[]);
  useEffect(()=>{const sync=e=>{if(e.key===KEY)setDemo(readDemo());};window.addEventListener('storage',sync);return()=>window.removeEventListener('storage',sync);},[]);
  useEffect(()=>{if(!notice)return;const t=setTimeout(()=>setNotice(''),2500);return()=>clearTimeout(t);},[notice]);
  function update(fn){const next=fn(readDemo());setDemo(next);try{localStorage.setItem(KEY,JSON.stringify({interval:next.interval,items:next.items.map(({id,seq,featured,hidden,featureSeq})=>({id,seq,featured,hidden,featureSeq}))}));}catch{setNotice('Armazenamento local indisponível.');}}
  function add(){update(d=>{const seq=Math.max(0,...d.items.map(x=>x.seq),...local.map(x=>x.seq))+1;return {...d,items:[makePhoto(seq),...d.items]};});setNotice('Amostra adicionada à galeria.');}
  function addBatch(count){const n=Math.max(0,Math.min(100,Math.trunc(Number(count)||0)));if(!n)return;update(d=>{const first=Math.max(0,...d.items.map(x=>x.seq),...local.map(x=>x.seq))+1;return {...d,items:[...Array.from({length:n},(_,i)=>makePhoto(first+i)).reverse(),...d.items]};});setNotice(n+' fotos sintéticas adicionadas.');}
  function edit(id,patch){if(id.startsWith('demo-'))update(d=>({...d,items:d.items.map(x=>x.id===id?{...x,...patch,...(patch.featured===true?{featureSeq:Date.now()}:null)}:x)}));else setLocal(a=>a.map(x=>x.id===id?{...x,...patch,...(patch.featured===true?{featureSeq:Date.now()}:null)}:x));setNotice(patch.hidden===true?'Ocultada na prévia.':patch.hidden===false?'Restaurada na prévia.':patch.featured?'Destaque ativado.':'Destaque retirado.');}
  function importFiles(list){const files=Array.from(list??[]).filter(x=>x.type.startsWith('image/')||x.type.startsWith('video/')).slice(0,50);const imported=files.map((file,i)=>{const src=URL.createObjectURL(file);urls.current.push(src);return {id:'local-'+crypto.randomUUID(),seq:Math.max(Date.now(),...demo.items.map(x=>x.seq+1),...local.map(x=>x.seq+1))+i,type:file.type.startsWith('video/')?'video':'image',src,mime:file.type,label:file.name,hidden:false,featured:false,width:1280,height:960};});setLocal(a=>[...imported,...a]);if(files.length)setNotice(files.length+' mídia(s) local(is) carregada(s).');}
  return <Ctx.Provider value={{items:[...local,...demo.items],event,interval:demo.interval,add,addBatch,edit,importFiles,notice,setNotice,setInterval:n=>update(d=>({...d,interval:Math.max(1,Math.min(30,Number(n)||5))})),reset:()=>update(()=>({items:makeDemo(),interval:5}))}}>{children}</Ctx.Provider>
}
export const usePreview=()=>useContext(Ctx);
