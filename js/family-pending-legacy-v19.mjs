// Recover a historical durable queue without replaying its potentially stale payload.
// This helper is called only under the controller's exclusive personal-write lock.
import {capturePersonalBundle,encodeBundle,decodeBundle,mergeBundles,PERSONAL_KEYS} from './family-bundle.mjs?v=19';
import {mergeBundles as merge17} from './family-bundle-proof-v17.mjs';
import {mergeBundles as merge18} from './family-bundle-proof-v18.mjs';
import {fingerprintPayload} from './family-firestore-adapter.mjs?v=19';
const PENDING='rezhim-family-pending-v1',BASE='rezhim-family-base-v1',CP='rezhim-family-auto-backup-v1';
const same=(a,b)=>a?.uid===b?.uid&&a?.familyId===b?.familyId&&a?.role===b?.role;
const capture=storage=>capturePersonalBundle(storage,{includeSleep:true,allowPausedLegacy:true});
const matches=(storage,guard)=>Object.entries(guard).every(([k,v])=>storage.getItem(PERSONAL_KEYS[k])===v);
const block=reason=>({status:'blocked',reason});
const defer=()=>({status:'deferred',reason:'Записи изменились. Автоматически повторим проверку.'});
const ready=(merge,local,remote,base,payload)=>{try{const m=merge({local,remote,base});return m.status==='ready'&&encodeBundle(m.bundle)===payload}catch{return false}};
function guardMatchesPayload(guard,payload){try{if(!guard||Object.keys(guard).length!==Object.keys(PERSONAL_KEYS).length||Object.keys(PERSONAL_KEYS).some(k=>!Object.hasOwn(guard,k)||!(guard[k]===null||typeof guard[k]==='string')))return false;const fake={getItem:key=>{const k=Object.keys(PERSONAL_KEYS).find(k=>PERSONAL_KEYS[k]===key);return k?guard[k]:null}};return encodeBundle(capture(fake).bundle)===payload}catch{return false}}
export async function recoverLegacyPending({q,raw,prior,identity,adapter,storage,recheck}){
 if(!q||!raw||!prior||!same(q,identity)||!same(prior,identity)||!q.includeSleep||!prior.savedAt||prior.revision>q.baseRevision||typeof adapter.inspectPending!=='function')return block('Ожидающая отправка не подтверждена для этого семейного дневника. Исходная копия сохранена.');
 const priorRaw=storage.getItem(BASE),checkpointRaw=storage.getItem(CP);let cp=null,oldProof=null,base,queued,local;
 try{
  if(storage.getItem(PENDING)!==raw||JSON.stringify(JSON.parse(raw))!==JSON.stringify(q)||JSON.stringify(JSON.parse(priorRaw))!==JSON.stringify(prior))return defer();
  base=decodeBundle(prior.payload);queued=decodeBundle(q.payload);if(!base.sleep||!queued.sleep)return block('Ожидающая отправка не содержит подтверждённый архив сна. Исходная копия сохранена.');
  local=capture(storage);try{cp=JSON.parse(checkpointRaw)}catch{}
  if(cp&&cp.revision===q.baseRevision&&typeof cp.local==='string'&&typeof cp.remote==='string'&&guardMatchesPayload(cp.raw,cp.local)&&await fingerprintPayload(cp.local)===q.localFingerprint){
   const L=decodeBundle(cp.local),R=decodeBundle(cp.remote);
   if(cp.version===1&&(prior.revision!==q.baseRevision||cp.remote===prior.payload)&&ready(merge17,L,R,base,q.payload))oldProof={version:17,checkpoint:cp};
   if(cp.version===2&&same(identity,cp)&&cp.opId===q.opId&&typeof cp.attempted==='boolean'&&cp.base===prior.payload&&(prior.revision!==q.baseRevision||cp.remote===prior.payload)&&ready(merge18,L,R,base,q.payload))oldProof={version:18,checkpoint:cp};
  }
 }catch{return block('Не удалось подтвердить исходную ожидающую отправку. Локальные записи сохранены.');}
 if(cp?.version===2&&cp.opId===q.opId&&!oldProof)return block('Контрольная копия ожидающей отправки не подтверждена. Исходная копия сохранена.');
 // Manual or pre-version checkpoint may be recoverable only if current local
 // data is still byte-equivalent to the original and there were no explicit
 // choice-dependent changes. No latest-only guess is permitted on stale bases.
 const unchangedLocal=await fingerprintPayload(encodeBundle(local.bundle))===q.localFingerprint;
 if(!oldProof&&!unchangedLocal)return block('Ожидающая отправка относится к прежней копии. Новые локальные записи сохранены.');
 await recheck();
 const req={identity,baseRevision:q.baseRevision,bundle:queued,opId:q.opId};
 const receipt=await adapter.inspectPending(req),remote=await adapter.read(identity);
 if(!remote?.bundle||!Number.isSafeInteger(remote.revision)||remote.revision<q.baseRevision||remote.revision<prior.revision)return block('Не удалось подтвердить общую версию ожидающей отправки. Локальные записи сохранены.');
 const remotePayload=encodeBundle(remote.bundle);
 if(receipt.status==='committed'){
  if(oldProof?.version===18&&oldProof.checkpoint.attempted===false||receipt.revision!==q.baseRevision+1||remote.revision<receipt.revision||remote.revision===receipt.revision&&remotePayload!==q.payload)return block('Подтверждённая отправка не совпадает с общей версией. Исходные копии сохранены.');
 }else if(receipt.status==='missing'){
  if(remote.revision===q.baseRevision&&oldProof&&remotePayload!==oldProof.checkpoint.remote)return block('Общая версия изменилась без подтверждения. Исходные копии сохранены.');
 }else return block('Не удалось проверить результат ожидающей отправки. Исходные копии сохранены.');
 if(!oldProof){
  const originalRemote=prior.revision===q.baseRevision?base:remote.revision===q.baseRevision?remote.bundle:null;
  if(!originalRemote||prior.revision===q.baseRevision&&remote.revision===q.baseRevision&&remotePayload!==prior.payload||![mergeBundles,merge18,merge17].some(fn=>ready(fn,local.bundle,originalRemote,base,q.payload)))return block('Ожидающая отправка требует проверки: прежнее объединение не подтверждено. Исходные копии сохранены.');
 }
 // Verify that nothing changed while awaiting the server. Keep the prior common
 // base intact: in particular, a legacy receipt must not undo the local undo.
 await recheck();
 if(storage.getItem(PENDING)!==raw||storage.getItem(BASE)!==priorRaw||storage.getItem(CP)!==checkpointRaw||!matches(storage,local.guard))return defer();
 const backupKey='rezhim-family-legacy-recovery-v19-'+q.opId;
 const backup={version:1,proof:oldProof?.version??'exact-unchanged',pending:raw,checkpoint:checkpointRaw,prior:priorRaw,local:encodeBundle(local.bundle),guard:local.guard,remote:remotePayload,revision:remote.revision,receipt};
 try{
  // Do not overwrite any previous copy; use a unique new key if necessary.
  const key=storage.getItem(backupKey)===null?backupKey:backupKey+'-'+globalThis.crypto.randomUUID();
  const data=JSON.stringify(backup);storage.setItem(key,data);if(storage.getItem(key)!==data)return block('Не удалось подтвердить резервную копию ожидающей отправки. Записи не изменены.');
  if(storage.getItem(PENDING)!==raw||storage.getItem(BASE)!==priorRaw||storage.getItem(CP)!==checkpointRaw||!matches(storage,local.guard))return defer();
  storage.removeItem(PENDING);
  if(storage.getItem(PENDING)!==null)return block('Ожидающая отправка сохранена: не удалось завершить восстановление.');
 }catch{return block('Не удалось сохранить резервную копию ожидающей отправки. Записи не изменены.');}
 return {status:'released',reason:'Прежняя ожидающая отправка проверена; исходная копия сохранена. Пересчитываем синхронизацию из общей версии.'};
}
