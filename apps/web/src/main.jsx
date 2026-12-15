import React,{Suspense,lazy,useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {PreviewProvider,usePreview} from './shared/preview-store.jsx';
import {Images,Monitor,Settings2} from 'lucide-react';
import './themes/royal-duo/tokens.css';
import './themes/royal-duo/templates.css';
import './design-system/app.css';
const Gallery=lazy(()=>import('./features/gallery/Gallery.jsx')),Moderation=lazy(()=>import('./features/admin/moderation/Moderation.jsx')),Wall=lazy(()=>import('./features/wall/Wall.jsx'));
function App(){const [route,setRoute]=useState(location.hash||'#/galeria'),{notice}=usePreview();useEffect(()=>{const fn=()=>setRoute(location.hash||'#/galeria');window.addEventListener('hashchange',fn);return()=>window.removeEventListener('hashchange',fn)},[]);
 return <><div className="preview-switch" aria-label="Rotas da demonstração"><a href="#/galeria" aria-current={route==='#/galeria'?'page':undefined}><Images size={14}/> Galeria</a><a href="#/admin" aria-current={route==='#/admin'?'page':undefined}><Settings2 size={14}/> Moderar</a><a href="#/telao" aria-current={route==='#/telao'?'page':undefined}><Monitor size={14}/> Telão</a></div><Suspense fallback={<div className="loading">Carregando…</div>}>{route==='#/telao'?<Wall/>:route.startsWith('#/admin')?<Moderation/>:<Gallery/>}</Suspense>{notice&&<div className="toast" role="status">{notice}</div>}</>
}
createRoot(document.getElementById('root')).render(<PreviewProvider><App/></PreviewProvider>);
