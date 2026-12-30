// Independent local meal schedule. No sleep state mutations or network I/O.
// "status" on instance denotes its timing basis, not whether meal has been eaten.
const MEALS={breakfast:'Завтрак',lunch:'Обед',snack:'Перекус',dinner:'Ужин'};
const safe=(v,n=60)=>typeof v==='string'&&v.length>0&&v.length<=n&&/^[A-Za-z0-9_-]+$/.test(v);
const timeOK=v=>typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const validTs=v=>Number.isFinite(v)&&Math.abs(v)<=8.64e15;
export function localDate(ts=new Date()){const d=new Date(ts);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')}
export function wallTime(date,clock){if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!timeOK(clock))return null;
 const [y,m,d]=date.split('-').map(Number),[h,i]=clock.split(':').map(Number);
 const t=new Date(0);t.setFullYear(y,m-1,d);t.setHours(h,i,0,0);
 return localDate(t)===date?t.getTime():null}
const dateOK=d=>wallTime(d,'12:00')!==null;
export function instanceId(templateId,date){if(!safe(templateId)||!dateOK(date))throw new Error('Некорректный шаблон или дата');return 'meal-'+date+'-'+templateId}
export function emptySchedule(){return {version:1,templates:[],instances:[]}}
export function validateTemplate(t){if(!t||!safe(t.id)||!Object.hasOwn(MEALS,t.meal)||typeof t.label!=='string'||!t.label.trim()||t.label.length>100||typeof t.enabled!=='boolean'||!['morningWake','napWake','fixed'].includes(t.anchor))throw new Error('Некорректная настройка кормления');
 if(t.anchor==='fixed'){if(!timeOK(t.clock))throw new Error('Некорректное время кормления')}else if(!Number.isInteger(t.offsetMinutes)||t.offsetMinutes<0||t.offsetMinutes>1440||t.anchor==='napWake'&&(!Number.isInteger(t.napIndex)||t.napIndex<1||t.napIndex>4))throw new Error('Некорректный интервал кормления');
 return {id:t.id,meal:t.meal,label:t.label.trim(),enabled:t.enabled,anchor:t.anchor,...(t.anchor==='fixed'?{clock:t.clock}:{offsetMinutes:t.offsetMinutes,...(t.anchor==='napWake'?{napIndex:t.napIndex}:{})})}}
export function validateSchedule(s){if(!s||s.version!==1||!Array.isArray(s.templates)||!Array.isArray(s.instances)||s.templates.length>100||s.instances.length>20000)throw new Error('Некорректное расписание');
 const templates=s.templates.map(validateTemplate),ids=new Set(),instances=[];
 if(new Set(templates.map(t=>t.id)).size!==templates.length)throw new Error('Дублирующиеся шаблоны');
 for(const i of s.instances){if(!i||!safe(i.templateId)||!dateOK(i.date)||i.id!==instanceId(i.templateId,i.date)||ids.has(i.id)||!Object.hasOwn(MEALS,i.meal)||typeof i.label!=='string'||!i.label.trim()||i.label.length>100||!['actual','predicted','unknown','fixed','manual'].includes(i.status)||typeof i.locked!=='boolean'||(i.manual!==undefined&&typeof i.manual!=='boolean')||!(i.ts===null||validTs(i.ts))||(i.status==='unknown')!==(i.ts===null)||i.manual&&(i.ts===null||!i.locked)||i.status==='manual'&&!i.manual)throw new Error('Некорректное событие расписания');
 ids.add(i.id);instances.push({id:i.id,templateId:i.templateId,date:i.date,meal:i.meal,label:i.label.trim(),ts:i.ts,status:i.status,locked:i.locked,...(i.manual?{manual:true}:{})})}
 return {version:1,templates,instances}}
function resolve(t,date,events,rows){
 if(t.anchor==='fixed')return {ts:wallTime(date,t.clock),status:'fixed'};
 if(!validTs(events[0])||localDate(events[0])!==date)return {ts:null,status:'unknown'};
 const n=t.anchor==='napWake'?t.napIndex:0,a=events[2*n];
 if(validTs(a))return {ts:a+t.offsetMinutes*60000,status:'actual'};
 const r=rows.find(x=>x.type==='awake'&&x.idx===n);
 return validTs(r?.start)?{ts:r.start+t.offsetMinutes*60000,status:'predicted'}:{ts:null,status:'unknown'};
}
// Match only explicit stable links, never infer from meal type or matching wall-clock time.
function linkedIds(entries,instances){const known=new Set(instances.map(i=>i.id)),found=new Map();
 for(const e of entries){if(!e||!safe(e.id,100))continue;
  const id=known.has(e.planId)?e.planId:known.has(e.id)?e.id: e.templateId&&dateOK(e.date)&&safe(e.templateId)&&known.has(instanceId(e.templateId,e.date))?instanceId(e.templateId,e.date):null;
  if(id)found.set(e.id,id)
 }
 // Propagate fact->explicit plan links even if input order arbitrary.
 for(let changed=true;changed;){changed=false;for(const e of entries){if(e&&safe(e.id,100)&&!found.has(e.id)&&found.has(e.planId)){found.set(e.id,found.get(e.planId));changed=true}}}
 return found;
}
export function calculateInstances({date,events=[],rows=[],state=emptySchedule(),now=Date.now(),entries=[]}){
 if(!dateOK(date)||!Array.isArray(events)||!Array.isArray(rows)||!Array.isArray(entries)||!validTs(now))throw new Error('Некорректный день');
 const s=validateSchedule(state),old=new Map(s.instances.filter(i=>i.date===date).map(i=>[i.id,i]));
 const candidates=s.templates.filter(t=>t.enabled).map(t=>({id:instanceId(t.id,date),templateId:t.id,date,meal:t.meal,label:t.label,...resolve(t,date,events,rows),locked:false}));
 const linked=new Set(linkedIds(entries,[...old.values(),...candidates]).values());
 const keep=i=>i.locked||i.manual||linked.has(i.id)||i.ts!==null&&i.ts<=now;
 const result=s.instances.filter(i=>i.date!==date);
 for(let c of candidates){const prev=old.get(c.id);old.delete(c.id);
  if(prev&&keep(prev))c={...prev,locked:true};else c={...c,locked:linked.has(c.id)||c.ts!==null&&c.ts<=now};
  result.push(c)
 }
 for(const prev of old.values())if(keep(prev))result.push({...prev,locked:true});
 return validateSchedule({...s,instances:result})
}
export function setManualInstance(state,id,ts){let s=validateSchedule(state);if(!validTs(ts)||!s.instances.some(i=>i.id===id))throw new Error('Некорректное время кормления');s.instances=s.instances.map(i=>i.id===id?{...i,ts,status:'manual',manual:true,locked:true}:i);return s}
export function combineTimeline({date,instances=[],entries=[]}){if(!dateOK(date))throw new Error('Некорректный день');
 const links=linkedIds(entries,instances),byId=new Map(instances.map(i=>[i.id,i])),seen=new Set(),result=[];
 for(const e of entries){if(!e||!safe(e.id,100)||seen.has(e.id)||!Object.hasOwn(MEALS,e.meal)||!['actual','plan'].includes(e.kind)||!dateOK(e.date)||!timeOK(e.time))continue;
  const instance=byId.get(links.get(e.id));if(instance&&instance.date!==date||!instance&&e.date!==date)continue;
  seen.add(e.id);const snapshot=Array.isArray(e.snapshot)?e.snapshot:[],names=snapshot.map(s=>s?.name).filter(n=>typeof n==='string'&&n.trim());
  result.push({id:e.id,ts:wallTime(e.date,e.time),date,entryDate:e.date,meal:e.meal,label:names.length?MEALS[e.meal]+' · '+names.join(', '):MEALS[e.meal],kind:e.kind,source:'entry',...(instance?{templateId:instance.templateId,instanceId:instance.id}:{}),...(e.planId?{planId:e.planId}:{}),items:structuredClone(e.items||[]),snapshot:structuredClone(snapshot),intake:e.intake||''});
 }
 const represented=new Set(result.map(e=>e.instanceId).filter(Boolean));
 for(const i of instances){if(i.date===date&&!represented.has(i.id))result.push({...i,kind:'plan',source:'instance',instanceId:i.id})}
 return result.sort((a,b)=>(a.ts??Infinity)-(b.ts??Infinity)||a.id.localeCompare(b.id));
}
