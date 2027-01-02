// Recover a historical durable queue without replaying its potentially stale payload.
// This helper is called only under the controller's exclusive personal-write lock.
import {capturePersonalBundle,encodeBundle,decodeBundle,mergeBundles,PERSONAL_KEYS,canonicalJson} from './family-bundle.mjs?v=21';
import {mergeBundles as merge17} from './family-bundle-proof-v17.mjs';
import {mergeBundles as merge18} from './family-bundle-proof-v18.mjs';
import {fingerprintPayload,fingerprintLocalContext} from './family-firestore-adapter.mjs?v=21';
import {queueContained,queuedSleepContained,queuedSettingsOnlyContained} from './family-queue-subsumption.mjs?v=21';
const PENDING='rezhim-family-pending-v1',BASE='rezhim-family-base-v1',CP='rezhim-family-auto-backup-v1';
const same=(a,b)=>a?.uid===b?.uid&&a?.familyId===b?.familyId&&a?.role===b?.role;
const capture=storage=>capturePersonalBundle(storage,{includeSleep:true,allowPausedLegacy:true});
const matches=(storage,guard)=>Object.entries(guard).every(([k,v])=>storage.getItem(PERSONAL_KEYS[k])===v);
const block=reason=>({status:'blocked',reason});
const defer=()=>({status:'deferred',reason:'Записи изменились. Автоматически повторим проверку.'});
const ready=(merge,local,remote,base,payload)=>{try{const m=merge({local,remote,base});return m.status==='ready'&&encodeBundle(m.bundle)===payload}catch{return false}};
function guardMatchesPayload(guard,payload){try{if(!guard||Object.keys(guard).length!==Object.keys(PERSONAL_KEYS).length||Object.keys(PERSONAL_KEYS).some(k=>!Object.hasOwn(guard,k)||!(guard[k]===null||typeof guard[k]==='string')))return false;const fake={getItem:key=>{const k=Object.keys(PERSONAL_KEYS).find(k=>PERSONAL_KEYS[k]===key);return k?guard[k]:null}};return encodeBundle(capture(fake).bundle)===payload}catch{return false}}
// Only the confirmed family UI may display these values; the diagnostic
// summary and review token contain no raw identifiers or payload fields.
const eq=(a,b)=>a===undefined||b===undefined?a===b:canonicalJson(a)===canonicalJson(b);
function differences(queued,other,{conflict=false}={}){
 const out=[]; const walk=(path,values)=>{
  if(values.slice(1).every(v=>eq(values[0],v)))return;
  if(values.every(v=>v===undefined||Array.isArray(v))){
   const nonempty=values.flatMap(v=>v||[]),key=x=>x?.id??x?.week??(Array.isArray(x?.ev)?String(x.ev[0]):undefined);
   if(nonempty.length&&nonempty.every(x=>typeof key(x)==='string')){
    const maps=values.map(v=>new Map((v||[]).map(x=>[key(x),x]))),ids=[...new Set(maps.flatMap(m=>[...m.keys()]))].sort();
    for(const id of ids){const row=maps.map(m=>m.get(id));if(!row.slice(1).every(v=>eq(row[0],v)))out.push({path:path+'/'+id,queued:row[0]??null,...(conflict?{local:row[1]??null,remote:row[2]??null}:{fresh:row[1]??null})});}return;
   }
  }else if(values.every(v=>v===undefined||v!==null&&typeof v==='object'&&!Array.isArray(v))){
   const keys=[...new Set(values.flatMap(v=>Object.keys(v||{})))].sort();for(const k of keys)walk(path?path+'/'+k:k,values.map(v=>v?.[k]));return;
  }
  out.push({path,queued:values[0]??null,...(conflict?{local:values[1]??null,remote:values[2]??null}:{fresh:values[1]??null})});
 };walk('',[queued,...other]);return out;
}
export async function recoverLegacyPending({q,raw,prior,identity,adapter,storage,recheck,manualToken=null}){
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
 // With later local edits, old-payload provenance is not inferred. Fresh
 // exact equality/explicit review can still preserve all copies safely.
 await recheck();
 const req={identity,baseRevision:q.baseRevision,bundle:queued,opId:q.opId};
 const receipt=await adapter.inspectPending(req),remote=await adapter.read(identity);
 if(!remote?.bundle||!Number.isSafeInteger(remote.revision)||remote.revision<q.baseRevision||remote.revision<prior.revision)return block('Не удалось подтвердить общую версию ожидающей отправки. Локальные записи сохранены.');
 const remotePayload=encodeBundle(remote.bundle);
 if(prior.revision===remote.revision&&remotePayload!==prior.payload)return block('Общая версия изменилась без нового номера. Исходные копии сохранены.');
 if(receipt.status==='committed'){
  if(oldProof?.version===18&&oldProof.checkpoint.attempted===false||receipt.revision!==q.baseRevision+1||remote.revision<receipt.revision||remote.revision===receipt.revision&&remotePayload!==q.payload)return block('Подтверждённая отправка не совпадает с общей версией. Исходные копии сохранены.');
 }else if(receipt.status==='missing'){
  if(remote.revision===q.baseRevision&&oldProof&&remotePayload!==oldProof.checkpoint.remote)return block('Общая версия изменилась без подтверждения. Исходные копии сохранены.');
 }else return block('Не удалось проверить результат ожидающей отправки. Исходные копии сохранены.');
 const originalRemote=prior.revision===q.baseRevision?base:remote.revision===q.baseRevision?remote.bundle:null;
 const oldExact=unchangedLocal&&!!originalRemote&&[mergeBundles,merge18,merge17].some(fn=>ready(fn,local.bundle,originalRemote,base,q.payload));
 const localPayload=encodeBundle(local.bundle),fresh=mergeBundles({local:local.bundle,remote:remote.bundle,base,automatic:true});
 const freshReady=fresh.status==='ready',freshPayload=freshReady?encodeBundle(fresh.bundle):null;
 // A historical queued archive row must still exist in the new archive, or
 // be the exact verified morning-undo row moved back into the current day.
 // No manual button can release a queue containing unexplained sleep facts.
 const contextForProof=freshReady?{queued,fresh:fresh.bundle,base,local:local.bundle,remote:remote.bundle}:null;
 const settingsOnly=freshReady&&queuedSettingsOnlyContained(contextForProof);
 const policyUsed=!!fresh.resolutions?.length||settingsOnly;
 const sleepSafe=freshReady&&(queuedSleepContained(queued.sleep,fresh.bundle.sleep,base.sleep,local.bundle.sleep,remote.bundle.sleep)||settingsOnly);
 // New automatic policy must additionally prove every queued factual record
 // is retained (or equals the old base, as before). No historical proof may
 // bypass that gate when the new policy is used.
 const strictProof=sleepSafe&&queueContained({...contextForProof,allowOldSleepSettings:settingsOnly});
 const freshProof=sleepSafe?(policyUsed?(strictProof?'v21-facts-contained':null):(q.payload===freshPayload?'fresh-exact':q.payload===localPayload?'local-exact':q.payload===remotePayload?'remote-exact':strictProof?'strict-contained':null)):null;
 let recoveryProof=sleepSafe?(policyUsed?freshProof:(oldProof?.version??(oldExact?'exact-unchanged':freshProof))):null;
 // User confirmation is tied to exactly the compared snapshots and receipt.
 // If they changed between preview and click, never reuse that consent.
 if(!recoveryProof||manualToken!==null){
   const context={pending:raw,prior:priorRaw,checkpoint:checkpointRaw,local:localPayload,guard:local.guard,remote:remotePayload,revision:remote.revision,receipt};
   const token=await fingerprintLocalContext(JSON.stringify(context));
   await recheck();
   if(storage.getItem(PENDING)!==raw||storage.getItem(BASE)!==priorRaw||storage.getItem(CP)!==checkpointRaw||!matches(storage,local.guard))return defer();
   if(manualToken!==null&&manualToken===token&&sleepSafe)recoveryProof='manual-review';
   else{
    const diff=differences(queued,freshReady?[fresh.bundle]:[local.bundle,remote.bundle],{conflict:!freshReady});
    const code=!freshReady?(fresh.status==='invalid-merge'?'invalid-fresh-merge':'fresh-conflict'):!sleepSafe?'queued-sleep-unproved':!originalRemote?'historical-remote-missing':!unchangedLocal?'local-fingerprint-changed':'old-merge-unproved';
    const review={token,ready:sleepSafe,mergeReady:freshReady,remoteRevision:remote.revision,diagnostics:{code,queueUnique:diff.length>0,localFingerprintMatches:unchangedLocal,baseRevision:prior.revision,pendingRevision:q.baseRevision,remoteRevision:remote.revision,receipt:receipt.status,changedRecords:diff.length,mergeStatus:fresh.status},differences:diff,conflicts:freshReady?[]:fresh.conflicts.map(c=>({path:c.path,reason:c.reason}))};
    return {status:'review',reason:manualToken!==null?'Записи изменились или объединение невозможно. Проверьте обновлённое сравнение.':'Прежняя ожидающая отправка не подтверждена. Исходные копии сохранены; проверьте различия.',review,backup:{version:1,proof:'review-only',...context}};
   }
 }
 // Verify that nothing changed while awaiting the server. Keep the prior common
 // base intact: in particular, a legacy receipt must not undo the local undo.
 await recheck();
 if(storage.getItem(PENDING)!==raw||storage.getItem(BASE)!==priorRaw||storage.getItem(CP)!==checkpointRaw||!matches(storage,local.guard))return defer();
 const backupKey='rezhim-family-legacy-recovery-v19-'+q.opId;
 const backup={version:1,proof:recoveryProof,pending:raw,checkpoint:checkpointRaw,prior:priorRaw,local:encodeBundle(local.bundle),guard:local.guard,remote:remotePayload,revision:remote.revision,receipt,...(policyUsed?{resolved:freshPayload,resolutions:fresh.resolutions??[],queuedEarlierSettings:settingsOnly}:{})};
 try{
  // Do not overwrite any previous copy. An identical prior save may be
  // reused after interruption; a different context must retain its own copy.
  const data=JSON.stringify(backup),existing=storage.getItem(backupKey);
  const key=existing===null||existing===data?backupKey:backupKey+'-'+await fingerprintLocalContext(data);
  const old=storage.getItem(key);if(old!==null&&old!==data)return block('Не удалось подтвердить отдельную резервную копию. Записи не изменены.');
  if(old===null)storage.setItem(key,data);if(storage.getItem(key)!==data)return block('Не удалось подтвердить резервную копию ожидающей отправки. Записи не изменены.');
  if(storage.getItem(PENDING)!==raw||storage.getItem(BASE)!==priorRaw||storage.getItem(CP)!==checkpointRaw||!matches(storage,local.guard))return defer();
  storage.removeItem(PENDING);
  if(storage.getItem(PENDING)!==null)return block('Ожидающая отправка сохранена: не удалось завершить восстановление.');
 }catch{return policyUsed?{status:'deferred',reason:'Не удалось сохранить резервную копию ожидающей отправки. Записи не изменены; повторим проверку.'}:block('Не удалось сохранить резервную копию ожидающей отправки. Записи не изменены.');}
 return {status:'released',reason:'Прежняя ожидающая отправка проверена; исходная копия сохранена. Пересчитываем синхронизацию из общей версии.',...(recoveryProof==='manual-review'?{backup}:{})};
}
