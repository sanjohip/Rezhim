/** Local family logs; stages are user-defined labels, not medical portions or advice. */
import {uid,localDate,isDate} from './model.mjs';
export const INTRO_VERSION=1;
export const INTRO_KEYS=Object.freeze({personal:'rezhim-introductions-v1',demo:'rezhim-introductions-demo-v1'});
export const INTRO_STAGES=Object.freeze({1:'Проба',2:'Немного больше',3:'Обычная порция'});
export const INTRO_REACTIONS=Object.freeze({none:'Не замечено',unsure:'Не уверены',observed:'Заметили реакцию'});
const safeId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
const bounded=(x,n)=>typeof x==='string'&&x.length<=n;
const stageNo=x=>Number.isInteger(x)&&x>=1&&x<=3;
const open=r=>['active','paused'].includes(r.status);
const checkMode=mode=>{if(!Object.hasOwn(INTRO_KEYS,mode))throw Error('Неизвестный режим дневника.');return mode};
export function emptyIntroductions(){return {version:INTRO_VERSION,records:[]}}
function entry(e){
 if(!e||!stageNo(e.stage)||!isDate(e.date)||!bounded(e.quantity,300)||!e.quantity.trim()||!Object.hasOwn(INTRO_REACTIONS,e.reaction)||!bounded(e.notes,2000))throw Error('Некорректная запись этапа.');
 return {stage:e.stage,date:e.date,quantity:e.quantity,reaction:e.reaction,notes:e.notes}
}
function record(r){
 if(!r||!safeId(r.id)||!safeId(r.foodId)||!bounded(r.foodName,100)||!r.foodName.trim()||!isDate(r.startedOn)||!stageNo(r.stage)||!['active','paused','cancelled','completed'].includes(r.status)||!['entry','next','final','paused','closed'].includes(r.phase)||!Array.isArray(r.entries)||r.entries.length>300)throw Error('Некорректная запись ввода продукта.');
 const entries=r.entries.map(entry);let prev;
 for(const e of entries){if(e.date<r.startedOn||!prev&&e.stage!==1||prev&&(e.date<=prev.date||e.stage!==prev.stage+(prev.reaction==='none'?1:0)))throw Error('Нарушена последовательность этапов или дат.');prev=e}
 const last=entries.at(-1),latest=last?.stage||1;
 // A record can wait for an explicit next confirmation, or wait for a fresh dated entry.
 let states;
 if(!last)states=[['active','entry',1],['cancelled','closed',1]];
 else if(last.reaction!=='none')states=[['paused','paused',latest],['active','entry',latest],['cancelled','closed',latest]];
 else if(latest<3)states=[['active','next',latest],['active','entry',latest+1],['cancelled','closed',latest],['cancelled','closed',latest+1]];
 else states=[['active','final',3],['completed','closed',3],['cancelled','closed',3]];
 if(!states.some(([status,phase,stage])=>r.status===status&&r.phase===phase&&r.stage===stage))throw Error('Некорректное состояние этапов.');
 return {id:r.id,foodId:r.foodId,foodName:r.foodName,startedOn:r.startedOn,stage:r.stage,status:r.status,phase:r.phase,entries}
}
export function validateIntroductions(data){
 if(!data||data.version!==INTRO_VERSION||!Array.isArray(data.records)||data.records.length>2000)throw Error('Некорректный файл ввода продуктов.');
 const ids=new Set(),activeFoods=new Set(),days=new Set(),records=data.records.map(raw=>{const r=record(raw);if(ids.has(r.id)||open(r)&&activeFoods.has(r.foodId))throw Error('Дублирующаяся запись ввода продукта.');ids.add(r.id);if(open(r))activeFoods.add(r.foodId);for(const e of r.entries){const key=r.foodId+'|'+e.date;if(days.has(key))throw Error('Для продукта уже есть запись на эту дату.');days.add(key)}return r});
 return {version:INTRO_VERSION,records}
}
function update(data,id,fn){const out=validateIntroductions(data),r=out.records.find(r=>r.id===id);if(!r)throw Error('Запись ввода продукта не найдена.');fn(r);return validateIntroductions(out)}
export function startIntroduction(data,{foodId,foodName,id=uid(),date=localDate()}={}){
 const out=validateIntroductions(data);if(out.records.some(r=>r.id===id||r.foodId===foodId&&open(r)))throw Error('Для этого продукта уже есть незакрытая запись.');if(out.records.some(r=>r.foodId===foodId&&r.entries.some(e=>e.date>=date)))throw Error('Новая запись должна начаться позже предыдущих отметок этого продукта.');
 out.records.push({id,foodId,foodName,startedOn:date,stage:1,status:'active',phase:'entry',entries:[]});return validateIntroductions(out)
}
export function recordIntroduction(data,id,{date,quantity,reaction,notes=''}={}){return update(data,id,r=>{
 if(r.status!=='active'||r.phase!=='entry')throw Error('Сначала подтвердите доступный этап.');
 const e=entry({stage:r.stage,date,quantity,reaction,notes});const last=r.entries.at(-1);
 if(date<r.startedOn||last&&date<=last.date)throw Error('Дата должна быть позже предыдущей записи.');
 r.entries.push(e);if(reaction==='none')r.phase=r.stage===3?'final':'next';else{r.status='paused';r.phase='paused'}
 })}
export function confirmIntroductionNext(data,id){return update(data,id,r=>{
 if(r.status!=='active'||r.phase!=='next'||r.stage>=3||r.entries.at(-1)?.reaction!=='none')throw Error('Следующий этап ещё недоступен.');r.stage+=1;r.phase='entry';
 })}
export function resumeIntroduction(data,id){return update(data,id,r=>{
 if(r.status!=='paused'||r.phase!=='paused')throw Error('Запись не находится на паузе.');r.status='active';r.phase='entry';
 })}
export function cancelIntroduction(data,id){return update(data,id,r=>{if(!open(r))throw Error('Запись уже закрыта.');r.status='cancelled';r.phase='closed'})}
/** Caller must separately confirm that the actual catalog product remains eligible before atomic persistence. */
export function confirmIntroductionFinal(data,id){return update(data,id,r=>{
 if(r.status!=='active'||r.phase!=='final'||r.stage!==3||r.entries.at(-1)?.reaction!=='none'||![1,2,3].every(s=>r.entries.filter(e=>e.stage===s).at(-1)?.reaction==='none'))throw Error('Ввод продукта ещё не завершён.');r.status='completed';r.phase='closed';
 })}
export function backupIntroductions(data,mode){return {format:'rasporyadok-introductions',mode:checkMode(mode),data:validateIntroductions(data)}}
export function importIntroductions(payload,mode){checkMode(mode);if(!payload||payload.format!=='rasporyadok-introductions'||payload.mode!==mode)throw Error('Файл относится к другому режиму или формату.');return validateIntroductions(payload.data)}
export function loadIntroductions(storage,mode){const key=INTRO_KEYS[checkMode(mode)];try{const raw=storage.getItem(key);return {data:raw==null?emptyIntroductions():validateIntroductions(JSON.parse(raw)),error:''}}catch{return {data:emptyIntroductions(),error:'Не удалось прочитать записи ввода продукта. Исходные данные не изменены.'}}}
export function persistIntroductions(storage,mode,data){const valid=validateIntroductions(data),key=INTRO_KEYS[checkMode(mode)];try{storage.setItem(key,JSON.stringify(valid));return {ok:true,data:valid}}catch{return {ok:false,data:valid,error:'Не удалось сохранить записи ввода продукта. Предыдущие данные не изменены.'}}}
