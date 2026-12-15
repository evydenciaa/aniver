import React,{useEffect,useMemo,useState} from 'react';
import Lightbox from 'yet-another-react-lightbox';
import Zoom from 'yet-another-react-lightbox/plugins/zoom';
import Video from 'yet-another-react-lightbox/plugins/video';
import 'yet-another-react-lightbox/styles.css';
import {Download,Share2} from 'lucide-react';
export default function GalleryViewer({snapshot,items,onClose}){
 const [current,setCurrent]=useState(snapshot.selected);
 const hidden=useMemo(()=>new Set(items.filter(m=>m.hidden).map(m=>m.id)),[items]);
 const media=useMemo(()=>snapshot.items.filter(m=>!hidden.has(m.id)),[snapshot,hidden]);
 // Rebuild only when a snapshot member actually disappears, not when new items arrive.
 const visibleKey=media.map(m=>m.id).join('|');
 const slides=useMemo(()=>media.map(m=>m.type==='video'?{type:'video',width:m.width,height:m.height,sources:[{src:m.src,type:m.mime||'video/mp4'}]}:{src:m.src,alt:m.label,width:m.width,height:m.height}),[visibleKey]);
 const index=media.findIndex(m=>m.id===current);
 useEffect(()=>{if(index<0)onClose();},[index,onClose]);
 if(index<0)return null;
 const selected=media[index];
 function download(){const a=document.createElement('a');a.href=selected.src;a.download=selected.id+(selected.type==='video'?'.'+(selected.mime?.split('/')[1]||'mp4'):selected.id.startsWith('demo-')?'.svg':'.'+(selected.mime?.split('/')[1]||'jpg'));a.click();}
 async function share(){try{const response=await fetch(selected.src);const blob=await response.blob();const file=new File([blob],selected.label.replace(/[^a-zA-Z0-9_-]/g,'_')+(selected.type==='video'?'.mp4':selected.id.startsWith('demo-')?'.svg':'.jpg'),{type:blob.type});if(navigator.canShare?.({files:[file]})&&navigator.share)await navigator.share({files:[file]});else download();}catch(e){if(e?.name!=='AbortError')download();}}
 return <Lightbox open index={index} close={onClose} slides={slides} plugins={[Zoom,Video]} carousel={{finite:true,preload:1,padding:0}} controller={{closeOnPullDown:true,aria:true}} video={{autoPlay:false,controls:true,playsInline:true,preload:'metadata'}} on={{view:({index:i})=>{if(media[i])setCurrent(media[i].id)}}} labels={{Close:'Fechar',Next:'Próxima',Previous:'Anterior',ZoomIn:'Ampliar',ZoomOut:'Reduzir'}} toolbar={{buttons:[<button key="share" className="yarl__button" aria-label="Compartilhar" onClick={share}><Share2/></button>,<button key="download" className="yarl__button" aria-label="Baixar" onClick={download}><Download/></button>,'close']}}/>
}
