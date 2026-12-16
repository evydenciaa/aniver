import React,{memo,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {Film,Maximize2,Play,Star,ImageOff} from 'lucide-react';
import {mediaRatio,responsiveMedia} from './model.js';
const sizes='(max-width: 640px) calc(100vw - 20px), 600px';
function Photo({media,priority,poster=false}){
 const asset=responsiveMedia(media,{poster}),[failed,setFailed]=useState(false),ref=useRef(null);
 useLayoutEffect(()=>{if(ref.current?.complete&&ref.current.naturalWidth>0)ref.current.classList.add('is-loaded');},[asset.src,asset.srcSet]);
 useEffect(()=>setFailed(false),[asset.src,asset.srcSet]);
 if(!asset.src||failed)return <span className="feed-placeholder">{poster?<Film size={36}/>:<ImageOff size={32}/>}<span>{poster?'Vídeo':'Imagem indisponível'}</span></span>;
 return <img ref={ref} src={asset.src} srcSet={asset.srcSet} sizes={asset.srcSet?sizes:undefined} alt="" loading={priority?'eager':'lazy'} fetchpriority={priority?'high':'auto'} decoding="async" onLoad={e=>e.currentTarget.classList.add('is-loaded')} onError={()=>setFailed(true)}/>;
}
function InlineVideo({media,onStop,scrollRef}){
 const ref=useRef(null);
 useEffect(()=>{
  const node=ref.current;if(!node)return;
  const observer=new IntersectionObserver(entries=>{if(entries.some(e=>!e.isIntersecting||e.intersectionRatio<.15))onStop(media.id)},{root:scrollRef.current,threshold:[0,.15]});
  if(node.getAttribute('src')!==media.src)node.setAttribute('src',media.src);
  observer.observe(node);
  return()=>{observer.disconnect();node.pause();node.removeAttribute('src');node.load();};
 },[media.id,media.src,onStop,scrollRef]);
 return <video ref={ref} src={media.src} poster={responsiveMedia(media,{poster:true}).src} controls playsInline autoPlay preload="metadata" onEnded={()=>onStop(media.id)} aria-label="Vídeo do evento"/>;
}
export const FeedCard=memo(function FeedCard({media,priority=false,onOpen,onPlay,onStop,playing,scrollRef}){
 const video=media.type==='video';
 return <article className="feed-card" data-testid="gallery-media" data-media-id={media.id}>
  <div className="feed-frame" style={{aspectRatio:mediaRatio(media)}}>
   {video&&playing?<InlineVideo media={media} onStop={onStop} scrollRef={scrollRef}/>:<button className="feed-media-button" type="button" aria-label={video?'Reproduzir vídeo':'Abrir fotografia'} onClick={()=>video?onPlay(media.id):onOpen(media.id)}>
    <Photo key={media.id+':'+(media.version??'preview')} media={media} priority={priority} poster={video}/>
    {video&&<span className="feed-play"><Play size={28} fill="currentColor"/></span>}
   </button>}
   {media.featured&&<span className="feed-star"><Star size={12} fill="currentColor"/> Especial</span>}
  </div>
  <footer className="feed-card-footer"><span>{video?<Film size={17}/>:<span className="feed-dot"/>}{video?'Vídeo da festa':'Momento da festa'}</span><button type="button" className="feed-expand" aria-label="Abrir em tela cheia" onClick={()=>onOpen(media.id)}><Maximize2 size={20}/></button></footer>
 </article>;
});
