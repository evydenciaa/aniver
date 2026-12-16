// Pure admission hints; server must independently enforce content, quotas and policy.
export const LIMITS = Object.freeze({count:500,image:80*1024**2,video:2*1024**3});
export function classify(file) {
  const ext=String(file.name??'').split('.').pop().toLowerCase();
  const kind=['jpg','jpeg','png','webp'].includes(ext)?'image':['mp4','mov'].includes(ext)?'video':null;
  if(!kind)return {reason:'Formato não suportado'};
  if(!Number.isSafeInteger(file.size)||file.size<=0)return {reason:'Arquivo vazio ou inválido'};
  if(file.size>LIMITS[kind])return {reason:'Arquivo excede o limite'};
  return {kind};
}
export function selectFiles(files,remaining=LIMITS.count){
  const accepted=[],rejected=[];
  for(const file of files){
    const result=classify(file);
    if(result.reason)rejected.push({file,reason:result.reason});
    else if(accepted.length>=remaining)rejected.push({file,reason:'Limite de arquivos do lote'});
    else accepted.push({file,kind:result.kind});
  }
  return {accepted,rejected};
}
export function totals(rows){
  return rows.reduce((a,r)=>({count:a.count+1,bytes:a.bytes+r.file.size}),{count:0,bytes:0});
}
