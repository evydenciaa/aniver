export const TIMING={photoMs:6000,startupMs:10000,stallMs:10000,cooldownMs:30000,fadeMs:400};
export function eligibleItems(items,failures,now){return items.filter(m=>!m.hidden&&(failures.get(m.id)??0)<=now);}
export function tickPhoto(remaining,delta,running){return Math.max(0,remaining-(running?Math.max(0,delta):0));}
export function videoStalled(lastProgress,now,running,budget=TIMING.stallMs){return running&&now-lastProgress>=budget;}
export function computeSlideFit(mediaWidth,mediaHeight,hostWidth,hostHeight){
 const mw=Number(mediaWidth),mh=Number(mediaHeight),hw=Number(hostWidth),hh=Number(hostHeight);
 if(!(mw>0&&mh>0&&hw>0&&hh>0))return 'tall';
 return (mw/mh)>=(hw/hh)?'wide':'tall';
}
