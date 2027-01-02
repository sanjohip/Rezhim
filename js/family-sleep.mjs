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
// A base from the last verified family revision is a common ancestor, not a
// third competing diary. Keep historical rows unless the precise morning-undo
// transition can be proved; permit a correction of the live timeline.
function liveFromArchive(a){return {events:a.ev,over:a.over,nw:a.nw,qw:a.qw,nl:a.nl}}
function validateTimeline(s,conflict){
 const archive=[...s.AR].sort((a,b)=>a.ev[0]-b.ev[0]);
 for(let i=0;i<archive.length;i++){const a=archive[i],end=a.nightEnd??a.ev.at(-1);for(let j=i+1;j<archive.length&&archive[j].ev[0]<end;j++)conflict('sleep-overlap/'+archive[j].ev[0],a,archive[j],'Архивные дни пересекаются по времени; нужен ручной разбор.');if(s.ST.events.length&&s.ST.events[0]<end&&s.ST.events.at(-1)>=a.ev[0])conflict('sleep-overlap-current/'+a.ev[0],s.ST,a,'Текущий день пересекается с архивным; автоматическая замена запрещена.')}
 return {...s,AR:archive.reverse()};
}
function morningUndo(base,next){const last=[...base.AR].sort((a,b)=>b.ev[0]-a.ev[0])[0];return !!last&&base.ST.events.length===1&&last.nightEnd===base.ST.events[0]&&eq(liveFromArchive(last),next.ST)&&!next.AR.some(x=>x.ev[0]===last.ev[0])?last:null}
function compatibleArchiveEdit(old,next,base,current){
 if(eq(old,next))return true;
 // saveEdit(0) also changes the previous nightEnd atomically.
 if(old.nightEnd===base.ST.events[0]&&next.nightEnd===current.ST.events[0]&&eq({...old,nightEnd:next.nightEnd},next))return true;
 // A lagging peer may have corrected one live mark just before the
 // other peer committed rollover. After that commit the receiver's
 // common base already contains this day in AR. Accept only the
 // immediately preceding, exactly wake-linked archive row with a
 // single non-first mark correction, identical other facts and no
 // changes to the archive identity/boundary. The 3-way pick still
 // rejects different edits to the same row; timeline validation still
 // rejects overlaps.
 const latest=[...base.AR].sort((a,b)=>b.ev[0]-a.ev[0])[0];
 if(latest?.ev[0]===old.ev[0]&&base.ST.events.length&&current.ST.events.length&&old.nightEnd===base.ST.events[0]&&next.nightEnd===current.ST.events[0]&&old.nightEnd===next.nightEnd&&old.ev[0]===next.ev[0]&&old.ev.length===next.ev.length&&old.ev.filter((v,i)=>v!==next.ev[i]).length===1&&eq({...old,ev:next.ev},next))return true;
 const merged=mergeArchive(old,next);return !!merged&&eq(merged,next);
}
function safeTransition(base,next){
 const undone=morningUndo(base,next),nextRows=new Map(next.AR.map(d=>[d.ev[0],d]));
 for(const row of base.AR){if(undone&&row.ev[0]===undone.ev[0])continue;const candidate=nextRows.get(row.ev[0]);if(!candidate||!compatibleArchiveEdit(row,candidate,base,next))return false}
 if(undone)return true;
 const old=base.ST.events,cur=next.ST.events;if(!old.length)return true;
 if(nextRows.has(old[0]))return true; // normal rollover, including an edited active day
 if(!cur.length)return old.length===1&&!base.ST.nw.length&&!base.ST.qw.length;
 // The first wake is editable. When there are several marks, a corrected
 // start still needs another matching mark to prove this is the same day.
 if(cur[0]!==old[0]&&old.length>1&&!old.slice(1).some((n,i)=>cur[i+1]===n))return false;
 return true;
}
function mergeTrusted(l,r,b,choices,conflict,{automatic=false,resolutions=[],settingsPreference='remote'}={}){
 const done=(s)=>validateTimeline(s,conflict);
 if(eq(l,r)||eq(l,b)||eq(r,b)){
  const next=eq(l,b)?r:l;
  if(!safeTransition(b,next)){conflict('sleep-history',b,next,'Исторические записи или текущий день пропали без подтверждённого перехода.');return null}
  return done(next);
 }
 // Genuine concurrent modifications. Validate archive preservation on both
 // branches before looking for independent field changes.
 if(!safeTransition(b,l)||!safeTransition(b,r)){conflict('sleep-history',l,r,'Исторические записи изменены несовместимо.');return null}
 const absent=Symbol('absent'),same=(a,c)=>a===absent||c===absent?a===c:eq(a,c);
 const pick=(path,a,c,old)=>{
  if(same(a,c))return a;if(same(a,old))return c;if(same(c,old))return a;
  conflict(path,a===absent?undefined:a,c===absent?undefined:c,'Одна отметка изменена на двух устройствах. Ни одна запись не удалена.');return a;
 };
 // Keep explicit/manual settings choice unchanged. Automatic family sync
 // can reconcile concurrent preference edits only with an exact common base
 // and identical local/server cardinality. If both phones independently
 // selected the same new shape, old array indices are not comparable: keep
 // equal preferences and prefer the verified server for divergent fields
 // (or a causally later local edit after acknowledgement). Event arrays and
 // archive rows are never resolved this way. Preserve all originals first.
 let S=eq(l.S,r.S)||eq(r.S,b.S)?l.S:eq(l.S,b.S)?r.S:choices['sleep-settings']==='local'?l.S:choices['sleep-settings']==='remote'?r.S:null;
 if(!S&&automatic&&l.S.win.length===r.S.win.length){
  const sameShapeAsBase=l.S.win.length===b.S.win.length,both=[];
  const setting=(a,c,old,path)=>{if(eq(a,c))return a;if(sameShapeAsBase){if(eq(c,old))return a;if(eq(a,old))return c}both.push(path);return settingsPreference==='local'?a:c};
  S={win:l.S.win.map((v,i)=>setting(v,r.S.win[i],b.S.win[i],'win/'+i)),nap:l.S.nap.map((v,i)=>setting(v,r.S.nap[i],b.S.nap[i],'nap/'+i)),custom:setting(l.S.custom,r.S.custom,b.S.custom,'custom')};
  resolutions.push({type:'sleep-settings',preference:settingsPreference,concurrentFields:both,...(!sameShapeAsBase?{baseShapeChanged:true}:{})});
 }
 if(!S){conflict('sleep-settings',l.S,r.S,'Настройки сна изменены на двух устройствах.');S=l.S}
 const lm=new Map(l.AR.map(d=>[d.ev[0],d])),rm=new Map(r.AR.map(d=>[d.ev[0],d])),bm=new Map(b.AR.map(d=>[d.ev[0],d]));const AR=[];
 const key=b.ST.events[0];
 // Narrow proof of a first-wake correction: no other timestamp or day
 // metadata changes on the correcting branch, and the same archived night
 // boundary (if present) is updated with it. An append on the peer then
 // remains aligned to the exact common day's indices.
 const firstCorrection=x=>{
  const e=x.ST.events,o=b.ST.events;
  if(!o.length||e.length<o.length||(e.length-o.length)%2!==0||e[0]===key||!prefix(o.slice(1),e.slice(1))||x.AR.some(row=>row.ev[0]===key))return false;
  const prev=b.AR.find(row=>row.nightEnd===key);
  return prev?x.AR.some(row=>row.ev[0]===prev.ev[0]&&eq(row,{...prev,nightEnd:e[0]})):o.length>=2;
 };
 // An exact completed-day rollover may coexist with a one-mark correction
 // made on the still-active copy. Do not equate different wakes, discard
 // a row, or infer identity from calendar dates alone.
 const rolloverRow=x=>{
  const row=key&&x.AR.find(d=>d.ev[0]===key);
  return row&&b.ST.events.length===2*b.S.win.length&&x.ST.events.length>0&&row.nightEnd===x.ST.events[0]&&row.nightEnd>b.ST.events.at(-1)&&eq(row.win,b.S.win)&&eq(row.nap,b.S.nap)?row:null;
 };
 const liveCorrection=x=>{
  const e=x.events,o=b.ST.events;
  return !!key&&o.length>=2&&e.length===o.length&&e[0]===key&&e.filter((v,i)=>v!==o[i]).length===1&&eq({...x,events:o},b.ST);
 };
 const archCorrection=(row,x)=>row&&x&&x.nightEnd===row.nightEnd&&eq(x.win,row.win)&&eq(x.nap,row.nap)&&liveCorrection(liveFromArchive(x));
 const lrow=rolloverRow(l),rrow=rolloverRow(r),lr=lrow&&eq(liveFromArchive(lrow),b.ST)?lrow:null,rr=rrow&&eq(liveFromArchive(rrow),b.ST)?rrow:null;
 let crossed=null;
 if(lr&&!rm.has(key)&&liveCorrection(r.ST))crossed={row:{...lr,ev:r.ST.events},ST:l.ST};
 else if(rr&&!lm.has(key)&&liveCorrection(l.ST))crossed={row:{...rr,ev:l.ST.events},ST:r.ST};
 else if(lrow&&!rm.has(key)&&liveCorrection(r.ST)&&eq(liveFromArchive(lrow),r.ST))crossed={row:lrow,ST:l.ST};
 else if(rrow&&!lm.has(key)&&liveCorrection(l.ST)&&eq(liveFromArchive(rrow),l.ST))crossed={row:rrow,ST:r.ST};
 for(const id of new Set([...bm.keys(),...lm.keys(),...rm.keys()])){const old=bm.get(id),a=lm.get(id),c=rm.get(id);
  if(id===key&&crossed){AR.push(crossed.row);continue;}
  // Reapplying the merged result to the device which rolled over must
  // prove the same exact correction against the same live common base.
  if(id===key&&!old&&a&&c){
   if(lr&&archCorrection(lr,c)){AR.push(c);continue;}
   if(rr&&archCorrection(rr,a)){AR.push(a);continue;}
  }
  if(old&&(!a||!c)){conflict('sleep-archive/'+id,a,c,'Одновременное изменение архивного дня; ни одна запись не удалена.');continue;}if(!old&&a&&c&&!eq(a,c)){const m=mergeArchive(a,c);if(m){AR.push(m);continue;}}const selected=pick('sleep-archive/'+id,a??absent,c??absent,old??absent);if(selected!==absent)AR.push(selected)}
 let ST;
 if(crossed)ST=crossed.ST;else if(eq(l.ST,r.ST))ST=l.ST;else if(eq(l.ST,b.ST))ST=r.ST;else if(eq(r.ST,b.ST))ST=l.ST;else {
  // Positional edits may merge when the starts match, or when exactly
  // one branch proves the first-wake correction and the other only
  // appends complete sleep/wake pairs to the common day's marks.
  const appended=x=>prefix(b.ST.events,x.ST.events)&&x.ST.events.length>b.ST.events.length&&(x.ST.events.length-b.ST.events.length)%2===0;
  const compatibleCorrection=(a,c)=>firstCorrection(a)&&(c.ST.events[0]===key&&appended(c)||c.ST.events[0]===a.ST.events[0]&&firstCorrection(c))&&(a.ST.events.length===b.ST.events.length||c.ST.events.length===b.ST.events.length||eq(a.ST.events.slice(1),c.ST.events.slice(1)));
  if(!key||!(l.ST.events[0]===key&&r.ST.events[0]===key||compatibleCorrection(l,r)||compatibleCorrection(r,l))){conflict('sleep-current/'+(key||0),l.ST,r.ST,'Два разных текущих дня.');return null}
  const arr=(path,a,c,old)=>{
   if(eq(a,c)||eq(c,old))return a;if(eq(a,old))return c;
   if(prefix(old,a)&&prefix(a,c))return c;if(prefix(old,c)&&prefix(c,a))return a;
   if(a.length>=old.length&&c.length>=old.length&&(a.length===old.length||c.length===old.length||eq(a.slice(old.length),c.slice(old.length)))){const merged=old.map((v,i)=>pick(path+'/'+i,a[i],c[i],v));return [...merged,...(a.length>old.length?a:c).slice(old.length)]}
   return pick(path,a,c,old);
  };
  const over={};for(const k of new Set([...Object.keys(b.ST.over),...Object.keys(l.ST.over),...Object.keys(r.ST.over)])){const v=pick('sleep-over/'+k,l.ST.over[k]??absent,r.ST.over[k]??absent,b.ST.over[k]??absent);if(v!==absent)over[k]=v}
  ST={events:arr('sleep-events/'+key,l.ST.events,r.ST.events,b.ST.events),over,nw:arr('sleep-nw/'+key,l.ST.nw,r.ST.nw,b.ST.nw),qw:arr('sleep-qw/'+key,l.ST.qw,r.ST.qw,b.ST.qw),nl:arr('sleep-nl/'+key,l.ST.nl,r.ST.nl,b.ST.nl)};
 }
 try{return done(validateSharedSleep({S,ST,AR}))}catch{conflict('sleep-history',l,r,'Объединённые отметки не образуют допустимый день.');return null}
}
export function mergeSharedSleep(local,remote,base=null,choices={},options={}){
 const states=[base,local,remote].filter(x=>x!==null).map(validateSharedSleep);if(!states.length)return {sleep:null,conflicts:[]};const l=local&&validateSharedSleep(local),r=remote&&validateSharedSleep(remote),b=base&&validateSharedSleep(base),conflicts=[],archive=new Map();
 function conflict(path,a,c,reason){conflicts.push({path,local:copy(a),remote:copy(c),reason,unresolvedSleep:path!=='sleep-settings'});}
 if(l&&r&&b){const merged=mergeTrusted(l,r,b,choices,conflict,options);return conflicts.length||!merged?{sleep:null,conflicts}:{sleep:validateSharedSleep(merged),conflicts:[]}}
 for(const state of states)for(const d of state.AR){const id=d.ev[0];if(!archive.has(id))archive.set(id,d);else {const prior=archive.get(id),m=mergeArchive(prior,d);if(!m)conflict('sleep-archive/'+id,prior,d,'Один день архива содержит разные факты. Ни одна версия не удалена.');else archive.set(id,m)}}
 let S=l?.S||r?.S||b.S;if(l&&r&&!eq(l.S,r.S)){if(b&&eq(l.S,b.S))S=r.S;else if(b&&eq(r.S,b.S))S=l.S;else if(choices['sleep-settings']==='remote')S=r.S;else if(choices['sleep-settings']==='local')S=l.S;else conflicts.push({path:'sleep-settings',local:l.S,remote:r.S,base:b?.S,reason:'Выберите режим сна. Архивные факты не меняются.'})}
 const currents=states.map(x=>x.ST).filter(x=>x.events.length),ordered=currents.sort((a,b)=>a.events[0]-b.events[0]);let ST={events:[],over:{},nw:[],qw:[],nl:[]};
 for(const day of ordered){const start=day.events[0],arch=archive.get(start);if(arch){if(!factsPrefix(day,arch))conflict('sleep-rollover/'+start,day,arch,'Текущий день и архив отличаются. Нужна проверка.');continue;}if(!ST.events.length){ST=day;continue;}if(ST.events[0]!==start){conflict('sleep-current/'+start,ST,day,'Два разных незавершённых дня. Сначала сверить факты; ни одна версия не удалена.');continue;}if(factsPrefix(ST,day))ST=day;else if(!factsPrefix(day,ST))conflict('sleep-current/'+start,ST,day,'Различаются отметки текущего дня. Перезапись запрещена.');}
 const orderedArchive=[...archive.values()].sort((a,b)=>a.ev[0]-b.ev[0]);for(let i=0;i<orderedArchive.length;i++){const a=orderedArchive[i],end=a.nightEnd??a.ev.at(-1);for(let j=i+1;j<orderedArchive.length&&orderedArchive[j].ev[0]<end;j++)conflict('sleep-overlap/'+orderedArchive[j].ev[0],a,orderedArchive[j],'Архивные дни пересекаются по времени; нужен ручной разбор.');if(ST.events.length&&ST.events[0]<end&&ST.events.at(-1)>=a.ev[0])conflict('sleep-overlap-current/'+a.ev[0],ST,a,'Текущий день пересекается с архивным; автоматическая замена запрещена.')}
 if(conflicts.length)return {sleep:null,conflicts};return {sleep:validateSharedSleep({S,ST,AR:[...archive.values()].sort((a,b)=>b.ev[0]-a.ev[0])}),conflicts:[]};
}
