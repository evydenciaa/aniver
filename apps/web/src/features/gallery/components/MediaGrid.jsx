import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {useVirtualizer} from '@tanstack/react-virtual';
import {Star,EyeOff,Play,Film} from 'lucide-react';
import {responsiveMedia} from '../feed/model.js';
export function Tile({media,onOpen,featured=false}){const video=media.type==='video',asset=responsiveMedia(media,{poster:video,grid:true});return <button type="button" className={'media-tile '+(featured?'featured-tile ':'')+(media.hidden?'hidden-tile':'')} onClick={()=>onOpen(media.id)} aria-label={media.label+(media.hidden?', ocultada':'')+(media.featured?', destaque':'')}>
  {asset.src?<img src={asset.src} srcSet={asset.srcSet} sizes={asset.srcSet?(featured?'136px':'(max-width: 620px) 33vw, 400px'):undefined} alt="" loading="lazy" decoding="async"/>:video?<div className="video-poster"><Film size={32}/><span>Vídeo</span></div>:<div className="video-poster">Imagem indisponível</div>}
  {media.featured&&!media.hidden&&<span className="tile-badge star"><Star size={12} fill="currentColor"/></span>}{media.hidden&&<span className="tile-badge hidden"><EyeOff size={13}/></span>}{media.type==='video'&&<span className="tile-badge play"><Play size={13} fill="currentColor"/></span>}
</button>}
export function MediaGrid({items,onOpen,columns=3,scrollRef}){
 const ref=useRef(null),[width,setWidth]=useState(320),[margin,setMargin]=useState(0);
 useEffect(()=>{if(!ref.current||!scrollRef.current)return;const measure=()=>{const el=ref.current,sc=scrollRef.current;if(!el||!sc)return;setWidth(el.clientWidth);setMargin(el.getBoundingClientRect().top-sc.getBoundingClientRect().top+sc.scrollTop);};measure();const ro=new ResizeObserver(measure);ro.observe(ref.current);ro.observe(scrollRef.current);if(ref.current.parentElement)ro.observe(ref.current.parentElement);return()=>ro.disconnect();},[scrollRef,columns,items.length]);
 const rows=useMemo(()=>Array.from({length:Math.ceil(items.length/columns)},(_,i)=>items.slice(i*columns,i*columns+columns)),[items,columns]);
 const getKey=useCallback(i=>rows[i]?.[0]?.id??i,[rows]),rowSize=Math.max(1,(width-3*(columns-1))/columns+3);
 const v=useVirtualizer({count:rows.length,getScrollElement:()=>scrollRef.current,estimateSize:()=>rowSize,getItemKey:getKey,scrollMargin:margin,overscan:3});
 useEffect(()=>{v.measure();},[rowSize,margin,v]);
 return <div ref={ref} className="virtual-grid" style={{height:v.getTotalSize(),position:'relative'}}>{v.getVirtualItems().map(r=><div key={r.key} className="virtual-row" style={{gridTemplateColumns:'repeat('+columns+', minmax(0,1fr))',height:rowSize-3,transform:'translateY('+(r.start-margin)+'px)'}}>{rows[r.index]?.map(m=><Tile key={m.id} media={m} onOpen={onOpen}/>)}</div>)}</div>
}
