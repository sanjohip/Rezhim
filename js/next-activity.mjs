import {withEditorWriteLock} from './personal-write-guard.mjs';
// Local-only arbitrary activities and "What's next"; sleep and food are read-only.
import {emptySchedule,validateSchedule,validateTemplate,calculateInstances,setManualInstance,wallTime,localDate,instanceId} from './meal-schedule.mjs';
const KEY='rezhim-custom-activities-v1';
const safe=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(v);
const validTs=v=>Number.isFinite(v)&&Math.abs(v)<=8.64e15;
const dateOK=d=>typeof d==='string'&&wallTime(d,'12:00')!==null;
export function emptyActivities(){return {version:1,schedule:emptySchedule(),outcomes:[],oneOff:{},details:{}}}
export function activityTemplate(t){return validateTemplate({...t,meal:'snack'})}
export function validateActivities(s){
 if(!s||s.version!==1||!Array.isArray(s.outcomes)||s.outcomes.length>20000||!s.oneOff||typeof s.oneOff!=='object'||Array.isArray(s.oneOff))throw Error('Неверные данные дел');
 const schedule=validateSchedule(s.schedule), ids=new Set(schedule.instances.map(i=>i.id)),templateIds=new Set(schedule.templates.map(t=>t.id)),seen=new Set(),oneOff={};
 for(const [k,v] of Object.entries(s.oneOff)){if(!templateIds.has(k)||!dateOK(v))throw Error('Неверная дата дела');oneOff[k]=v}
 const details={};for(const [k,v] of Object.entries(s.details||{})){if(!templateIds.has(k)||!v||typeof v.note!=='string'||v.note.length>300||!['','☀','🌿','🛁','🎨','📚','🚶'].includes(v.icon)||!Array.isArray(v.weekdays)||!v.weekdays.length||new Set(v.weekdays).size!==v.weekdays.length||v.weekdays.some(x=>!Number.isInteger(x)||x<0||x>6))throw Error('Неверные детали дела');details[k]={note:v.note,icon:v.icon,weekdays:[...v.weekdays]}}
 const outcomes=s.outcomes.map(o=>{if(!o||!safe(o.id)||!ids.has(o.id)||seen.has(o.id)||!['done','skipped','missed','cancelled'].includes(o.status)||!validTs(o.at))throw Error('Неверная отметка дела');seen.add(o.id);return {id:o.id,status:o.status,at:o.at}})
 return {version:1,schedule,outcomes,oneOff,details}
}
export function activityDay({date,events=[],rows=[],state=emptyActivities(),now=Date.now()}){
 const s=validateActivities(state);
 // Completed/skipped occurrences are locked independent of changing wake time.
 const entries=s.outcomes.map(o=>({id:o.id,planId:o.id}));
 const weekday=new Date(wallTime(date,'12:00')).getDay();const templates=s.schedule.templates.filter(t=>s.oneOff[t.id]?s.oneOff[t.id]===date:(!s.details[t.id]||s.details[t.id].weekdays.includes(weekday)));
 const computed=calculateInstances({date,events,rows,state:{...s.schedule,templates},now,entries});
 return validateActivities({...s,schedule:{...computed,templates:s.schedule.templates}})
}
export function activityRows(state,date){const s=validateActivities(state),out=new Map(s.outcomes.map(o=>[o.id,o]));
 return s.schedule.instances.filter(i=>i.date===date).map(i=>({...i,kind:'activity',outcome:out.get(i.id)||null,...(s.details[i.templateId]||{})}))
}
export function setActivityOutcome(state,id,status,at=Date.now()){
 const s=validateActivities(state);if(!s.schedule.instances.some(i=>i.id===id)||!['done','skipped','missed','cancelled','pending'].includes(status)||!validTs(at))throw Error('Не удалось изменить дело');
 const outcomes=s.outcomes.filter(o=>o.id!==id);if(status!=='pending')outcomes.push({id,status,at});const schedule={...s.schedule,instances:s.schedule.instances.map(i=>i.id===id&&status!=='pending'?{...i,locked:true}:i)};
 return validateActivities({...s,schedule,outcomes})
}
export function changeActivityTime(state,id,ts){let s=validateActivities(state);return validateActivities({...s,schedule:setManualInstance(s.schedule,id,ts)})}
export function nextCandidates({date,events=[],rows=[],mealRows=[],activities=[],now=Date.now()}){
 if(!dateOK(date)||!validTs(now))throw Error('Неверная дата');
 const out=[],seen=new Set(),add=x=>{if(validTs(x.ts)&&x.ts>=now&&!seen.has(x.id)){seen.add(x.id);out.push(x)}};
 if(events.length&&localDate(events[0])===date)for(const r of rows){if(r.startLogged||!['awake','nap','night'].includes(r.type))continue;add({id:'sleep-'+r.s,source:'sleep',ts:r.start,label:r.type==='night'?'Ночной сон':r.type==='nap'?'Дневной сон '+(r.idx+1):'Пробуждение после сна '+r.idx,raw:r})}
 const facts=mealRows.filter(m=>m.kind==='actual');
 for(const m of mealRows){if(m.kind!=='plan'||facts.some(f=>f.id===m.id||f.planId===m.id||(m.instanceId&&f.instanceId===m.instanceId)))continue;add({id:'food-'+m.id,source:'meal',ts:m.ts,label:m.label,raw:m})}
 for(const a of activities)if(!a.outcome)add({id:'custom-'+a.id,source:'activity',ts:a.ts,label:a.label,raw:a});
 return out.sort((a,b)=>a.ts-b.ts||a.id.localeCompare(b.id))
}
export function countdown(ts,now){const m=Math.max(0,Math.ceil((ts-now)/60000));return !m?'Сейчас':m<60?'через '+m+' мин':'через '+Math.floor(m/60)+' ч'+(m%60?' '+m%60+' мин':'')}
const hm=ts=>Number.isFinite(ts)?new Date(ts).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}):'После пробуждения';
const h=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e};
function b(label,fn,cls='next-btn'){const e=h('button',cls,label);e.type='button';e.addEventListener('click',fn);return e}
function anchorLabel(t){return t.anchor==='fixed'?'В '+t.clock:(t.anchor==='morningWake'?'Утренний подъём':'Пробуждение после сна '+t.napIndex)+' + '+Math.floor(t.offsetMinutes/60)+' ч '+t.offsetMinutes%60+' мин'}
export function createActivityController({onChange=()=>{},onMeal=()=>{},onSleep=null,storage=globalThis.localStorage,settingsHost=null}={}){
 let state,warning=false,ctx=null,container=null,editId=null,editTime=null,lastSleepAction=0,lastPaintSig='',nextAt=null,stateRevision=0;
 const read=()=>{try{storage?.accept?.(KEY);const raw=storage?.getItem(KEY);return raw?validateActivities(JSON.parse(raw)):emptyActivities()}catch{warning=true;return emptyActivities()}};
 state=read();
 function save(next){state=validateActivities(next);stateRevision++;const serialized=JSON.stringify(state);void withEditorWriteLock(()=>{try{storage?.setItem(KEY,serialized);warning=false}catch{warning=true;paint(true)}}).catch(()=>{warning=true;paint(true)})}
 function update(next){save(ctx?activityDay({...ctx,state:next}):next);paint(true);onChange()}
 function currentRows(){return ctx?activityRows(state,ctx.date):[]}
 function paint(force=false){
  if(!container||!ctx)return;
  const rows=currentRows(),candidates=nextCandidates({...ctx,activities:rows}),next=candidates.filter(x=>x.ts===candidates[0]?.ts),sig=JSON.stringify([ctx.date,stateRevision,warning,next.map(x=>[x.id,x.ts,x.label])]);
  nextAt=next[0]?.ts??null;let shell=container.querySelector('.next-activity-card'),settings=shell?.querySelector('details');
  if(shell&&sig===lastPaintSig&&!force){const el=shell.querySelector('.next-countdown');if(el&&next[0])el.textContent=countdown(next[0].ts,Date.now());return}
  if(shell&&!force&&(settings?.open&&container.contains(document.activeElement)||settingsHost?.contains(document.activeElement))){const summary=shell.querySelector('.next-activity-top');summary.replaceChildren(...top(next));return}
  const opened=settings?.open||(!settingsHost&&!!editId)||!!editTime;
  shell=h('section','next-activity-card');shell.setAttribute('aria-label','Что дальше?');
  const summary=h('div','next-activity-top');summary.append(...top(next));shell.append(summary);
  const details=h('details','next-activity-details');details.open=opened;details.append(h('summary',null,settingsHost?'Дела на этот день':'Дела и настройки дня'));shell.append(details);
  const tracker=h('section','next-activity-list');tracker.append(h('h3',null,'Дела на этот день'));
  if(!rows.length)tracker.append(h('p','next-muted','Дел пока нет. Добавьте прогулку, купание или другое семейное событие.'));
  for(const a of rows.sort((a,b)=>(a.ts??Infinity)-(b.ts??Infinity))){
   const row=h('article','next-activity-row'),main=h('div');main.append(h('strong',null,(a.icon?a.icon+' ':'')+a.label),h('small','next-muted',a.outcome?(({done:'Готово',skipped:'Пропущено',missed:'Пропущено',cancelled:'Отменено'}[a.outcome.status]))+' · '+hm(a.outcome.at):hm(a.ts)+(a.status==='predicted'?' · ориентировочно':'')));if(a.note)main.append(h('small','next-muted',a.note));row.append(main);
   const actions=h('div','next-actions');
   if(a.outcome)actions.append(b('Отменить отметку',()=>update(setActivityOutcome(state,a.id,'pending'))));
   else actions.append(b('Готово',()=>update(setActivityOutcome(state,a.id,'done'))),b('Пропустить',()=>update(setActivityOutcome(state,a.id,'missed'))),b('Отменить дело',()=>update(setActivityOutcome(state,a.id,'cancelled'))));
   actions.append(b('Время',()=>{editTime=a.id;paint(true)}));row.append(actions);tracker.append(row);
   if(editTime===a.id){const f=h('form','next-form next-time-form'),d=h('input'),t=h('input');d.type='date';d.value=localDate(a.ts??ctx.now);t.type='time';t.value=hm(a.ts??ctx.now);d.required=t.required=true;const dl=h('label',null,'Дата'),tl=h('label',null,'Время'),submit=h('button','next-btn next-primary','Сохранить');submit.type='submit';dl.append(d);tl.append(t);f.append(dl,tl,submit,b('Отмена',()=>{editTime=null;paint(true)}));f.addEventListener('submit',e=>{e.preventDefault();try{const next=changeActivityTime(state,a.id,wallTime(d.value,t.value));editTime=null;update(next)}catch(err){alert(err.message)}});tracker.append(f)}
  }details.append(tracker);
  const templates=h('section','next-activity-list');templates.append(h('h3',null,'Семейные шаблоны'));
  for(const t of state.schedule.templates){const row=h('article','next-activity-row'),info=h('div');info.append(h('strong',null,t.label),h('small','next-muted',anchorLabel(t)+(state.oneOff[t.id]?' · '+state.oneOff[t.id]:' · каждый день')+(t.enabled?'':' · пауза')));row.append(info);
   const acts=h('div','next-actions');acts.append(b('Изменить',()=>{editId=t.id;paint(true)}),b(t.enabled?'Пауза':'Включить',()=>update({...state,schedule:{...state.schedule,templates:state.schedule.templates.map(x=>x.id===t.id?{...x,enabled:!x.enabled}:x)}})),b('Удалить',()=>{if(!confirm('Удалить шаблон? Прошедшие отметки сохранятся.'))return;const oneOff={...state.oneOff},details={...state.details};delete oneOff[t.id];delete details[t.id];editId=null;update({...state,oneOff,details,schedule:{...state.schedule,templates:state.schedule.templates.filter(x=>x.id!==t.id)}})}));row.append(acts);templates.append(row)
  }if(settingsHost){settingsHost.replaceChildren(templates,form())}else details.append(templates,form());
  if(warning)shell.append(h('p','next-warning','Не удалось сохранить дела в браузере. Изменения могут пропасть после закрытия.'));
  container.replaceChildren(shell);lastPaintSig=sig
 }
 function top(nexts){const next=nexts[0], title=h('div','next-activity-kicker','РАСПОРЯДОК · СЛЕДУЮЩЕЕ'),name=h('h2','next-activity-heading','Что дальше?'),bottom=h('div','next-activity-meta');
  bottom.append(h('span','next-activity-clock',next?hm(next.ts):'—'),h('span','next-muted next-countdown',next?countdown(next.ts,Date.now()):'Нет будущих событий с известным временем'));
  const elements=[title,name,bottom];for(const event of nexts){const r=h('div','next-event-choice');r.append(h('strong',null,event.label));
    if(event.source==='meal')r.append(b('Открыть питание',()=>onMeal(event.raw),'next-btn next-primary'));
    if(event.source==='activity')r.append(b('Готово',()=>update(setActivityOutcome(state,event.raw.id,'done')),'next-btn next-primary'));
    if(event.source==='sleep'&&typeof onSleep==='function')r.append(b('Отметить сейчас',()=>{const t=Date.now();if(t-lastSleepAction<1500)return;lastSleepAction=t;onSleep(event.raw)},'next-btn next-primary'));
    elements.push(r)}return elements}
 function form(){
  const old=state.schedule.templates.find(t=>t.id===editId), f=h('form','next-form');f.append(h('h3',null,old?'Изменить дело':'Добавить дело'));
  const add=(name,caption,type,value)=>{const l=h('label',null,caption),e=h(type==='select'?'select':'input');e.name=name;if(type!=='select')e.type=type;if(value!==undefined)e.value=value;l.append(e);f.append(l);return [e,l]};
  const [name]=add('label','Название','text',old?.label||'');name.required=true;name.maxLength=100;name.placeholder='Например, прогулка';
  const [anchor]=add('anchor','Когда','select');for(const [v,t] of [['fixed','В определённое время'],['morningWake','После утреннего подъёма'],['napWake','После дневного сна']]){const o=h('option',null,t);o.value=v;anchor.append(o)}anchor.value=old?.anchor||'fixed';
  const [clock,clockL]=add('clock','Время','time',old?.clock||hm(ctx.now));const [offset,offsetL]=add('offset','Минут после пробуждения','number',old?.offsetMinutes??0);offset.min=0;offset.max=1440;offset.step=1;
  const [nap,napL]=add('nap','Номер дневного сна','select');for(let i=1;i<=4;i++){const o=h('option',null,String(i));o.value=i;nap.append(o)}nap.value=old?.napIndex||1;
  const [repeat]=add('repeat','Повторение','select');for(const [v,t] of [['today','Только на этот день'],['daily','Каждый день']]){const o=h('option',null,t);o.value=v;repeat.append(o)}repeat.value=old&&!state.oneOff[old.id]?'daily':'today';
  const [icon]=add('icon','Значок','select');for(const [v,t] of [['','Без значка'],['☀','Солнце'],['🌿','Природа'],['🛁','Купание'],['🎨','Игры'],['📚','Чтение'],['🚶','Прогулка']]){const o=h('option',null,t);o.value=v;icon.append(o)}icon.value=state.details[old?.id]?.icon||'';
  const [note]=add('note','Заметка (необязательно)','text',state.details[old?.id]?.note||'');note.maxLength=300;
  const weekdayBox=h('fieldset','next-weekdays'),legend=h('legend',null,'Дни недели');weekdayBox.append(legend);
  for(const [n,label] of [[1,'Пн'],[2,'Вт'],[3,'Ср'],[4,'Чт'],[5,'Пт'],[6,'Сб'],[0,'Вс']]){const l=h('label'),c=h('input');c.type='checkbox';c.value=n;c.checked=(state.details[old?.id]?.weekdays||[0,1,2,3,4,5,6]).includes(n);l.append(c,h('span',null,label));weekdayBox.append(l)}f.append(weekdayBox);repeat.addEventListener('change',()=>weekdayBox.hidden=repeat.value!=='daily');weekdayBox.hidden=repeat.value!=='daily';
  const fields=()=>{clockL.hidden=anchor.value!=='fixed';offsetL.hidden=anchor.value==='fixed';napL.hidden=anchor.value!=='napWake'};anchor.addEventListener('change',fields);fields();
  let btn=h('button','next-btn next-primary',old?'Сохранить':'Добавить');btn.type='submit';f.append(btn);if(old)f.append(b('Отмена',()=>{editId=null;paint(true)}));
  const error=h('p','next-warning');error.setAttribute('role','status');f.append(error);
  f.addEventListener('submit',e=>{e.preventDefault();try{const t=activityTemplate({id:old?.id||crypto.randomUUID(),label:name.value,anchor:anchor.value,enabled:old?.enabled??true,...(anchor.value==='fixed'?{clock:clock.value}:{offsetMinutes:Number(offset.value),...(anchor.value==='napWake'?{napIndex:Number(nap.value)}:{})})});
   const oneOff={...state.oneOff},details={...state.details};const weekdays=repeat.value==='today'?[0,1,2,3,4,5,6]:[...weekdayBox.querySelectorAll('input:checked')].map(x=>Number(x.value));details[t.id]={icon:icon.value,note:note.value.trim(),weekdays};if(repeat.value==='today')oneOff[t.id]=ctx.date;else delete oneOff[t.id];editId=null;
   const next={...state,oneOff,details,schedule:{...state.schedule,templates:old?state.schedule.templates.map(x=>x.id===t.id?t:x):[...state.schedule.templates,t]}};
   update(activityDay({...ctx,state:next}));}catch(err){error.textContent=err.message}});
  return f
 }
 const timer=typeof window!=='undefined'?window.setInterval(()=>{if(container?.isConnected&&ctx){const now=Date.now();if(nextAt!==null&&now>nextAt){ctx={...ctx,now};paint()}else{const el=container.querySelector('.next-countdown');if(el&&nextAt!==null)el.textContent=countdown(nextAt,now)}}},1000):null;
 return {dispose(){if(timer!==null)clearInterval(timer)},render(nextCtx,host){ctx=nextCtx;container=host;if(!host)return;try{const next=activityDay({...ctx,state});if(JSON.stringify(next)!==JSON.stringify(state))save(next)}catch{warning=true}paint()},getState:()=>structuredClone(state),reload(){state=read();stateRevision++;paint(true)}}
}
