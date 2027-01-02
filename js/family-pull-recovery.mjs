// Pull-only recovery for a verified family member on a truly blank device.
// No network write/commit API is used. Never turn partial/missing data into
// a new server version; preserve any existing local evidence for review.
import {PERSONAL_KEYS,emptyBundle,capturePersonalBundle,encodeBundle,decodeBundle,validateBundle,canonicalJson,applyBundleLocal,mergeBundles} from './family-bundle.mjs?v=23';
import {fingerprintLocalContext} from './family-firestore-adapter.mjs?v=23';
const BASE='rezhim-family-base-v1',AUTO='rezhim-family-auto-v1',PENDING='rezhim-family-pending-v1',RECOVERY='rezhim-family-pull-recovery-v1';
const DEFAULT_SLEEP={S:{win:[150,180,210],nap:[90,90],custom:false},ST:{events:[],over:{},nw:[],qw:[],nl:[]},AR:[]};
const DEFAULT_REMIND={on:false,lead:15,name:''};
const sameIdentity=(a,b)=>a?.uid===b?.uid&&a?.familyId===b?.familyId&&a?.role===b?.role;
const equal=(a,b)=>canonicalJson(a)===canonicalJson(b);
const has=(storage,k)=>storage.getItem(k)!==null;
const exactStore=(storage,k,v)=>{const raw=JSON.stringify(v);storage.setItem(k,raw);if(storage.getItem(k)!==raw)throw Error('recovery-backup-not-confirmed');return raw};
const localMatches=(storage,guard)=>Object.entries(guard).every(([k,v])=>storage.getItem(PERSONAL_KEYS[k])===v);
const block=reason=>({status:'blocked',reason});
export function localEvidence(storage,{allowVerifiedBase=false,ignoreCheckpoint=null}={}){
 // Known keys protect all current app versions. Enumeration also catches
 // immutable timestamp/hash-suffixed checkpoints, without reading their content.
 if((!allowVerifiedBase&&has(storage,BASE))||[PENDING,RECOVERY,'rezhim-sleep-recovery-v1','rezhim-family-auto-backup-v1','rezhim-sleep-pre-restore-v1','rezhim-sleep-damaged-v1','rezhim-malysha-sync-v1'].some(k=>has(storage,k)))return true;
 const epoch=storage.getItem('rezhim-family-local-epoch-v1');if(epoch!==null&&(!allowVerifiedBase||epoch.startsWith('pending:')))return true;
 if(typeof storage.key==='function'&&Number.isInteger(storage.length)){
  for(let i=0;i<storage.length;i++){
   const k=storage.key(i);if(typeof k!=='string'||k===ignoreCheckpoint)continue;
   if(allowVerifiedBase&&[BASE,'rezhim-family-local-epoch-v1'].includes(k))continue;
   if(/^(?:rezhim-family-(?:auto-backup|auto-recovery|auto-resolved|auto-rebase|legacy-recovery|bootstrap-backup|pull-recovery|pending|base|local-epoch)|rezhim-sleep-(?:recovery|pre-family|pre-restore|damaged)|rezhim-journal-(?:pending|outbox|base|history|projection|migration))/.test(k))return true;
  }
 }
 return false;
}
// Invoke before any ordinary merge/upload. Never substitute factory defaults
// for a canonical section with previously confirmed non-default facts.
export function missingCanonicalSections(storage,{identity}={}){
 try{
  const raw=storage.getItem(BASE);if(raw===null)return {status:'no-base',sections:[]};
  const prior=JSON.parse(raw);if(prior?.version!==1||!sameIdentity(prior,identity)||!Number.isSafeInteger(prior.revision)||prior.revision<1)return {status:'blocked',sections:[]};
  const base=decodeBundle(prior.payload),defaults=emptyBundle(),sections=[];
  for(const [k,key] of Object.entries(PERSONAL_KEYS)){
   const factory=k==='sleep'?DEFAULT_SLEEP:defaults[k],before=base[k];
   if(before===null||equal(before,factory))continue;
   const record=storage.getItem(key);
   if(record===null){sections.push(k);continue}
   // A valid default-shaped reset with a previous real history is also
   // suspicious. Legitimate edits not equal to whole factory defaults
   // remain unaffected.
   try{const x=JSON.parse(record);if(k==='sleep'?x?.ST?.events?.length===0&&x?.AR?.length===0&&x?.S?.custom===false:equal(x,factory))sections.push(k)}catch{return {status:'blocked',sections:[k]}}
  }
  return {status:sections.length?'missing':'ok',sections};
 }catch{return {status:'blocked',sections:[]}}
}
function safeBlank(storage,identity,ignoreCheckpoint=null){
 if(!identity||!['owner','owner-device','member'].includes(identity.role)||typeof identity.uid!=='string'||typeof identity.familyId!=='string')return block('verified-family-required');
 const priorRaw=storage.getItem(BASE),partial=priorRaw!==null;
 if(localEvidence(storage,{allowVerifiedBase:partial,ignoreCheckpoint}))return block('local-history-evidence-present');
 const opt=storage.getItem(AUTO);
 if(opt!==null){let x;try{x=JSON.parse(opt)}catch{return block('local-auto-setting-invalid')}if(x?.version!==1||!sameIdentity(x,identity)||x.enabled===false)return block('different-family-or-optout')}
 const local=capturePersonalBundle(storage,{includeSleep:true,allowPausedLegacy:false}),defaults=emptyBundle();
 if(partial){
  const prior=JSON.parse(priorRaw),missing=missingCanonicalSections(storage,{identity});
  if(missing.status!=='missing')return block('not-an-unambiguous-missing-section');
  const base=decodeBundle(prior.payload);
  // All surviving sections must be exact last-confirmed local values.
  // Factory defaults in proven-missing sections are treated as absent,
  // never as edits/deletions.
  for(const k of Object.keys(PERSONAL_KEYS)){
   if(!missing.sections.includes(k)&&!equal(local.bundle[k],base[k]))return block('surviving-local-facts-differ');
   if(k==='sleep'&&missing.sections.includes(k)&&local.guard.sleep!==null){
    const original=JSON.parse(local.guard.sleep);
    if(!equal(local.bundle.sleep,DEFAULT_SLEEP)||original.S?.remind!==undefined&&!equal(original.S.remind,DEFAULT_REMIND))return block('local-sleep-preference-present');
   }
  }
  return {status:'eligible',local,prior,priorRaw,base,missing:missing.sections};
 }
 for(const k of Object.keys(PERSONAL_KEYS)){
  const raw=local.guard[k];if(raw===null)continue;
  if(k==='sleep'){
   if(!equal(local.bundle.sleep,DEFAULT_SLEEP))return block('local-sleep-history-or-preference-present');
   const original=JSON.parse(raw);
   if(original.S?.remind!==undefined&&!equal(original.S.remind,DEFAULT_REMIND))return block('local-reminder-preference-present');
  }else if(!equal(local.bundle[k],defaults[k]))return block('local-diary-or-preference-present');
 }
 return {status:'eligible',local};
}
function resumableCheckpoint(storage,identity){
 if(!identity||has(storage,PENDING)||typeof storage.key!=='function'||!Number.isInteger(storage.length))return null;
 const opt=storage.getItem(AUTO);if(opt!==null){const x=JSON.parse(opt);if(x?.version!==1||!sameIdentity(x,identity)||x.enabled===false)return null}
 const priorRaw=storage.getItem(BASE);
 if(priorRaw!==null){const prior=JSON.parse(priorRaw);if(prior?.version!==1||!sameIdentity(prior,identity)||!Number.isSafeInteger(prior.revision)||prior.revision<1)return null;decodeBundle(prior.payload)}
 const local=capturePersonalBundle(storage,{includeSleep:true,allowPausedLegacy:false}),encoded=encodeBundle(local.bundle),candidates=[];
 for(let i=0;i<storage.length;i++){
  const key=storage.key(i);if(typeof key!=='string'||!key.startsWith(RECOVERY+'-'))continue;
  const raw=storage.getItem(key),cp=JSON.parse(raw);
  if(cp?.version!==1||!sameIdentity(identity,cp.identity)||!Number.isSafeInteger(cp.revision)||cp.revision<1||typeof cp.remote!=='string'||typeof cp.local!=='string'||!cp.guard)continue;
  const previous=priorRaw===cp.prior,already=priorRaw!==null&&(()=>{try{const x=JSON.parse(priorRaw);return sameIdentity(x,identity)&&x.revision===cp.revision&&x.payload===cp.remote}catch{return false}})();
  if(!previous&&!already)continue;
  // Completed recovery already has both local markers. Its preserved checkpoint is audit history, not unfinished work.
  if(already&&opt!==null)continue;
  if(encoded===cp.remote){candidates.push({key,raw,cp,alreadyApplied:true,local});continue}
  if(!previous||encoded!==cp.local||!localMatches(storage,cp.guard))continue;
  const blank=safeBlank(storage,identity,key);if(blank.status==='eligible')candidates.push({key,raw,cp,alreadyApplied:false,local});
 }
 return candidates.length===1?candidates[0]:null;
}
export function canPullConfirmedRemote(storage,{identity}={}){try{const x=safeBlank(storage,identity);if(x.status==='eligible')return {status:x.status,reason:null};if(resumableCheckpoint(storage,identity))return {status:'eligible',reason:'resume-confirmed-pull'};return {status:x.status,reason:x.reason??null}}catch{return block('local-storage-unreadable-or-invalid')}}
export async function pullConfirmedRemote({adapter,identity,storage,withLock,autoReady=()=>true,now=()=>Date.now()}){
 if(typeof withLock!=='function'||typeof adapter?.verifiedIdentity!=='function'||typeof adapter?.read!=='function')return block('recovery-unavailable');
 return withLock(async()=>{
  let original,resume=null;try{
   original=safeBlank(storage,identity);
   if(original.status!=='eligible'){
    resume=resumableCheckpoint(storage,identity);
    if(!resume)return original;
    if(resume.key!==RECOVERY+'-'+await fingerprintLocalContext(resume.raw))return block('recovery-checkpoint-conflict');
    if(!resume.alreadyApplied)original=safeBlank(storage,identity,resume.key);
   }
  }catch{return block('local-storage-unreadable-or-invalid')}
  if(original.status!=='eligible'&&!resume?.alreadyApplied)return original;
  if(!sameIdentity(await adapter.verifiedIdentity(),identity))return block('different-family');
  const remote=await adapter.read(identity);
  if(!remote?.bundle||!remote.bundle.sleep||!Number.isSafeInteger(remote.revision)||remote.revision<=0)return block('no-confirmed-family-copy');
  const incoming=validateBundle(remote.bundle,{strict:true}),payload=encodeBundle(incoming);
  if(!incoming.sleep.ST.events.length&&!incoming.sleep.AR.length)return block('confirmed-copy-has-no-sleep-history');
  if(resume&&(remote.revision!==resume.cp.revision||payload!==resume.cp.remote))return {status:'deferred',reason:'confirmed-family-copy-changed'};
  if(original.prior){
   if(remote.revision<original.prior.revision||remote.revision===original.prior.revision&&payload!==original.prior.payload)return block('confirmed-copy-older-or-inconsistent');
   // The existing archive validator enforces retained facts and the one
   // exact morning-undo exception; no lossy remote replacement allowed.
   const proof=mergeBundles({local:original.base,remote:incoming,base:original.base});
   if(proof.status!=='ready'||encodeBundle(proof.bundle)!==payload)return block('confirmed-copy-does-not-cover-prior-history');
  }
  if(!autoReady())return {status:'deferred',reason:'local-editor-open'};
  if(!sameIdentity(await adapter.verifiedIdentity(),identity))return block('different-family');
  // A second authoritative read closes the compare/apply race. The helper
  // is deliberately read-only on the backend, including when revision moves.
  const latest=await adapter.read(identity);
  if(latest.revision!==remote.revision||!latest.bundle||encodeBundle(latest.bundle)!==payload)return {status:'deferred',reason:'confirmed-family-copy-changed'};
  if(!sameIdentity(await adapter.verifiedIdentity(),identity))return block('different-family');
  if(resume?.alreadyApplied){
   // Previous pull stopped after writing exact records but before the common
   // base marker. Do not rewrite any personal key; merely finish the verified
   // local markers while preserving the original checkpoint.
   try{
    if(has(storage,PENDING)||!localMatches(storage,resume.local.guard)||storage.getItem(resume.key)!==resume.raw||encodeBundle(capturePersonalBundle(storage,{includeSleep:true,allowPausedLegacy:false}).bundle)!==payload||!autoReady())return {status:'deferred',reason:'local-context-changed'};
    const opt=storage.getItem(AUTO);if(opt!==null){const x=JSON.parse(opt);if(x?.version!==1||!sameIdentity(x,identity)||x.enabled===false)return block('different-family-or-optout')}const baseNow=storage.getItem(BASE);if(baseNow!==null){const x=JSON.parse(baseNow);if(x?.version!==1||!sameIdentity(x,identity)||!Number.isSafeInteger(x.revision)||x.revision>remote.revision||x.revision===remote.revision&&x.payload!==payload)return block('different-family-or-base-changed')}
    exactStore(storage,BASE,{version:1,...identity,revision:remote.revision,payload,savedAt:Math.max(1,Math.trunc(now()))});exactStore(storage,AUTO,{version:1,...identity});
    return {status:'hydrated',revision:remote.revision,reason:'confirmed-family-copy-restored'};
   }catch{return block('local-recovery-storage-failure')}
  }
  let fresh;try{fresh=safeBlank(storage,identity,resume?.key??null)}catch{return block('local-storage-unreadable-or-invalid')}
  if(fresh.status!=='eligible'||fresh.priorRaw!==original.priorRaw||!localMatches(storage,original.local.guard)||!autoReady())return {status:'deferred',reason:'local-context-changed'};
  const checkpoint={version:1,identity:{uid:identity.uid,familyId:identity.familyId,role:identity.role},revision:remote.revision,local:encodeBundle(original.local.bundle),guard:original.local.guard,prior:original.priorRaw??null,remote:payload};
  const key=RECOVERY+'-'+await fingerprintLocalContext(JSON.stringify(checkpoint));
  if(!localMatches(storage,original.local.guard)||localEvidence(storage,{allowVerifiedBase:!!original.prior,ignoreCheckpoint:resume?.key??null})||!autoReady())return {status:'deferred',reason:'local-context-changed'};
  try{
   const previous=storage.getItem(key);if(previous!==null&&previous!==JSON.stringify(checkpoint))return block('recovery-checkpoint-conflict');
   if(previous===null)exactStore(storage,key,checkpoint);
   applyBundleLocal(storage,incoming,{guard:original.local.guard,backupConfirmed:true,allowSleep:true,allowPausedLegacy:false,trustedSleepBase:original.missing?.includes('sleep')?null:original.base?.sleep??null});
   const saved=capturePersonalBundle(storage,{includeSleep:true,allowPausedLegacy:false});if(encodeBundle(saved.bundle)!==payload)return block('local-recovery-not-confirmed');
   // Both markers are local. If quota prevents them, recovered facts and
   // exact checkpoint remain intact; never claim automatic sync is active.
   exactStore(storage,BASE,{version:1,...identity,revision:remote.revision,payload,savedAt:Math.max(1,Math.trunc(now()))});
   exactStore(storage,AUTO,{version:1,...identity});
   return {status:'hydrated',revision:remote.revision,reason:'confirmed-family-copy-restored'};
  }catch{return block('local-recovery-storage-failure')}
 });
}
