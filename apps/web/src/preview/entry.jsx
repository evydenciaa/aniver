import React,{Suspense,lazy,useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {PreviewProvider,usePreview} from './preview-store.jsx';
import {ROUTES,resolveRoute} from '../shared/routes.js';
import {Images,Monitor,Settings2} from 'lucide-react';
import '../themes/royal-duo/tokens.css';
import '../themes/royal-duo/templates.css';
import '../design-system/app.css';
const Gallery=lazy(()=>import('../features/gallery/Gallery.jsx')),Moderation=lazy(()=>import('../features/admin/moderation/Moderation.jsx')),Wall=lazy(()=>import('../features/wall/Wall.jsx'));
// This is still a local-only demo. The production entry must not import PreviewProvider
// or expose its controls. Backend authorization is required for /admin and all mutations.
function currentRoute(){return resolveRoute(location.pathname,location.hash);}
function App(){
 const [route,setRoute]=useState(()=>currentRoute().route),{notice}=usePreview();
 useEffect(()=>{
  function sync(){const r=currentRoute();if(r.canonical&&(location.pathname!==r.canonical||location.hash.startsWith('#/')))history.replaceState(null,'',r.canonical+location.search);setRoute(r.route);}
  function click(e){if(e.defaultPrevented||e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;const a=e.target.closest?.('a[href]');if(!a||a.target||a.hasAttribute('download'))return;const url=new URL(a.href,location.href);if(url.origin!==location.origin||url.search||url.hash||!Object.values(ROUTES).includes(url.pathname))return;e.preventDefault();history.pushState(null,'',url.pathname);sync();}
  sync();window.addEventListener('popstate',sync);window.addEventListener('hashchange',sync);document.addEventListener('click',click);
  return()=>{window.removeEventListener('popstate',sync);window.removeEventListener('hashchange',sync);document.removeEventListener('click',click);};
 },[]);
 return <><div className="preview-switch" aria-label="Rotas da demonstração local"><a href="/" aria-current={route==='gallery'?'page':undefined}><Images size={14}/> Galeria</a><a href="/admin" aria-current={route==='admin'?'page':undefined}><Settings2 size={14}/> Moderar</a><a href="/tela" aria-current={route==='wall'?'page':undefined}><Monitor size={14}/> Telão</a></div><Suspense fallback={<div className="loading">Carregando…</div>}>{route==='wall'?<Wall/>:route==='admin'?<Moderation/>:route==='gallery'?<Gallery/>:<div className="empty"><h1>Página não encontrada</h1><a href="/">Voltar à galeria</a></div>}</Suspense>{notice&&<div className="toast" role="status">{notice}</div>}</>;
}
createRoot(document.getElementById('root')).render(<PreviewProvider><App/></PreviewProvider>);
