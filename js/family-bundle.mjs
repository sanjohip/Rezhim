import {validateSharedSleep,mergeSharedSleep} from './family-sleep.mjs?v=21';
import {FAMILY_EPOCH_KEY} from './personal-write-guard.mjs';
// V7 candidate client contract. Local-only pure validation/merge, no network or credentials.
import {blank} from '../meals/model.mjs';
import {validMeals,validateSleep} from '../meals/backup.mjs';
import {emptyWeek,validateWeek} from '../meals/week.mjs';
import {emptyObservations,validateObservations} from '../meals/observations.mjs';
import {emptyRotation,validateRotation} from '../meals/rotation.mjs';
import {emptyIntroductions,validateIntroductions} from '../meals/introduction.mjs';
import {emptySchedule,validateSchedule} from './meal-schedule.mjs';
import {emptyActivities,validateActivities} from './next-activity.mjs';
export const MAX_BUNDLE_BYTES=700*1024;
export const PERSONAL_KEYS=Object.freeze({
 meals:'rezhim-meals-v1',week:'rezhim-meals-week-v1',observations:'rezhim-observations-v1',
 rotation:'rezhim-meals-rotation-v1',introductions:'rezhim-introductions-v1',schedule:'rezhim-meal-schedule-v1',
 activities:'rezhim-custom-activities-v1',sleep:'rezhim-malysha-v1'
});
const LEGACY_SYNC='rezhim-malysha-sync-v1';
const isObject=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
const own=(o,k)=>Object.hasOwn(o,k);
const clone=x=>x===undefined?undefined:structuredClone(x);
export function canonicalJson(x){
 if(x===null||typeof x==='string'||typeof x==='boolean')return JSON.stringify(x);
 if(typeof x==='number'&&Number.isFinite(x))return JSON.stringify(x);
 if(Array.isArray(x))return '['+x.map(canonicalJson).join(',')+']';
 if(isObject(x))return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonicalJson(x[k])).join(',')+'}';
 throw Error('Недопустимый формат семейной записи');
}
const equal=(a,b)=>a===undefined||b===undefined?a===b:canonicalJson(a)===canonicalJson(b);
const checks={meals:validMeals,week:validateWeek,observations:validateObservations,rotation:validateRotation,introductions:validateIntroductions,schedule:validateSchedule,activities:validateActivities,sleep:validateSharedSleep};
const defaults={meals:blank,week:emptyWeek,observations:emptyObservations,rotation:emptyRotation,introductions:emptyIntroductions,schedule:emptySchedule,activities:emptyActivities,sleep:()=>null};
const fields=Object.keys(PERSONAL_KEYS);
export function emptyBundle(){return {version:1,...Object.fromEntries(fields.map(k=>[k,defaults[k]()])),sleep:null}}
// Sanitizes local existing data using the V6 validators. Strict mode rejects remote unknown fields,
// noncanonical payload, or deeper invalid relationships instead of silently applying them.
export function validateBundle(input,{strict=false}={}){
 if(!isObject(input)||input.version!==1||fields.some(k=>!own(input,k)))throw Error('Неверный формат семейного дневника');
 const out={version:1,...Object.fromEntries(fields.map(k=>[k,k==='sleep'&&input[k]===null?null:checks[k](input[k])]))};
 const catalog=new Map(out.meals.foods.map(f=>[f.id,f]));
 for(const r of out.introductions.records){if(['active','paused'].includes(r.status)){const f=catalog.get(r.foodId);if(!f||f.name!==r.foodName||f.status!=='new'||f.ingredients.length)throw Error('Незавершённый ввод продукта не соответствует каталогу. Проверьте записи.')}} 
 if(strict&&!equal(input,out))throw Error('Семейный дневник содержит неизвестные или некорректные поля');
 const bytes=new TextEncoder().encode(canonicalJson(out)).byteLength;if(bytes>MAX_BUNDLE_BYTES)throw Error('Семейный дневник превышает безопасный размер. Данные не отправляются и не обрезаются.');
 return out;
}
export function encodeBundle(bundle){return canonicalJson(validateBundle(bundle,{strict:true}))}
export function decodeBundle(payload){if(typeof payload!=='string'||new TextEncoder().encode(payload).byteLength>MAX_BUNDLE_BYTES)throw Error('Неверный размер семейного дневника');let parsed;try{parsed=JSON.parse(payload)}catch{throw Error('Неверный JSON семейного дневника')}const b=validateBundle(parsed,{strict:true});if(encodeBundle(b)!==payload)throw Error('Неканонический формат семейного дневника');return b}
export function legacySleepSyncActive(storage){try{const raw=storage.getItem(LEGACY_SYNC);if(raw===null)return false;const cfg=JSON.parse(raw);return !!(cfg?.url&&cfg?.code)}catch{return true}}
export function capturePersonalBundle(storage,{includeSleep=false,allowPausedLegacy=false}={}){
 if(includeSleep&&!allowPausedLegacy&&legacySleepSyncActive(storage))throw Error('Сначала отключите прежнюю синхронизацию сна на обоих устройствах после резервного копирования.');
 const raw={},data={version:1};
 for(const k of fields){if(k==='sleep'&&!includeSleep){data[k]=null;continue}const v=storage.getItem(PERSONAL_KEYS[k]);if(k==='sleep'&&v===null&&storage.getItem('rezhim-sleep-recovery-v1')!==null)throw Error('Основная копия сна отсутствует, найдена резервная. Сначала восстановите локальный архив.');raw[k]=v;data[k]=v===null?defaults[k]():JSON.parse(v)}
 return {bundle:validateBundle(data),guard:raw};
}
export function bundleSummary(bundle){const b=validateBundle(bundle);return {foods:b.meals.foods.length,introduced:b.meals.foods.filter(f=>f.status==='introduced').length,meals:b.meals.entries.length,observations:b.observations.records.length,introductions:b.introductions.records.length,favorites:b.week.favorites.length,shoppingWeeks:b.week.shopping.length,schedule:b.schedule.templates.length,activities:b.activities.schedule.templates.length,sleepDays:b.sleep?b.sleep.AR.length+(b.sleep.ST.events.length?1:0):0}}
function chooseRecord(path,local,remote,base,hasBase,choices,conflicts){
 if(equal(local,remote))return clone(local);
 if(!hasBase){if(local===undefined)return clone(remote);if(remote===undefined)return clone(local)}
 else {if(equal(local,base))return clone(remote);if(equal(remote,base))return clone(local)}
 const choice=own(choices,path)?choices[path]:null;if(choice==='local')return clone(local);if(choice==='remote')return clone(remote);
 conflicts.push({path,local:clone(local),remote:clone(remote),base:clone(base),reason:'Обе версии отличаются; выберите явно.'});return clone(local);
}
function mergeArray(path,local,remote,base,hasBase,pick,identity){
 if(equal(local,remote))return clone(local);
 if(hasBase&&equal(local,base))return clone(remote);if(hasBase&&equal(remote,base))return clone(local);
 const l=new Map(local.map(x=>[x[identity],x])),r=new Map(remote.map(x=>[x[identity],x])),b=new Map((base||[]).map(x=>[x[identity],x]));
 const ids=[...new Set([...l.keys(),...r.keys(),...b.keys()])].sort((a,b)=>a<b?-1:a>b?1:0);return ids.map(id=>pick(path+'/'+id,l.get(id),r.get(id),b.get(id),hasBase)).filter(x=>x!==undefined);
}
export function mergeBundles({local,remote,base=null,choices={},automatic=false,settingsPreference='remote'}){
 const l=validateBundle(local),r=validateBundle(remote),b=base===null?null:validateBundle(base),hasBase=!!b,conflicts=[],resolutions=[];
 if(!isObject(choices))throw Error('Некорректный выбор конфликта');
 const linked=new Set([l,r,...(b?[b]:[])].flatMap(x=>x.meals.entries.flatMap(e=>[e.id,e.planId,typeof e.templateId==='string'?'meal-'+e.date+'-'+e.templateId:null]).filter(Boolean)));
 const noLock=x=>x&&{...x,locked:false};
 const metadata=x=>x&&({id:x.id,templateId:x.templateId,date:x.date,meal:x.meal,label:x.label});
 const derived=x=>x&&!x.manual&&['predicted','unknown'].includes(x.status);
 const calculated=x=>x&&!x.manual&&['actual','predicted','unknown','fixed'].includes(x.status);
 // Narrow automatic resolution: one branch explicitly replaced an existing
 // plan with exactly one new factual meal (stable planId/date/meal/time),
 // the peer merely revised the obsolete plan's composition. Neither a
 // genuine factual edit nor an independent deletion is silently resolved.
 // The controller records both exact source snapshots before any mutation.
 const replacedPlan=(old,edited,replacement,peer)=>{
  if(!old||old.kind!=='plan'||!edited||edited.kind!=='plan'||equal(old,edited)||!equal({...edited,items:old.items,snapshot:old.snapshot},old))return false;
  const refs=x=>x.meals.entries.filter(e=>e.planId===old.id);
  if(refs(b).length||refs(peer).length)return false;
  const related=refs(replacement);if(related.length!==1)return false;
  const fact=related[0];return fact.kind==='actual'&&fact.id!==old.id&&!b.meals.entries.some(e=>e.id===fact.id)&&!peer.meals.entries.some(e=>e.id===fact.id)&&fact.date===old.date&&fact.meal===old.meal&&fact.time===old.time;
 };
 const pick=(path,a,c,old,h=hasBase)=>{
  if(automatic&&h&&path.startsWith('meals/')&&!own(choices,path)&&((a===undefined&&replacedPlan(old,c,l,r))||(c===undefined&&replacedPlan(old,a,r,l)))){
   resolutions.push({type:'completed-plan',path});return undefined;
  }
  if(path.startsWith('schedule-instance/')&&a&&c&&h){
   if(equal(noLock(a),noLock(c)))return {...clone(a),locked:a.locked||c.locked};
   if(old&&a.manual&&!c.manual&&equal(noLock(c),noLock(old)))return clone(a);
   if(old&&c.manual&&!a.manual&&equal(noLock(a),noLock(old)))return clone(c);
   // Locking a calculated time is a clock effect, not a meal fact or
   // manual change. When one side only locks the common estimate and
   // the other recalculates it, keep that recalculation with its own lock.
   if(old&&!linked.has(a.id)&&calculated(old)&&calculated(a)&&calculated(c)&&equal(metadata(old),metadata(a))&&equal(metadata(a),metadata(c))){
    if(!old.locked&&a.locked&&equal(noLock(a),noLock(old)))return clone(c);
    if(!old.locked&&c.locked&&equal(noLock(c),noLock(old)))return clone(a);
   }
   // Prediction is calculated on render, not a meal fact. Two unlinked
   // estimates for the same template need not block actual data, even
   // if one crossed its auto-lock boundary on a different device.
   if(!linked.has(a.id)&&derived(a)&&derived(c)&&equal(metadata(a),metadata(c))){
    if(old&&equal(a,old))return clone(c);if(old&&equal(c,old))return clone(a);
    return clone(a.ts===null?c:c.ts===null?a:a.ts<=c.ts?a:c);
   }
  }
  return chooseRecord(path,a,c,old,h,choices,conflicts);
 };
 const arr=(path,a,c,old,id='id')=>mergeArray(path,a,c,old,hasBase,pick,id);
 const sleepResult=mergeSharedSleep(l.sleep,r.sleep,b?.sleep??null,choices,{automatic,resolutions,settingsPreference});conflicts.push(...sleepResult.conflicts);
 const candidate={version:1,meals:{version:1,foods:arr('foods',l.meals.foods,r.meals.foods,b?.meals.foods),entries:arr('meals',l.meals.entries,r.meals.entries,b?.meals.entries),templates:Object.fromEntries(Object.keys(l.meals.templates).map(k=>[k,pick('meal-template/'+k,l.meals.templates[k],r.meals.templates[k],b?.meals.templates[k])]))},
 week:{version:1,favorites:arr('favorites',l.week.favorites,r.week.favorites,b?.week.favorites),shopping:arr('shopping',l.week.shopping,r.week.shopping,b?.week.shopping,'week')},
 observations:{version:1,records:arr('observations',l.observations.records,r.observations.records,b?.observations.records)},introductions:{version:1,records:arr('introductions',l.introductions.records,r.introductions.records,b?.introductions.records)},
 schedule:{version:1,templates:arr('schedule-template',l.schedule.templates,r.schedule.templates,b?.schedule.templates),instances:arr('schedule-instance',l.schedule.instances,r.schedule.instances,b?.schedule.instances)},
 // Rotation, custom activities and legacy sleep are coupled state machines: do not split them.
 rotation:pick('rotation',l.rotation,r.rotation,b?.rotation),activities:pick('activities',l.activities,r.activities,b?.activities),
 sleep:sleepResult.sleep};
 if(conflicts.length)return {status:'conflict',conflicts,bundle:null};
 try{return {status:'ready',conflicts:[],bundle:validateBundle(candidate),...(resolutions.length?{resolutions}:{})}}catch(err){return {status:'invalid-merge',conflicts:[],bundle:null,reason:err.message}}
}
// Explicit local apply only after user backup + confirmed preview. Compare exact originally read
// raw keys, avoid touching demo/legacy sync/reminder, and roll back only our own values.
export function applyBundleLocal(storage,bundle,{guard,backupConfirmed=false,allowSleep=false,allowPausedLegacy=false,trustedSleepBase=null,skipUnchanged=false}={}){
 if(!backupConfirmed||!isObject(guard))throw Error('Сначала сохраните резервную копию и подтвердите предварительный просмотр.');
 const b=validateBundle(bundle,{strict:true});if(b.sleep!==null&&(!allowSleep||!allowPausedLegacy&&legacySleepSyncActive(storage)))throw Error('Синхронизация сна требует отдельного безопасного отключения прежней записи.');
 const changes=[];
 for(const k of fields){if(k==='sleep'&&b.sleep===null)continue;if(!own(guard,k))throw Error('Нет проверенной локальной версии раздела '+k);const key=PERSONAL_KEYS[k],old=guard[k];if(storage.getItem(key)!==old)throw Error('Локальные записи изменились. Обновите предварительный просмотр.');
 let value=clone(b[k]);if(k!=='sleep'&&skipUnchanged&&old!==null&&equal(JSON.parse(old),value))continue;if(k==='sleep'&&old!==null){const prior=JSON.parse(old);if(skipUnchanged&&equal(validateSharedSleep(prior),b.sleep))continue;if(prior?.S?.remind)value.S.remind=prior.S.remind;const check=mergeSharedSleep({...validateSharedSleep(prior),S:b.sleep.S},b.sleep,trustedSleepBase===null?null:{...validateSharedSleep(trustedSleepBase),S:b.sleep.S});if(check.conflicts.length||!equal(check.sleep.ST,b.sleep.ST)||!equal(check.sleep.AR,[...b.sleep.AR].sort((a,b)=>b.ev[0]-a.ev[0])))throw Error('Общая копия сна не сохраняет все локальные факты. Перенос остановлен.');const ck='rezhim-sleep-pre-family-v1-'+globalThis.crypto.randomUUID();changes.push({k:'checkpoint',key:ck,old:null,value:old})}
 changes.push({k,key,old,value:JSON.stringify(value)})}
 const oldEpoch=storage.getItem(FAMILY_EPOCH_KEY),newEpoch=globalThis.crypto.randomUUID(),pendingEpoch='pending:'+newEpoch;
 changes.unshift({k:'epoch',key:FAMILY_EPOCH_KEY,old:oldEpoch,value:pendingEpoch});changes.push({k:'epoch',key:FAMILY_EPOCH_KEY,old:pendingEpoch,value:newEpoch});
 const written=[];
 try{for(const c of changes){if(c.k==='sleep'&&!allowPausedLegacy&&legacySleepSyncActive(storage))throw Error('legacy-sleep-active');if(storage.getItem(c.key)!==c.old)throw Error('local-changed');storage.setItem(c.key,c.value);written.push(c)}}
 catch(err){let incomplete=false;for(const c of written.reverse()){try{if(storage.getItem(c.key)!==c.value){incomplete=true;continue}if(c.old===null)storage.removeItem(c.key);else storage.setItem(c.key,c.old)}catch{incomplete=true}}
 throw Error(incomplete?'Не удалось полностью отменить перенос. Сохраните резервную копию и не закрывайте страницу.':'Перенос отменён. Исходные данные сохранены.')}
 return {ok:true};
}
