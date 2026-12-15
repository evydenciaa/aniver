import React,{useEffect,useRef,useState} from 'react';
import {Maximize,Pause,Play,SkipForward,Star,Monitor,HardDrive} from 'lucide-react';
import {usePreview} from '../../preview/preview-store.jsx';
import {PartyBrand,Ornaments} from '../../design-system/PartyBrand.jsx';
import {Slideshow} from './engine/slideshow.js';
export default function Wall(){
 const {items,event,interval}=usePreview(),[paused,setPaused]=useState(false),[mode,setMode]=useState('live'),[status,setStatus]=useState({cache:{},current:null}),[online,setOnline]=useState(navigator.onLine);
 const stage=useRef(null),host=useRef(null),player=useRef(null),latest=useRef({items,interval});latest.current={items,interval};
 useEffect(()=>{const p=new Slideshow(host.current,setStatus);player.current=p;p.update(latest.current.items,latest.current.interval);p.setMode('live');return()=>{p.destroy();player.current=null;};},[]);
 useEffect(()=>{player.current?.update(items,interval);},[items,interval]);
 useEffect(()=>{player.current?.setMode(mode);},[mode]);
 useEffect(()=>{player.current?.setPaused(paused);},[paused]);
 useEffect(()=>{const fn=()=>setOnline(navigator.onLine);window.addEventListener('online',fn);window.addEventListener('offline',fn);return()=>{window.removeEventListener('online',fn);window.removeEventListener('offline',fn);};},[]);
 const fullscreen=()=>{if(document.fullscreenElement)document.exitFullscreen?.().catch(()=>{});else stage.current?.requestFullscreen?.().catch(()=>{});};
 const showMedia=mode==='live'&&status.current&&items.some(x=>x.id===status.current&&!x.hidden);
 return <main className="wall-page"><div className="wall-stage" ref={stage}><div className="wall-canvas"><Ornaments/>
 <div ref={host} className={'wall-buffer '+(mode==='live'?'':'wall-buffer-off')} aria-label="Reprodução de mídias"/>
 {!showMedia&&<div className="wall-idle wall-idle-overlay"><PartyBrand event={event}/><h1>{mode==='ended'?'Obrigado por celebrar com a gente!':'Os melhores momentos estão chegando.'}</h1><p>{mode==='ended'?'Memórias para sempre':'Compartilhe os momentos com quem faz parte da festa.'}</p></div>}
 {showMedia&&<div className="wall-footer wall-footer-absolute"><PartyBrand event={event} compact/>{status.featured&&<span className="wall-star"><Star fill="currentColor"/> Momento especial</span>}</div>}
 <span className="wall-demo">PRÉVIA LOCAL{!online?' · OFFLINE':''}</span></div></div>
 <div className="wall-controls"><a href="/admin"><Monitor size={19}/> Controle</a><button onClick={()=>setMode('waiting')}>Boas-vindas</button><button onClick={()=>{setMode('live');setPaused(false)}}>Reproduzir</button><button onClick={()=>setMode('ended')}>Encerramento</button><button aria-label={paused?'Continuar':'Pausar'} onClick={()=>setPaused(x=>!x)}>{paused?<Play/>:<Pause/>}</button><button aria-label="Avançar" onClick={()=>player.current?.skipNow()}><SkipForward/></button><button aria-label="Tela cheia" onClick={fullscreen}><Maximize/></button><button onClick={()=>{if(confirm('Limpar o cache demonstrativo do telão?'))void player.current?.cache.clear();}}><HardDrive size={16}/> Limpar cache</button></div>
 <div className="wall-diagnostics" aria-label="Diagnóstico local do telão"><span>Próxima: {status.next?(status.ready?'pré-carregada':'carregando'):'—'}</span><span>Cache: {status.cache.entries??0} itens · {((status.cache.bytes??0)/1048576).toFixed(1)} MiB</span><span>Hits: {status.cache.hits??0} / falhas: {status.cache.errors??0}</span><span>Saltos por erro: {status.skips??0}</span><span>Intervalo {interval} · 6s/foto</span></div></main>
}
