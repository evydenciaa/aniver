import React,{useState} from 'react';
import {MessageCircle,Image,Film,Check,Heart,AlertCircle,Layers,ChevronDown} from 'lucide-react';
import {usePreview} from '../../../preview/preview-store.jsx';
import {initialBurst,stepBurst} from './burst-model.js';

export default function WhatsAppPreview(){
 const [open,setOpen]=useState(false),[run,setRun]=useState(null);
 const {addBatch}=usePreview();
 function start(){setRun(initialBurst());}
 function step(){if(!run)return;const next=stepBurst(run);if(next.photosPublished>run.photosPublished)addBatch(next.photosPublished-run.photosPublished);setRun(next);}
 return <section className="wa-preview" aria-label="Simulação WhatsApp">
  <button className="wa-heading" onClick={()=>setOpen(x=>!x)} aria-expanded={open}><MessageCircle size={22}/><span><strong>Recebimento WhatsApp</strong><small>Simulação local · desconectado</small></span><ChevronDown size={19}/></button>
  {open&&<div className="wa-content"><p className="small muted">Teste visual de rajada: 100 fotos, 20 vídeos e 120 entregas duplicadas. Nenhum webhook ou envio real.</p>
   {!run?<button className="action gold" onClick={start}><Layers size={18}/> Preparar rajada</button>:<>
   <div className="wa-stats"><div><span>Únicas</span><strong>120</strong></div><div><span>Duplicadas</span><strong>120</strong></div><div><span>Fotos na grade</span><strong>{run.photosPublished}</strong></div></div>
   <div className="wa-line"><Image size={18}/><span>Fila de fotos</span><b>{100-run.photosPublished}</b></div><progress max="100" value={run.photosPublished} aria-label="Fotos processadas na simulação"/>
   <div className="wa-line"><Film size={18}/><span>Fila de vídeos (simulada)</span><b>{20-run.videosCompleted}</b></div><progress max="20" value={run.videosCompleted} aria-label="Vídeos processados na simulação"/>
   <div className="wa-line"><Heart size={18}/><span>Confirmações previstas</span><b>{run.photosPublished+run.videosCompleted}</b></div>
   <p className="small muted">Fotos sintéticas entram na grade em lotes; os vídeos têm apenas contagem demonstrativa, não são arquivos reproduzíveis. Nenhuma reação enviada.</p>
   <button className="action gold" disabled={run.photosPublished===100&&run.videosCompleted===20} onClick={step}>{run.photosPublished===100&&run.videosCompleted===20?<><Check size={18}/> Simulação concluída</>:<>Avançar processamento simulado</>}</button><button className="action secondary" onClick={()=>setRun(null)}>Encerrar simulação</button></>}
   <div className="wa-note"><AlertCircle size={16}/> Métricas reais e conexões dependem da API, filas e homologação.</div>
  </div>}
 </section>
}

export function ReplyPreview({media}){
 const [open,setOpen]=useState(false),[text,setText]=useState(''),[kind,setKind]=useState('text'),[file,setFile]=useState(null),[saved,setSaved]=useState(false);
 return <div className="wa-reply"><button className="action secondary" disabled={media.hidden} onClick={()=>{setOpen(x=>!x);setSaved(false)}}><MessageCircle size={18}/> Simular resposta citada</button>
 {open&&<div className="wa-content"><p className="small muted">Resposta à mídia selecionada · apenas prévia. Não conectada a uma mensagem real.</p><div className="chips"><button aria-pressed={kind==='text'} onClick={()=>{setKind('text');setSaved(false)}}>Texto</button><button aria-pressed={kind==='image'} onClick={()=>{setKind('image');setSaved(false)}}>Imagem</button></div>
 {kind==='image'&&<label className="small">Imagem local (não enviada)<input type="file" accept="image/*" onChange={e=>{setFile(e.target.files?.[0]??null);setSaved(false)}}/></label>}
 <textarea maxLength={500} value={text} placeholder={kind==='text'?'Digite a resposta…':'Legenda opcional…'} onChange={e=>{setText(e.target.value);setSaved(false)}} aria-label="Texto da resposta"/>
 <button className="action gold" disabled={media.hidden||(kind==='text'?!text.trim():!file)} onClick={()=>setSaved(true)}>Pré-visualizar resposta</button>{saved&&<p role="status" className="wa-note"><Check size={16}/> Rascunho simulado. Nada foi enviado.</p>}</div>}</div>
}
