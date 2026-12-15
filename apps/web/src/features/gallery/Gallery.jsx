import React,{lazy,Suspense,useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {Images,Film,Radio,Star,ArrowUp,Grid3x3,LayoutGrid,ChevronRight,WifiOff} from 'lucide-react';
import {usePreview} from '../../preview/preview-store.jsx';
import {visible,selectFeatured} from '../../preview/demo-data.js';
import {PartyBrand,Ornaments} from '../../design-system/PartyBrand.jsx';
import {MediaGrid,Tile} from './components/MediaGrid.jsx';
const Viewer=lazy(()=>import('./viewer/GalleryViewer.jsx'));
export default function Gallery(){
 const {items,event}=usePreview(),[tab,setTab]=useState('all'),[columns,setColumns]=useState(3),[snapshot,setSnapshot]=useState(null),[nearTop,setNearTop]=useState(true),[online,setOnline]=useState(navigator.onLine),[allStars,setAllStars]=useState(false);
 const sc=useRef(null),list=useMemo(()=>visible(items,tab),[items,tab]),maxSeq=Math.max(0,...list.map(x=>x.seq)),[boundary,setBoundary]=useState(maxSeq);
 useEffect(()=>{if(nearTop&&!snapshot)setBoundary(maxSeq);},[maxSeq,nearTop,snapshot]);
 useEffect(()=>{const fn=()=>setOnline(navigator.onLine);window.addEventListener('online',fn);window.addEventListener('offline',fn);return()=>{window.removeEventListener('online',fn);window.removeEventListener('offline',fn);}},[]);
 const filtered=useMemo(()=>list.filter(m=>m.seq<=boundary),[list,boundary]),stars=useMemo(()=>selectFeatured(list),[list]),pending=list.filter(m=>m.seq>boundary).length;
 const close=useCallback(()=>setSnapshot(null),[]);
 function open(id){setSnapshot({selected:id,items:list.slice()});}
 function change(t){setTab(t);setAllStars(false);setBoundary(Math.max(0,...items.map(x=>x.seq)));sc.current?.scrollTo(0,0);setNearTop(true);}
 return <main className="phone-app gallery"><div className="demo-ribbon">Prévia local · mídias demonstrativas</div><div className="scroll-body" ref={sc} onScroll={e=>setNearTop(e.currentTarget.scrollTop<90)}>
 <div className="party-hero hero"><Ornaments/><PartyBrand event={event} showDate/></div>
 <div className="gallery-head"><div><h1>Memórias da nossa festa</h1><span className="small muted">{online?<Radio size={13}/>:<WifiOff size={13}/>} {online?'Demonstração interativa':'Sem conexão'}</span></div><span className="count">{list.length}<small> momentos</small></span></div>
 {pending>0&&<button className="new-pill" onClick={()=>{setBoundary(maxSeq);sc.current?.scrollTo({top:0,behavior:'smooth'});}}><ArrowUp size={16}/> {pending} novos momentos</button>}
 {stars.length>0&&<section className="featured-section"><div className="section-head"><h2><Star size={16}/> Momentos especiais</h2><button className="text-button" onClick={()=>setAllStars(x=>!x)}>{allStars?'Recolher':'Ver todos'}<ChevronRight size={15}/></button></div><div className={allStars?'featured-all':'featured-rail'}>{(allStars?stars:stars.slice(0,8)).map(m=><Tile key={m.id} media={m} onOpen={open} featured/>)}</div></section>}
 <section className="recent-section"><div className="section-head"><h2>{tab==='video'?'Vídeos':tab==='image'?'Fotos':'Últimos momentos'}</h2><button className="icon-btn" aria-label={columns===3?'Duas colunas':'Três colunas'} onClick={()=>setColumns(c=>c===3?2:3)}>{columns===3?<LayoutGrid size={20}/>:<Grid3x3 size={20}/>}</button></div>
 {!filtered.length?<div className="empty"><Images size={36}/><h3>Os melhores momentos estão chegando</h3><p>{tab==='video'?'Os vídeos aparecerão aqui.':'As primeiras fotos aparecerão aqui.'}</p></div>:<MediaGrid items={filtered} onOpen={open} columns={columns} scrollRef={sc}/>}</section>
 </div><nav className="bottom-nav" aria-label="Galeria">{[{t:'all',name:'Ao vivo',Icon:Radio},{t:'image',name:'Fotos',Icon:Images},{t:'video',name:'Vídeos',Icon:Film}].map(({t,name,Icon})=><button key={t} aria-current={tab===t?'page':undefined} onClick={()=>change(t)}><Icon size={23}/><span>{name}</span></button>)}</nav>
 {snapshot&&<Suspense fallback={<div className="viewer-loading"><button onClick={close}>Fechar</button><span>Carregando visualizador…</span></div>}><Viewer snapshot={snapshot} items={items} onClose={close}/></Suspense>}</main>
}
