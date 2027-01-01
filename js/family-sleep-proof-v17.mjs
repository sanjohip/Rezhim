// Frozen historical sleep merge; ONLY for immutable old-queue provenance. Never use to write new data.
// V13 shared sleep: strict local/remote validation; no data deletion or winner-takes-all.
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const time=x=>Number.isFinite(x)&&x>0&&x<=8640000000000000;
const times=(a,max)=>Array.isArray(a)&&a.length<=max&&a.every((x,i)=>time(x)&&(!i||x>=a[i-1]));
const config=x=>obj(x)&&Array.isArray(x.win)&&x.win.length>=2&&x.win.length<=5&&Array.isArray(x.nap)&&x.nap.length===x.win.length-1&&[...x.win,...x.nap].every(n=>Number.isFinite(n)&&n>=5&&n<=1440);
const over=x=>x===undefined||obj(x)&&Object.entries(x).every(([k,v])=>/^\d+$/.test(k)&&+k<=9&&Number.isFinite(v)&&Math.abs(v)<=1440);
const marks=x=>(x.nw===undefined||times(x.nw,10000))&&(x.qw===undefined||times(x.qw,10000))&&(x.nl===undefined||Array.isArray(x.nl)&&x.nl.length<=20000&&x.nl.every(n=>n==='q'||n==='w'));
const copy=x=>structuredClone(x);
const only=(x,keys)=>obj(x)&&Object.keys(x).every(k=>keys.includes(k));
const canonical=x=>Array.isArray(x)?'['+x.map(canonical).join(',')+']':obj(x)?'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}':JSON.stringify(x);
const eq=(a,b)=>canonical(a)===canonical(b);
const prefix=(a,b)=>a.length<=b.length&&a.every((x,i)=>x===b[i]);
function fail(){throw Error('Архив сна повреждён или имеет неизвестный формат. Синхронизация остановлена.');}
function day(x,key){if(!obj(x)||!times(x[key],10)||!over(x.over)||!marks(x))fail();return {[key]:copy(x[key]),over:copy(x.over||{}),nw:copy(x.nw||[]),qw:copy(x.qw||[]),nl:copy(x.nl||[])}}
export function validateSharedSleep(o){if(!only(o,['S','ST','AR'])||!only(o.S,['win','nap','custom','remind'])||!only(o.ST,['events','over','nw','qw','nl'])||!config(o.S)||!(o.S.custom===undefined||typeof o.S.custom==='boolean')||!Array.isArray(o.AR))fail();const S={win:copy(o.S.win),nap:copy(o.S.nap),custom:!!o.S.custom},ST=day(o.ST,'events'),seen=new Set();const AR=o.AR.map(a=>{if(!only(a,['ev','win','nap','over','nw','qw','nl','nightEnd'])||!config(a)||!times(a.ev,10)||a.ev.length<2||a.nightEnd!==undefined&&(!time(a.nightEnd)||a.nightEnd<a.ev.at(-1))||seen.has(a.ev[0]))fail();seen.add(a.ev[0]);return {...day(a,'ev'),win:copy(a.win),nap:copy(a.nap),...(a.nightEnd!==undefined?{nightEnd:a.nightEnd}:{})}});if(ST.events.length&&seen.has(ST.events[0]))fail();return {S,ST,AR}}
function factsPrefix(a,b){return prefix(a.events||a.ev,b.events||b.ev)&&prefix(a.nw,b.nw)&&prefix(a.qw,b.qw)&&prefix(a.nl,b.nl)&&eq(a.over,b.over)}
function mergeArchive(a,b){if(eq(a,b))return a;if(!eq(a.win,b.win)||!eq(a.nap,b.nap)||a.nightEnd!==undefined&&b.nightEnd!==undefined&&a.nightEnd!==b.nightEnd)return null;if(factsPrefix(a,b))return {...b,...(a.nightEnd!==undefined?{nightEnd:a.nightEnd}:{})};if(factsPrefix(b,a))return {...a,...(b.nightEnd!==undefined?{nightEnd:b.nightEnd}:{})};return null}
export function mergeSharedSleep(local,remote,base=null,choices={}){
 const states=[base,local,remote].filter(x=>x!==null).map(validateSharedSleep);if(!states.length)return {sleep:null,conflicts:[]};const l=local&&validateSharedSleep(local),r=remote&&validateSharedSleep(remote),b=base&&validateSharedSleep(base),conflicts=[],archive=new Map();
 function conflict(path,a,c,reason){conflicts.push({path,local:copy(a),remote:copy(c),reason,unresolvedSleep:true});}
 for(const state of states)for(const d of state.AR){const id=d.ev[0];if(!archive.has(id))archive.set(id,d);else {const prior=archive.get(id),m=mergeArchive(prior,d);if(!m)conflict('sleep-archive/'+id,prior,d,'Один день архива содержит разные факты. Ни одна версия не удалена.');else archive.set(id,m)}}
 let S=l?.S||r?.S||b.S;if(l&&r&&!eq(l.S,r.S)){if(b&&eq(l.S,b.S))S=r.S;else if(b&&eq(r.S,b.S))S=l.S;else if(choices['sleep-settings']==='remote')S=r.S;else if(choices['sleep-settings']==='local')S=l.S;else conflicts.push({path:'sleep-settings',local:l.S,remote:r.S,base:b?.S,reason:'Выберите режим сна. Архивные факты не меняются.'})}
 const currents=states.map(x=>x.ST).filter(x=>x.events.length),ordered=currents.sort((a,b)=>a.events[0]-b.events[0]);let ST={events:[],over:{},nw:[],qw:[],nl:[]};
 for(const day of ordered){const start=day.events[0],arch=archive.get(start);if(arch){if(!factsPrefix(day,arch))conflict('sleep-rollover/'+start,day,arch,'Текущий день и архив отличаются. Нужна проверка.');continue;}if(!ST.events.length){ST=day;continue;}if(ST.events[0]!==start){conflict('sleep-current/'+start,ST,day,'Два разных незавершённых дня. Сначала сверить факты; ни одна версия не удалена.');continue;}if(factsPrefix(ST,day))ST=day;else if(!factsPrefix(day,ST))conflict('sleep-current/'+start,ST,day,'Различаются отметки текущего дня. Перезапись запрещена.');}
 const orderedArchive=[...archive.values()].sort((a,b)=>a.ev[0]-b.ev[0]);for(let i=0;i<orderedArchive.length;i++){const a=orderedArchive[i],end=a.nightEnd??a.ev.at(-1);for(let j=i+1;j<orderedArchive.length&&orderedArchive[j].ev[0]<end;j++)conflict('sleep-overlap/'+orderedArchive[j].ev[0],a,orderedArchive[j],'Архивные дни пересекаются по времени; нужен ручной разбор.');if(ST.events.length&&ST.events[0]<end&&ST.events.at(-1)>=a.ev[0])conflict('sleep-overlap-current/'+a.ev[0],ST,a,'Текущий день пересекается с архивным; автоматическая замена запрещена.')}
 if(conflicts.length)return {sleep:null,conflicts};return {sleep:validateSharedSleep({S,ST,AR:[...archive.values()].sort((a,b)=>b.ev[0]-a.ev[0])}),conflicts:[]};
}
