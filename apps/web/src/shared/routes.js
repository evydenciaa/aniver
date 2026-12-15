// Canonical public paths; legacy hashes are local-preview migration aliases.
export const ROUTES=Object.freeze({gallery:'/',admin:'/admin',wall:'/tela'});
export function resolveRoute(pathname,hash=''){
 const p=(pathname||'/').replace(/\/+$/,'')||'/';
 if(p==='/'&&hash.startsWith('#/')){
  const legacy=hash.slice(1).replace(/\/+$/,'');
  if(legacy==='/galeria')return {route:'gallery',canonical:'/'};
  if(legacy==='/admin'||legacy==='/admin/moderacao')return {route:'admin',canonical:'/admin'};
  if(legacy==='/telao'||legacy==='/tela')return {route:'wall',canonical:'/tela'};
 }
 if(p==='/'||p==='/galeria')return {route:'gallery',canonical:'/'};
 if(p==='/admin'||p==='/admin/moderacao')return {route:'admin',canonical:'/admin'};
 if(p==='/tela'||p==='/telao')return {route:'wall',canonical:'/tela'};
 return {route:'not-found',canonical:null};
}
