import React,{useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {useVirtualizer} from '@tanstack/react-virtual';
import {estimateCard} from './model.js';
import {FeedCard} from './FeedCard.jsx';
export function MediaFeed({items,scrollRef,onOpen,onPlay,onStop,playing}){
 const ref=useRef(null),[layout,setLayout]=useState({width:350,margin:0});
 useLayoutEffect(()=>{
  const el=ref.current,sc=scrollRef.current;if(!el||!sc)return;
  const measure=()=>{const width=Math.round(el.clientWidth),margin=Math.round(el.getBoundingClientRect().top-sc.getBoundingClientRect().top+sc.scrollTop);setLayout(old=>old.width===width&&old.margin===margin?old:{width,margin});};
  measure();const ro=new ResizeObserver(measure);ro.observe(el);ro.observe(sc);if(el.parentElement)ro.observe(el.parentElement);
  window.addEventListener('resize',measure);return()=>{ro.disconnect();window.removeEventListener('resize',measure);};
 },[scrollRef,items.length]);
 const key=useCallback(i=>items[i]?.id??i,[items]);
 const estimate=useCallback(i=>estimateCard(items[i]??{},layout.width),[items,layout.width]);
 const v=useVirtualizer({count:items.length,getScrollElement:()=>scrollRef.current,getItemKey:key,estimateSize:estimate,scrollMargin:layout.margin,overscan:2});
 useLayoutEffect(()=>{v.measure();},[layout.width,v]);
 const rows=v.getVirtualItems();
 useEffect(()=>{if(playing&&!rows.some(row=>items[row.index]?.id===playing))onStop(playing);},[playing,rows,items,onStop]);
 return <div ref={ref} className="vertical-feed" data-testid="vertical-feed" style={{height:v.getTotalSize()}}>
  {rows.map(row=><div key={row.key} data-index={row.index} ref={v.measureElement} className="feed-row" style={{transform:'translateY('+(row.start-layout.margin)+'px)'}}><FeedCard media={items[row.index]} priority={row.index===0} onOpen={onOpen} onPlay={onPlay} onStop={onStop} playing={playing===items[row.index].id} scrollRef={scrollRef}/></div>)}
 </div>;
}
