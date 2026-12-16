import React,{useRef,useState} from 'react';
import {Upload,X} from 'lucide-react';
import {LIMITS,selectFiles,totals} from './selection.js';
import './upload.css';
const size=n=>n>=1024**3?(n/1024**3).toFixed(2)+' GiB':(n/1024**2).toFixed(1)+' MiB';
// Selection only. The caller supplies an actual adapter; local preview never claims transfer.
export default function BulkUpload({onImport,preview=true}){
 const input=useRef(null),[rows,setRows]=useState([]),[errors,setErrors]=useState([]),[drag,setDrag]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const total=totals(rows);
 function add(files){
   if(busy)return;
   const {accepted,rejected}=selectFiles(files,LIMITS.count-rows.length);
   setRows(old=>[...old,...accepted.map(r=>({...r,id:crypto.randomUUID()}))]);
   setErrors(rejected.map(r=>r.file.name+': '+r.reason));setNotice('');
 }
 async function submit(){
   if(busy||!rows.length)return;
   setBusy(true);setNotice('');
   try{
     // Adapter returns a receipt, never infer publication from transfer completion.
     const receipt=await onImport(rows.map(r=>r.file));
     if(!receipt||receipt.accepted!==rows.length)throw new Error('Importação não confirmou todos os arquivos; confira o acervo antes de repetir.');
     setRows([]);setNotice(preview?'Importação local concluída. Nada foi enviado ao servidor.':'Arquivos recebidos; acompanhe o processamento no painel.');
   }catch(e){setNotice(e instanceof Error?e.message:'Falha na importação.');}
   finally{setBusy(false);}
 }
 return <section className="bulk-upload" aria-label="Upload em lote">
  <h2>Enviar fotos e vídeos</h2>
  <p>{preview?'Prévia local — não realiza upload nem processamento.':'Selecione mídias para a fila de processamento.'}</p>
  <button type="button" className={'bulk-drop '+(drag?'is-dragging':'')} disabled={busy} onClick={()=>input.current?.click()} onDragOver={e=>{e.preventDefault();if(!busy)setDrag(true)}} onDragLeave={()=>setDrag(false)} onDrop={e=>{e.preventDefault();setDrag(false);add(e.dataTransfer.files)}}><Upload size={24}/><strong>Arraste fotos e vídeos aqui</strong><span>ou clique para selecionar vários arquivos</span><small>JPG, PNG, WebP, MP4, MOV · até 500 por seleção acumulada</small></button>
  <input ref={input} type="file" hidden multiple accept=".jpg,.jpeg,.png,.webp,.mp4,.mov" disabled={busy} onChange={e=>{add(e.target.files);e.target.value=''}}/>
  {rows.length>0&&<><div className="bulk-summary"><strong>{total.count} arquivos · {size(total.bytes)}</strong><button type="button" disabled={busy} onClick={()=>{setRows([]);setErrors([])}}>Limpar</button></div><ul className="bulk-files">{rows.map(r=><li key={r.id}><span>{r.file.name}<small>{size(r.file.size)}</small></span><button type="button" disabled={busy} aria-label={'Remover '+r.file.name} onClick={()=>setRows(old=>old.filter(x=>x.id!==r.id))}><X size={16}/></button></li>)}</ul><button type="button" className="action gold" disabled={busy} onClick={submit}>{busy?'Importando…':preview?'Importar na prévia':'Iniciar envio'}</button></>}
  {errors.length>0&&<details open className="bulk-errors"><summary>{errors.length} arquivo(s) recusado(s)</summary><ul>{errors.map((e,i)=><li key={i}>{e}</li>)}</ul></details>}
  {notice&&<p role="status">{notice}</p>}
 </section>;
}
