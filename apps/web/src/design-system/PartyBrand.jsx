import React from 'react';
import {Sparkles} from 'lucide-react';
export function PartyBrand({event,compact=false,showDate=false}){
 const date=event.startsAt?new Date(event.startsAt):null;
 const day=date&&!Number.isNaN(date.getTime())?new Intl.DateTimeFormat('pt-BR',{dateStyle:'long',timeZone:'America/Sao_Paulo'}).format(date):null;
 return <div className={'party-brand '+(compact?'compact':'')}><div className="brand-kicker"><Sparkles size={13} aria-hidden/> Dois aniversários, uma celebração</div><div className="brand-names">{event.honorees.map((h,i)=><div key={i} className={'honoree honoree-'+i}><strong>{h.name}</strong>{h.age!==null&&<span>{h.age} anos</span>}</div>)}</div><div className="gold-rule" aria-hidden/>{!compact&&(showDate&&day?<p className="brand-date">{day}</p>:<p>Memórias da nossa festa</p>)}</div>
}
export function Ornaments(){return <div className="ornaments" aria-hidden>{['left','right'].map(side=><div className={'balloon-stack '+side} key={side}>{Array.from({length:7},(_,i)=><i key={i} style={{'--i':i}}/>)}</div>)}</div>}
