import {INTRO_KEYS,validateIntroductions,loadIntroductions} from './introduction.mjs';
import {emptyRotation,validateRotation} from './rotation.mjs';
import {rotationKey,readRotation,rotationStorageFailed} from './rotation-ui.mjs';
import {validate as validateMealData,localDate,meals} from './model.mjs';
import {validateWeek,readWeek,weekStorageFailed} from './week.mjs';
import {OBS_KEYS,validateObservations,loadObservations} from './observations.mjs';
import {validateSchedule,emptySchedule} from '../js/meal-schedule.mjs';
import {validateActivities,emptyActivities} from '../js/next-activity.mjs';
const SLEEP='rezhim-malysha-v1',SYNC='rezhim-malysha-sync-v1',SCHEDULE='rezhim-meal-schedule-v1',ACTIVITY='rezhim-custom-activities-v1';
const foodKey=mode=>'rezhim-meals-'+(mode==='demo'?'demo-':'')+'v1',weekKey=mode=>'rezhim-meals-week-v1'+(mode==='demo'?'-demo':'');
const validMode=mode=>{if(!['personal','demo'].includes(mode))throw Error('Неизвестный режим');return mode};
export function validMeals(data){
 const x=validateMealData(data),clean={version:1,foods:x.foods.map(f=>({id:f.id,name:f.name,groups:[...f.groups],ingredients:[...f.ingredients],status:f.status,date:f.date,note:f.note})),entries:x.entries.map(e=>({id:e.id,date:e.date,meal:e.meal,kind:e.kind,time:e.time,items:[...e.items],note:e.note,intake:e.intake,planId:e.planId??null,...(typeof e.templateId==='string'&&/^[A-Za-z0-9_-]{1,60}$/.test(e.templateId)?{templateId:e.templateId}:{}),snapshot:e.snapshot.map(s=>({id:s.id,name:s.name,groups:[...s.groups],ingredients:[...s.ingredients],atoms:s.atoms.map(a=>({id:a.id,name:a.name,groups:[...a.groups]}))}))})),templates:Object.fromEntries(Object.keys(meals).map(m=>[m,[...x.templates[m]]]))};
 return validateMealData(clean);
}
function read(storage,key,check,empty){const raw=storage.getItem(key);return raw===null?empty():check(JSON.parse(raw))}
function timeList(a,max=200){if(!Array.isArray(a)||a.length>max||a.some((x,i)=>!Number.isFinite(x)||x<=0||x>8640000000000000||i>0&&x<a[i-1]))throw Error('Некорректные отметки времени сна');return [...a]}
function config(win,nap){if(!Array.isArray(win)||win.length<2||win.length>5||!Array.isArray(nap)||nap.length!==win.length-1||[...win,...nap].some(n=>!Number.isFinite(n)||n<5||n>1440))throw Error('Некорректный распорядок сна');return {win:[...win],nap:[...nap]}}
function over(o){if(!o||typeof o!=='object'||Array.isArray(o)||Object.entries(o).some(([k,v])=>!/^\d+$/.test(k)||+k>9||!Number.isFinite(v)||Math.abs(v)>1440))throw Error('Некорректные изменения сна');return {...o}}
function notes(a){if(a===undefined)return [];if(!Array.isArray(a)||a.length>400||a.some(x=>!['q','w'].includes(x)))throw Error('Некорректные ночные отметки');return [...a]}
export function validateSleep(data){
 if(!data||!data.S||!data.ST||!Array.isArray(data.AR)||data.AR.length>14)throw Error('Некорректный архив сна');
 const S={...config(data.S.win,data.S.nap),custom:!!data.S.custom};
 const ST={events:timeList(data.ST.events,10),over:over(data.ST.over||{}),nw:timeList(data.ST.nw||[]),qw:timeList(data.ST.qw||[]),nl:notes(data.ST.nl)};
 const AR=data.AR.map(a=>{const c=config(a.win,a.nap),ev=timeList(a.ev,10);if(ev.length<2||!Number.isFinite(a.nightEnd)||a.nightEnd<ev[ev.length-1]||a.nightEnd>8640000000000000)throw Error('Некорректный день архива');return {...c,ev,over:over(a.over||{}),nightEnd:a.nightEnd,nw:timeList(a.nw||[]),qw:timeList(a.qw||[]),nl:notes(a.nl)}});
 return {S,ST,AR};
}
export function collectBackup(storage,mode,foodData,includeSleep=false,introductionOverride=undefined){
 validMode(mode);const obs=loadObservations(storage,mode);if(obs.error)throw Error('Не удалось прочитать наблюдения. Сначала проверьте хранилище.');
 const intro=introductionOverride!==undefined?{data:validateIntroductions(introductionOverride)}:loadIntroductions(storage,mode);if(intro.error)throw Error('Не удалось прочитать записи ввода продукта. Сначала проверьте хранилище.');
 const bundle={format:'rasporyadok-v6',version:6,mode,data:validMeals(foodData),week:validateWeek(readWeek(mode)),observations:validateObservations(obs.data),rotation:validateRotation(readRotation(mode,storage)),introductions:validateIntroductions(intro.data)};
 if(rotationStorageFailed(mode)&&Object.values(bundle.rotation.pools).every(a=>!a.length)&&!bundle.rotation.excluded.length)throw Error('Не удалось прочитать настройки разнообразия.');
 if(weekStorageFailed(mode)&&!bundle.week.favorites.length&&!bundle.week.shopping.length)throw Error('Не удалось прочитать меню недели.');
 if(mode==='personal'){bundle.schedule=read(storage,SCHEDULE,validateSchedule,emptySchedule);bundle.activities=read(storage,ACTIVITY,validateActivities,emptyActivities);if(includeSleep){const raw=storage.getItem(SLEEP);if(raw!==null)bundle.sleep=validateSleep(JSON.parse(raw));}}
 return bundle;
}
export function prepareRestore(payload,mode){
 validMode(mode);
 if(payload?.format==='my-plate'&&payload.mode===mode)return {legacy:true,mode,data:validMeals(payload.data)};
 if(!payload||!((payload.format==='rasporyadok-v3'&&payload.version===3)||(payload.format==='rasporyadok-v4'&&payload.version===4)||(payload.format==='rasporyadok-v5'&&payload.version===5)||(payload.format==='rasporyadok-v6'&&payload.version===6))||payload.mode!==mode)throw Error('Файл другого режима или неверный формат.');
 const out={mode,data:validMeals(payload.data),week:validateWeek(payload.week),observations:validateObservations(payload.observations),...(payload.version>=4?{rotation:validateRotation(payload.rotation)}:{}),...(payload.version>=6?{introductions:validateIntroductions(payload.introductions)}:{})};
 if(mode==='personal'){out.schedule=validateSchedule(payload.schedule);out.activities=validateActivities(payload.activities);if(payload.sleep!==undefined)out.sleep=validateSleep(payload.sleep)}
 else if(payload.sleep!==undefined||payload.schedule!==undefined||payload.activities!==undefined)throw Error('Демо-копия не может содержать личное расписание.');
 return out;
}
export function restoreLocal(storage,prepared,includeSleep=false){
 const mode=validMode(prepared.mode);
 // Validate every section before any persistent mutation, including callers bypassing prepareRestore.
 const changes=[[foodKey(mode),validMeals(prepared.data)]];
 if(!prepared.legacy){changes.push([weekKey(mode),validateWeek(prepared.week)],[OBS_KEYS[mode],validateObservations(prepared.observations)]);
 if(prepared.rotation!==undefined)changes.push([rotationKey(mode),validateRotation(prepared.rotation)]);
 if(prepared.introductions!==undefined)changes.push([INTRO_KEYS[mode],validateIntroductions(prepared.introductions)]);
 if(mode==='personal')changes.push([SCHEDULE,validateSchedule(prepared.schedule)],[ACTIVITY,validateActivities(prepared.activities)])}
 if(includeSleep&&prepared.sleep){
  if(mode!=='personal')throw Error('Нельзя восстановить сон из демо.');
  const sync=storage.getItem(SYNC);if(sync!==null){let cfg;try{cfg=JSON.parse(sync)}catch{throw Error('Состояние синхронизации не удалось проверить. Сон не восстановлен.')}if(cfg?.url&&cfg?.code)throw Error('Сон нельзя восстановить, пока включена общая синхронизация. Импортируйте без сна.')}
  const old=storage.getItem(SLEEP),s=validateSleep(prepared.sleep);
  if(old){const prior=JSON.parse(old);if(prior?.S?.remind)s.S.remind=prior.S.remind}
  changes.push([SLEEP,s]);
 }
 const old=changes.map(([key])=>[key,storage.getItem(key)]),written=[];
 try{for(const [key,val] of changes){storage.setItem(key,JSON.stringify(val));written.push(key)}}catch(err){let incomplete=false;for(const [key,value] of old.reverse()){if(!written.includes(key))continue;try{if(value===null)storage.removeItem(key);else storage.setItem(key,value)}catch{incomplete=true}}throw Error(incomplete?'Не удалось полностью отменить восстановление. Не закрывайте страницу, сохраните копию исходного файла.':'Восстановление отменено: не удалось записать данные, предыдущие значения возвращены.')}
 return {ok:true,sleepChanged:includeSleep&&!!prepared.sleep};
}
export function sanitizedSleepRows(storage){
 const raw=storage.getItem(SLEEP);if(!raw)return [];
 const s=validateSleep(JSON.parse(raw)),rows=[];
 const fmt=t=>new Date(t).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
 function add(a,b,type,breaks=[]){if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a)return;let wake=0;for(let i=0;i<breaks.length;i+=2){const start=Math.max(a,breaks[i]),end=Math.min(b,breaks[i+1]??b);if(end>start)wake+=end-start}rows.push({date:localDate(a),time:fmt(a),end:fmt(b),durationMinutes:Math.max(0,Math.round((b-a-wake)/60000)),type})}
 for(const a of s.AR){for(let i=1;i<a.ev.length-1;i+=2)add(a.ev[i],a.ev[i+1],'Дневной сон');if(a.ev.length===a.win.length*2)add(a.ev.at(-1),a.nightEnd,'Ночной сон',a.nw)}
 const ev=s.ST.events;for(let i=1;i<Math.min(ev.length-1,s.S.win.length*2-1);i+=2)add(ev[i],ev[i+1],'Дневной сон');
 return rows;
}
