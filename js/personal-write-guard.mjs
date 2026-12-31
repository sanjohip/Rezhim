// Per-document optimistic baseline: stale editors cannot silently overwrite newer data.
export const FAMILY_EPOCH_KEY='rezhim-family-local-epoch-v1';
export const EDITOR_KEYS=Object.freeze(['rezhim-meals-v1','rezhim-meals-week-v1','rezhim-observations-v1','rezhim-meals-rotation-v1','rezhim-introductions-v1','rezhim-meal-schedule-v1','rezhim-custom-activities-v1']);
const guardedKeys=new Set(EDITOR_KEYS);
export const PERSONAL_WRITE_LOCK='rezhim-family-operation-v1';
let held=0;
export const hasPersonalWriteLock=()=>typeof globalThis.navigator?.locks?.request==='function';
export function withEditorWriteLock(fn){if(!hasPersonalWriteLock()||held>0){try{return Promise.resolve(fn())}catch(e){return Promise.reject(e)}}return navigator.locks.request(PERSONAL_WRITE_LOCK,{mode:'exclusive'},()=>{held++;try{return fn()}finally{held--}})}
export function createPersonalWriteGuard(storage,{assertLocked=()=>{}}={}){
 if(!storage)return storage;
 const base=new Map(),unread=new Set();let epoch=null,epochUnread=false;
 try{epoch=storage.getItem(FAMILY_EPOCH_KEY)}catch{epochUnread=true}
 for(const k of EDITOR_KEYS)try{base.set(k,storage.getItem(k))}catch{unread.add(k)}
 const staleError=()=>Object.assign(Error('Локальные записи изменились в другом окне. Скачайте несохранённую копию и обновите страницу.'),{code:'local-stale'});
 function epochMatches(){return !epochUnread&&!String(epoch).startsWith('pending:')&&storage.getItem(FAMILY_EPOCH_KEY)===epoch}
 function check(k){if(guardedKeys.has(k)&&(!epochMatches()||unread.has(k)||storage.getItem(k)!==base.get(k)))throw staleError()}
 function update(k,value,remove=false){const prev=guardedKeys.has(k)?base.get(k):null;if(guardedKeys.has(k))assertLocked();check(k);if(remove)storage.removeItem(k);else storage.setItem(k,value);if(guardedKeys.has(k)){const expected=remove?null:String(value);if(storage.getItem(k)!==expected)throw staleError();base.set(k,expected);if(prev!==expected&&typeof globalThis.dispatchEvent==='function')try{globalThis.dispatchEvent(new Event('rezhim-personal-saved'))}catch{}}}
 return Object.freeze({getItem:k=>storage.getItem(k),setItem:(k,v)=>update(k,v),removeItem:k=>update(k,null,true),isStale(k){try{if(k!==undefined){check(k);return false}return !epochMatches()||EDITOR_KEYS.some(x=>unread.has(x)||storage.getItem(x)!==base.get(x))}catch{return true}},assertCurrent(keys=EDITOR_KEYS){for(const k of keys)check(k)},accept(k){if(!guardedKeys.has(k)||!epochMatches())return false;try{base.set(k,storage.getItem(k));unread.delete(k);return true}catch{return false}}})
}
let instance;export function personalStorage(){if(instance)return instance;try{instance=createPersonalWriteGuard(globalThis.localStorage,{assertLocked:()=>{if(hasPersonalWriteLock()&&!held)throw Error('Локальная запись требует безопасной блокировки.')}})}catch{}return instance}
