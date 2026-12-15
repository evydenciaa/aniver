import React,{useEffect,useRef,useState} from 'react';
import {Maximize,Pause,Play,SkipForward,Star,Monitor,ImageOff} from 'lucide-react';
import {usePreview} from '../../shared/preview-store.jsx';
import {PartyBrand,Ornaments} from '../../design-system/PartyBrand.jsx';
import {choose,complete,initialState,skip} from './engine/scheduler.js';
export default function Wall(){
 const {items,event,interval}=usePreview(),[selection,setSelection]=useState(null),[paused,setPaused]=useState(false),[mode,setMode]=useState('live'),[serial,setSerial]=useState(0),[ready,setReady]=useState(false),[failed,setFailed]=useState(false);
 const state=useRef(initialState()),latest=useRef({items,interval}),video=useRef(null),stage=useRef(null),lock=useRef(false);
 latest.current={items,interval};
 const media=items.find(x=>x.id===selection?.id&&!x.hidden);
 function advance(ok){if(lock.current)return;lock.current=true;const {items:a,interval:n}=latest.current;state.current=ok?complete(state.current,selection,a,n):skip(state.current,selection);const next=choose(a,state.current,n);setReady(false);setFailed(false);setSelection(next);setSerial(x=>x+1);queueMicrotask(()=>lock.current=false);}
 useEffect(()=>{if(mode==='live'&&(!media||!selection)&&items.some(x=>!x.hidden))advance(false);},[items,media,selection,mode]);
 useEffect(()=>{if(mode!=='live'||paused||!media)return;const isVideo=media.type==='video';if(isVideo&&ready)return;const t=setTimeout(()=>advance(ready&&!failed&&!isVideo),ready?6000:8000);return()=>clearTimeout(t);},[serial,paused,mode,media?.id,ready,failed]);
 useEffect(()=>{if(video.current){if(paused||mode!=='live')video.current.pause();else video.current.play().catch(()=>setFailed(true));}},[paused,mode,serial]);
 useEffect(()=>{if(mode!=='live'||paused||!failed)return;const t=setTimeout(()=>advance(false),800);return()=>clearTimeout(t);},[failed,serial,mode,paused]);
 const fullscreen=()=>{if(document.fullscreenElement)document.exitFullscreen?.().catch(()=>{});else stage.current?.requestFullscreen?.().catch(()=>{});};
 const normal=mode==='live'&&media;
 return <main className="wall-page"><div className="wall-stage" ref={stage}><div className="wall-canvas"><Ornaments/>{normal?<><div className={'wall-media '+(selection.kind==='featured'?'wall-feature':'')} key={serial}>{media.type==='video'?<video ref={video} src={media.src} muted playsInline autoPlay onPlaying={()=>setReady(true)} onEnded={()=>advance(true)} onError={()=>setFailed(true)} onStalled={()=>setFailed(true)}/>:<img src={media.src} alt={media.label} onLoad={()=>setReady(true)} onError={()=>setFailed(true)}/>}</div><div className="wall-footer"><PartyBrand event={event} compact/>{selection.kind==='featured'&&<span className="wall-star"><Star fill="currentColor"/> Momento especial</span>}</div></>:<div className="wall-idle"><PartyBrand event={event}/><h1>{mode==='ended'?'Obrigado por celebrar com a gente!':'Os melhores momentos estão chegando.'}</h1><p>{mode==='ended'?'Memórias para sempre':'Compartilhe os momentos com quem faz parte da festa.'}</p></div>}<span className="wall-demo">PRÉVIA LOCAL</span></div></div><div className="wall-controls"><a href="#/admin"><Monitor size={19}/> Controle</a><button onClick={()=>setMode('waiting')}>Boas-vindas</button><button onClick={()=>{setMode('live');setPaused(false)}}>Reproduzir</button><button onClick={()=>setMode('ended')}>Encerramento</button><button aria-label={paused?'Continuar':'Pausar'} onClick={()=>setPaused(x=>!x)}>{paused?<Play/>:<Pause/>}</button><button aria-label="Avançar" onClick={()=>advance(false)}><SkipForward/></button><button aria-label="Tela cheia" onClick={fullscreen}><Maximize/></button><span className="small muted">Intervalo {interval} · 6s/foto</span></div></main>
}
