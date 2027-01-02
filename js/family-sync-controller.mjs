import {missingCanonicalSections,canPullConfirmedRemote,pullConfirmedRemote,localEvidence} from './family-pull-recovery.mjs?v=23';
import {acquirePersonalLock,isTransientSyncError,isOfflineSyncError,errorCode,waitStage} from './family-network.mjs?v=23';
import {PERSONAL_WRITE_LOCK} from './personal-write-guard.mjs';
import {capturePersonalBundle,validateBundle,encodeBundle,decodeBundle,mergeBundles,bundleSummary,applyBundleLocal,PERSONAL_KEYS,emptyBundle} from './family-bundle.mjs?v=23';
import {fingerprintPayload,fingerprintLocalContext} from './family-firestore-adapter.mjs?v=23';
import {recoverLegacyPending} from './family-pending-legacy-v19.mjs?v=23';
export const FAMILY_AUTO_KEY='rezhim-family-auto-v1';
export const FAMILY_PENDING_KEY='rezhim-family-pending-v1',FAMILY_BASE_KEY='rezhim-family-base-v1';
const AUTO_CHECKPOINT='rezhim-family-auto-backup-v1';
const same=(a,b)=>a?.uid===b?.uid&&a?.familyId===b?.familyId&&a?.role===b?.role;
const canManage=role=>['owner','owner-device'].includes(role);
const own=(o,k)=>Object.hasOwn(o,k);
const safe=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const family=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{20,100}$/.test(x);
const validRev=x=>Number.isSafeInteger(x)&&x>=0;
const clone=x=>structuredClone(x);
function checkStored(raw,kind){
 if(raw===null)return null;
 const x=JSON.parse(raw),allowed=kind==='pending'?['version','uid','familyId','role','baseRevision','opId','payload','localFingerprint','includeSleep']:['version','uid','familyId','role','revision','payload',...(Object.hasOwn(x||{},'savedAt')?['savedAt']:[])];
 if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).length!==allowed.length||allowed.some(k=>!own(x,k))||x.version!==1||!safe(x.uid)||!family(x.familyId)||!['owner','member','owner-device'].includes(x.role))throw Error('Повреждены локальные настройки семейной синхронизации.');
 decodeBundle(x.payload);
 if(kind==='pending'&&(!validRev(x.baseRevision)||!family(x.opId)||!/^[0-9A-F]{64}$/.test(x.localFingerprint)||typeof x.includeSleep!=='boolean'))throw Error('Повреждена ожидающая отправка.');
 if(kind==='base'&&(!validRev(x.revision)||(Object.hasOwn(x,'savedAt')&&(!Number.isSafeInteger(x.savedAt)||x.savedAt<=0))))throw Error('Повреждена последняя общая версия.');
 return x;
}
function readLocal(storage,key,kind){return checkStored(storage.getItem(key),kind)}
// Local-only historical status. Never implies current access or automatic sync.
export function localFamilyStatus(storage){try{const base=readLocal(storage,FAMILY_BASE_KEY,'base');if(!base?.savedAt)return {kind:'local',savedAt:null};const {bundle}=capturePersonalBundle(storage,{includeSleep:base.payload&&decodeBundle(base.payload).sleep!==null,allowPausedLegacy:true});const changed=encodeBundle(bundle)!==base.payload||storage.getItem(FAMILY_PENDING_KEY)!==null;return {kind:changed?'dirty':'saved',savedAt:base.savedAt}}catch{return {kind:'local',savedAt:null}}}
function exactStore(storage,key,data){const encoded=JSON.stringify(data);storage.setItem(key,encoded);if(storage.getItem(key)!==encoded)throw Error('Не удалось подтвердить локальное сохранение.');return encoded}
// Immutable, exact, deduplicated local checkpoint. Never overwrite an
// earlier policy resolution; inability to persist blocks the action.
async function immutablePolicyBackup(storage,data){const encoded=JSON.stringify(data),key='rezhim-family-auto-resolved-v21-'+await fingerprintLocalContext(encoded),old=storage.getItem(key);if(old!==null&&old!==encoded)throw Error('Не удалось подтвердить отдельную резервную копию.');if(old===null)storage.setItem(key,encoded);if(storage.getItem(key)!==encoded)throw Error('Не удалось подтвердить резервную копию исходных записей.');return key}
function policyContext({identity,base,local,guard,remote,revision,result,resolutions}){return {version:1,identity:{uid:identity.uid,familyId:identity.familyId,role:identity.role},base,local,guard,remote,revision,result,resolutions}}
const withSleep=b=>({...b,sleep:null});
const ensureNoSleep=b=>{if(b?.sleep!==null&&b?.sleep!==undefined)throw Error('Сон хранится отдельно. Семейный дневник питания не принимает записи сна.');return b};
function backupShape(b){return {format:'rasporyadok-v6',version:6,mode:'personal',data:b.meals,week:b.week,observations:b.observations,rotation:b.rotation,introductions:b.introductions,schedule:b.schedule,activities:b.activities,...(b.sleep!==null?{sleep:b.sleep}:{})}}
function localStillMatches(storage,guard){return Object.entries(guard).every(([k,v])=>storage.getItem(PERSONAL_KEYS[k])===v)}
const defaultLock=fn=>acquirePersonalLock(PERSONAL_WRITE_LOCK,fn);
export function createFamilySyncController({adapter,storage,onChange=()=>{},onDataApplied=()=>{},makeId=()=>crypto.randomUUID(),withLock=defaultLock,sleepEnabled=false,sleepReady=()=>true,autoReady=()=>false,recoveryProtection=false}={}){
 if(!adapter||!storage)throw Error('Семейный адаптер не настроен.');
 let legacyReview=null,legacyBackup=null,legacyBlocked=false;
 let lastFailure=null, verifiedNoArchive=false;
 let identity=null,preview=null,backupGenerated=false,remoteBackupGenerated=false,pendingBackupRaw=null,busy=false,phase='signed-out',reason='',syncedRevision=null,managed=null,managementError='',managementReadGeneration=0,managementReading=false,autoRequested=null,autoOperation=false,lastSuccessfulAt=null;
 function publish(){const v=view();onChange(v);return v}
 function set(next,message=''){phase=next;reason=message;if(!['retry','offline','error'].includes(next))lastFailure=null;return publish()}
 function pending(){return readLocal(storage,FAMILY_PENDING_KEY,'pending')}
 function lastBase(){const b=readLocal(storage,FAMILY_BASE_KEY,'base');return b&&same(identity,b)?b:null}
 function autoEnabled(){try{const opt=JSON.parse(storage.getItem(FAMILY_AUTO_KEY)||'null');return sleepEnabled&&opt?.version===1&&same(identity,opt)&&opt.enabled!==false&&!!lastBase()}catch{return false}}
 function clearLegacyReview(){legacyReview=null;legacyBackup=null;legacyBlocked=false}
 function retryableLegacyReview(){return phase==='conflict'&&!!legacyReview&&legacyBlocked}
 function retryablePreview(){return phase==='preview'&&preview?.origin==='auto'&&!backupGenerated&&!remoteBackupGenerated&&!Object.keys(preview.choices).length}
 function view(){let p=null;try{const q=pending();p=q?{sameFamily:!!identity&&same(identity,q),...(identity&&same(identity,q)?{baseRevision:q.baseRevision}:{})}:null}catch{p={error:true}}
  return {phase,reason,busy,retryable:phase==='retry'||phase==='offline',failureStage:lastFailure?.stage??null,failureCode:lastFailure?.code??null,autoPreview:retryablePreview(),autoLegacyReview:retryableLegacyReview(),legacyBlocked:p?.sameFamily===true&&legacyBlocked,legacyReview:p?.sameFamily===true&&legacyReview?clone(legacyReview):null,role:identity?.role||null,syncedRevision,lastSuccessfulAt,autoEnabled:autoEnabled(),management:canManage(identity?.role)&&adapter.managementEnabled?{loaded:managed!==null,occupied:!!managed?.memberUid,maskedMember:managed?.memberUid?managed.memberUid.slice(0,3)+'•••'+managed.memberUid.slice(-4):null,invitesEnabled:adapter.invitesEnabled===true,invite:managed?.invite?{...managed.invite}:null,ownerDevicesEnabled:identity.role==='owner'&&adapter.ownerDevicesEnabled===true,ownerDevice:managed?.ownerDevice?clone(managed.ownerDevice):null,error:managementError}:null,pending:p,preview:preview?{status:preview.merge.status,reason:preview.merge.reason||'',conflicts:clone(preview.merge.conflicts),local:bundleSummary(preview.local.bundle),remote:preview.remote.bundle?bundleSummary(preview.remote.bundle):null,merged:preview.merge.bundle?bundleSummary(preview.merge.bundle):null,backupGenerated,remoteBackupGenerated,includeSleep:preview.includeSleep,remoteRevision:preview.remote.revision}:null}}
 // A server-confirmed denial or changed identity invalidates only this controller's
 // in-memory authorization and remote preview. Never erase the local diary, base,
 // durable pending operation, or any backup the parent has already downloaded.
 const denialCode=e=>String(e?.code||'').replace(/^firestore\//,'');
 const lostAccess=e=>['permission-denied','unauthenticated','not-a-member','family-disabled','sign-in-required','verified-google-required','owner-google-required','account-changed','account-or-family-changed','auth/user-token-expired','auth/user-disabled','auth/invalid-user-token','auth/user-not-found'].includes(denialCode(e));
 function clearAccess(){clearLegacyReview();lastSuccessfulAt=null;autoRequested=null;autoOperation=false;identity=null;preview=null;backupGenerated=false;remoteBackupGenerated=false;pendingBackupRaw=null;syncedRevision=null;managed=null;managementError='';managementReadGeneration++;managementReading=false}
 function stopAccess(err){clearAccess();return set('error',humanError(err))}
 async function run(fn,failPhase='error'){if(busy)return view();busy=true;publish();try{return await fn()}catch(err){lastFailure={code:err?.name==='QuotaExceededError'?'local-storage-quota':errorCode(err)||'local-error',stage:typeof err?.stage==='string'?err.stage:null};if(lostAccess(err))return stopAccess(err);if(isTransientSyncError(err))return set(isOfflineSyncError(err)?'offline':'retry',humanError(err));return set(failPhase,humanError(err))}finally{busy=false;publish()}}
 function humanError(e){const code=denialCode(e);if(e?.name==='QuotaExceededError')return 'Не удалось сохранить защитную копию: недостаточно места. Данные не удалены. Повторим автоматически.';return ({'sync-timeout':'Сервер не ответил вовремя. Записи сохранены, автоматически повторим проверку.','deadline-exceeded':'Сервер не ответил вовремя. Записи сохранены, автоматически повторим проверку.','lock-timeout':'Другое окно временно занято. Записи сохранены, автоматически повторим проверку.','lock-unavailable':'Браузер не поддерживает безопасную блокировку записи. Исходные данные сохранены.','server-unconfirmed':'Ждём подтверждения серверной версии. Записи сохранены.','commit-pending':'Ждём подтверждения предыдущей операции. Записи сохранены.','resource-exhausted':'Сервис временно ограничил запросы. Записи сохранены, повторим автоматически.','auth/too-many-requests':'Вход временно ограничен. Записи сохранены, повторим автоматически.','local-storage-quota':'Не удалось сохранить защитную копию. Записи не удалены, повторим проверку.','sign-in-required':'Войдите своей подтверждённой учётной записью.','verified-google-required':'Нужна подтверждённая учётная запись для этого проекта.','owner-google-required':'Владельцу необходимо войти через Google.','not-a-member':'Эта учётная запись пока не добавлена в семейный дневник.','family-disabled':'Семейный доступ отключён.','account-changed':'Учётная запись изменилась. Отправка остановлена.','account-or-family-changed':'Учётная запись или семья изменились.','production-unverified':'Серверная настройка ещё не подтверждена.','base-payload-mismatch':'Общая версия изменилась без нового номера. Исходные копии сохранены.','permission-denied':'Нет доступа к семейному дневнику. Свяжитесь с владельцем.','unauthenticated':'Вход не подтверждён. Проверьте учётную запись снова.','auth/user-token-expired':'Срок входа истёк. Проверьте учётную запись снова.','auth/user-disabled':'Учётная запись отключена.','auth/invalid-user-token':'Вход не подтверждён. Проверьте учётную запись снова.','auth/user-not-found':'Учётная запись недоступна.','owner-required':'Управление доступно только владельцу.','unavailable':'Нет связи с сервером. Локальные записи сохранены.'}[code]||(String(e?.message||'').includes('локальн')||String(e?.message||'').includes('дневник')||String(e?.message||'').includes('запис')||String(e?.message||'').includes('резерв')||String(e?.message||'').includes('перенос')||String(e?.message||'').includes('семей')?e.message:'Синхронизация не завершена. Локальные записи не удалены.'))}
 async function connect({interactive=false}={}){return run(async()=>{verifiedNoArchive=false;managementReadGeneration++;managementReading=false;clearLegacyReview();lastSuccessfulAt=null;preview=null;backupGenerated=false;remoteBackupGenerated=false;pendingBackupRaw=null;syncedRevision=null;managed=null;managementError='';identity=null;set('checking');identity=interactive?await adapter.signIn():await adapter.verifiedIdentity();
 // V17 sometimes removed opt-in during manual reconciliation. A verified,
 // previously saved same-family base permits the owner's requested migration;
 // a new/unverified device still needs the ordinary invitation/backup flow.
 const prior=lastBase();if(sleepEnabled&&prior?.savedAt&&decodeBundle(prior.payload).sleep!==null&&storage.getItem(FAMILY_AUTO_KEY)===null)exactStore(storage,FAMILY_AUTO_KEY,{version:1,...identity});
 const p=pending();if(p&&!same(identity,p))return set('pending-other-family','В этом браузере есть ожидающая отправка другой учётной записи. Она не будет отправлена.');if(p)return set('pending','Есть ожидающая отправка. Записи сохранены.');return set('signed-in','Вход и членство подтверждены. Сначала сравните записи.')})}
 async function recheck(){try{const next=await adapter.verifiedIdentity();if(!same(identity,next))throw Object.assign(Error('Учётная запись или семья изменилась. Отправка остановлена.'),{code:'account-or-family-changed'});return next}catch(err){if(lostAccess(err))stopAccess(err);throw err}}
 function rebuild(){const p=preview;if(!p.remote.bundle){if(sleepEnabled){const check=mergeBundles({local:p.local.bundle,remote:emptyBundle(),base:p.base,choices:p.choices});if(check.conflicts.some(c=>c.path.startsWith('sleep'))){p.merge={status:'conflict',conflicts:check.conflicts.filter(c=>c.path.startsWith('sleep')),bundle:null};return}}p.merge={status:'ready',bundle:clone(p.local.bundle),conflicts:[]};return}
 const b=p.base,l=p.local.bundle,r=p.remote.bundle;p.merge=mergeBundles({local:l,remote:r,base:b,choices:p.choices,automatic:p.origin==='auto'});
 }
 function checkSleep(){if(recoveryProtection&&sleepEnabled){const check=missingCanonicalSections(storage,{identity});if(check.status==='missing'||check.status==='blocked')throw Object.assign(Error('Локальные записи неполны. Отправка остановлена; сохранённые копии не изменены.'),{code:'local-recovery-required'})}if(sleepEnabled&&!sleepReady())throw Error('Локальные записи сна не подтверждены. Сначала восстановите или сохраните их и обновите страницу.')}
 async function prepare({includeSleep=sleepEnabled}={}){return run(async()=>{if(recoveryProtection&&sleepEnabled&&missingCanonicalSections(storage,{identity}).status==='no-base'&&localEvidence(storage))throw Error('Сохранены прежние копии. Автоматическая замена и отправка остановлены.');if(includeSleep&&!sleepEnabled)throw Error('Сон синхронизируется отдельно.');if(sleepEnabled&&!includeSleep)throw Error('Семейный дневник должен включать сон.');checkSleep();await recheck();if(pending())throw Error('Сначала завершите или отмените ожидающую отправку после резервной копии.');set('checking');const local=capturePersonalBundle(storage,{includeSleep,allowPausedLegacy:sleepEnabled}),remote=await adapter.read(identity),prior=lastBase();if(!sleepEnabled){ensureNoSleep(remote.bundle);if(prior)ensureNoSleep(decodeBundle(prior.payload));}if(prior&&prior.revision>remote.revision)throw Error('Семейная версия неожиданно устарела. Нужна проверка; отправка остановлена.');
 const freshDevice=Object.values(local.guard).every(v=>v===null);preview={local,remote,base:prior?decodeBundle(prior.payload):freshDevice?validateBundle(emptyBundle()):null,includeSleep,choices:Object.create(null),merge:null};backupGenerated=false;remoteBackupGenerated=false;rebuild();return set('preview','Проверьте различия и сохраните резервную копию перед переносом.')})}
 function choose(path,choice){if(busy||!preview||!preview.merge.conflicts.some(c=>c.path===path&&!c.unresolvedSleep)||!['local','remote'].includes(choice))return view();preview.origin='manual';preview.choices[path]=choice;rebuild();return publish()}
 function localBackup(){if(!preview)throw Error('Сначала подготовьте предварительный просмотр.');preview.origin='manual';backupGenerated=true;publish();return backupShape(preview.local.bundle)}
 function remoteBackup(){if(!preview?.remote.bundle)throw Error('Нет общей версии для резервной копии.');preview.origin='manual';remoteBackupGenerated=true;publish();return backupShape(preview.remote.bundle)}
 async function pendingBackup(){await recheck();const raw=storage.getItem(FAMILY_PENDING_KEY),p=checkStored(raw,'pending');if(!p||!same(identity,p))throw Error('Нет ожидающей отправки для подтверждённой учётной записи.');pendingBackupRaw=raw;return backupShape(decodeBundle(p.payload))}
 function checkPreview(){checkSleep();if(!preview||preview.merge.status!=='ready'||!backupGenerated||preview.remote.bundle&&!remoteBackupGenerated)throw Error('Сначала разрешите различия и сохраните обе резервные копии.');if(!localStillMatches(storage,preview.local.guard))throw Error('Локальные записи изменились. Обновите предварительный просмотр.')}
 async function applyAndRemember({remote,local,includeSleep,expectedPending=null}){
  await recheck();if(!localStillMatches(storage,local.guard)){if(autoOperation&&autoEnabled())return set('deferred','Записи изменились. Автоматически повторим проверку.');throw Error('Локальные записи изменились. Сохраните локальную копию и сравните версии снова.');}
  // Caller holds the exclusive cross-tab operation lock.
  await recheck();if(!localStillMatches(storage,local.guard)){if(autoOperation&&autoEnabled())return set('deferred','Записи изменились. Автоматически повторим проверку.');throw Error('Локальные записи изменились. Обновите предварительный просмотр.');}
  if(expectedPending!==null&&storage.getItem(FAMILY_PENDING_KEY)!==expectedPending)throw Error('Ожидающая отправка изменилась.');
   checkSleep();if(!sleepEnabled)ensureNoSleep(remote.bundle);const unchanged=encodeBundle(local.bundle)===encodeBundle(remote.bundle);if(autoOperation&&!unchanged&&!autoReady()){if(expectedPending===null&&autoEnabled())return set('deferred','Есть общие изменения. Сверка возобновится после закрытия редактора. Черновики сохранены.');throw Error('Локальные редакторы открыты. Сохраните изменения и выполните ручную сверку.');}if(!autoOperation||!unchanged)applyBundleLocal(storage,remote.bundle,{guard:local.guard,backupConfirmed:true,allowSleep:includeSleep,allowPausedLegacy:sleepEnabled,trustedSleepBase:lastBase()?decodeBundle(lastBase().payload).sleep:null,skipUnchanged:autoOperation});
   exactStore(storage,FAMILY_BASE_KEY,{version:1,...identity,revision:remote.revision,payload:encodeBundle(remote.bundle),savedAt:Date.now()});
   if(expectedPending!==null&&storage.getItem(FAMILY_PENDING_KEY)===expectedPending)storage.removeItem(FAMILY_PENDING_KEY)
  if(autoRequested!==null){try{if(autoRequested)exactStore(storage,FAMILY_AUTO_KEY,{version:1,uid:identity.uid,familyId:identity.familyId,role:identity.role});else exactStore(storage,FAMILY_AUTO_KEY,{version:1,...identity,enabled:false})}catch{}autoRequested=null}syncedRevision=remote.revision;lastSuccessfulAt=Date.now();preview=null;backupGenerated=false;remoteBackupGenerated=false;pendingBackupRaw=null;set('synced','Общая версия подтверждена сервером и сохранена локально.');if(!autoOperation||!unchanged)onDataApplied();return view()
 }
 async function confirm({backupConfirmed=false,enableAuto=null}={}){return run(()=>withLock(async()=>{if(!backupConfirmed)throw Error('Подтвердите резервную копию.');await recheck();if(pending())throw Error('Есть ожидающая отправка. Сначала завершите её.');checkPreview();autoRequested=sleepEnabled&&(enableAuto===true||autoEnabled());const p=preview,bundle=validateBundle(p.merge.bundle),payload=encodeBundle(bundle);
  if(p.remote.bundle&&payload===encodeBundle(p.remote.bundle)){
   const latest=await adapter.read(identity);if(latest.revision!==p.remote.revision||!latest.bundle||encodeBundle(latest.bundle)!==payload)throw Error('Общие записи изменились. Обновите предварительный просмотр.');
   return applyAndRemember({remote:latest,local:p.local,includeSleep:p.includeSleep})
  }
  if(pending())throw Error('Есть ожидающая отправка. Сначала завершите её.');
  const q={version:1,...identity,baseRevision:p.remote.revision,opId:makeId(),payload,localFingerprint:await fingerprintPayload(encodeBundle(p.local.bundle)),includeSleep:p.includeSleep};
  await recheck();checkPreview();if(pending())throw Error('Есть ожидающая отправка. Сначала завершите её.');const durable=exactStore(storage,FAMILY_PENDING_KEY,q);return sendPending(q,durable,p.local)
 }))}
 async function setAuto(enabled,{confirmed=false}={}){return run(async()=>{await recheck();if(enabled&&(!sleepEnabled||!confirmed||!lastBase()||pending()))throw Error('Сначала подтвердите начальное объединение и резервные копии.');if(enabled)exactStore(storage,FAMILY_AUTO_KEY,{version:1,uid:identity.uid,familyId:identity.familyId,role:identity.role});else exactStore(storage,FAMILY_AUTO_KEY,{version:1,uid:identity.uid,familyId:identity.familyId,role:identity.role,enabled:false});autoRequested=null;return publish()})}
 async function watchRemote(onRevision,onError){if(!autoEnabled()||typeof adapter.watchState!=='function')return ()=>{};const start=identity;await recheck();if(!same(identity,start)||!autoEnabled())return ()=>{};return adapter.watchState(start,revision=>{if(same(identity,start)&&autoEnabled())onRevision(revision)},err=>{if(same(identity,start)&&autoEnabled())onError(err)})}
 // Automatic queue recovery uses the persisted preflight snapshot, exact
 // operation fingerprint, and same verified identity. A prior manual or
 // foreign queue is never retried automatically.
 async function autoProof(q,prior){
  try{
   const cp=JSON.parse(storage.getItem(AUTO_CHECKPOINT)||'null');
   if(!cp||cp.revision!==q.baseRevision||!q.includeSleep||!same(identity,q)||!prior||typeof cp.local!=='string'||typeof cp.remote!=='string')return null;
   if(cp.version===2){if(!same(identity,cp)||cp.opId!==q.opId||typeof cp.base!=='string')return null}
   else if(cp.version!==1||prior.revision>q.baseRevision)return null;
   const local=decodeBundle(cp.local),remote=decodeBundle(cp.remote),base=decodeBundle(cp.version===2?cp.base:prior.payload);
   if(await fingerprintPayload(cp.local)!==q.localFingerprint)return null;
   if(cp.mergeVersion!==undefined&&cp.mergeVersion!==21)return null;
   const m=mergeBundles({local,remote,base,automatic:cp.mergeVersion===21});if(m.status!=='ready'||encodeBundle(m.bundle)!==q.payload)return null;
   if(cp.mergeVersion===21&&m.resolutions?.length){
    const expected=JSON.stringify(policyContext({identity,base:cp.base,local:cp.local,guard:cp.raw,remote:cp.remote,revision:cp.revision,result:q.payload,resolutions:m.resolutions}));
    const key='rezhim-family-auto-resolved-v21-'+await fingerprintLocalContext(expected);
    if(cp.policyBackupKey!==key||storage.getItem(key)!==expected)return null;
   }
   return {cp,local,remote,base};
  }catch{return null}
 }
 function showLegacyResult(migration){
  if(migration.status==='released'){clearLegacyReview();return null}
  if(migration.status==='review'){legacyBlocked=true;legacyReview=migration.review;legacyBackup=migration.backup??null;return set('conflict',migration.reason)}
  clearLegacyReview();legacyBlocked=migration.status!=='deferred';return set(migration.status==='deferred'?'deferred':'conflict',migration.reason);
 }
 async function exportLegacyReview({token}={}){
  await recheck();if(!legacyBlocked||!legacyReview||legacyReview.token!==token||!legacyBackup||!same(identity,pending()))throw Error('Сначала подтвердите актуальную ожидающую копию.');
  return clone(legacyBackup);
 }
 async function confirmLegacyRecovery({token,confirmed=false}={}){
  let backup=null;
  const v=await run(()=>withLock(async()=>{
   await recheck();checkSleep();
   if(!confirmed||!autoEnabled()||!legacyBlocked||!legacyReview?.ready||legacyReview.token!==token)return view();
   if(!autoReady())return set('conflict','Сохраните открытые изменения, затем продолжите безопасное восстановление. Все три копии пока сохранены.');
   const raw=storage.getItem(FAMILY_PENDING_KEY),q=checkStored(raw,'pending'),prior=lastBase();
   if(!q||!same(identity,q)||!prior)return view();
   const migration=await recoverLegacyPending({q,raw,prior,identity,adapter,storage,recheck,manualToken:token});
   if(migration.status==='released'){backup=migration.backup??null;clearLegacyReview();return set('deferred','Ожидающая копия сохранена. Автоматически пересчитываем сверку.')}
   return showLegacyResult(migration);
  }));
  return {view:v,backup};
 }
 async function preserveQueue(q,raw,proof){const prefix='rezhim-family-auto-recovery-v1-'+q.opId,data={version:1,pending:raw,checkpoint:proof.cp},encoded=JSON.stringify(data),old=storage.getItem(prefix);const key=old===null||old===encoded?prefix:prefix+'-'+await fingerprintLocalContext(encoded);const existing=storage.getItem(key);if(existing!==null&&existing!==encoded)throw Error('Не удалось подтвердить отдельную резервную копию ожидающей отправки.');if(existing===null)exactStore(storage,key,data);if(storage.getItem(key)!==encoded||storage.getItem(FAMILY_PENDING_KEY)!==raw)throw Error('Ожидающая отправка изменилась.');storage.removeItem(FAMILY_PENDING_KEY);}
 async function recoverAuto(q,raw,prior){
  const proof=await autoProof(q,prior);
  if(!proof){
   const migration=await recoverLegacyPending({q,raw,prior,identity,adapter,storage,recheck});
   if(migration.status==='released'){clearLegacyReview();return {done:false}}
   return {done:true,view:showLegacyResult(migration)};
  }
  clearLegacyReview();let local=capturePersonalBundle(storage,{includeSleep:true,allowPausedLegacy:true}),remote=await adapter.read(identity);
  if(!remote.bundle||remote.revision<prior.revision)return {done:true,view:set('conflict','Общая версия отсутствует или устарела. Записи сохранены.')};
  const verifiedPayload=encodeBundle(remote.bundle);
  if(remote.revision===prior.revision&&verifiedPayload!==prior.payload||remote.revision===q.baseRevision&&verifiedPayload!==proof.cp.remote)return {done:true,view:set('conflict','Общая версия изменилась без нового номера. Исходные копии сохранены.')};
  let result;
  const req={identity,baseRevision:q.baseRevision,bundle:decodeBundle(q.payload),opId:q.opId,expectedBaseFingerprint:await fingerprintPayload(proof.cp.remote)};
  if(await fingerprintPayload(encodeBundle(local.bundle))===q.localFingerprint&&localStillMatches(storage,local.guard)){
   await recheck();if(storage.getItem(FAMILY_PENDING_KEY)!==raw||!localStillMatches(storage,local.guard))return {done:true,view:set('deferred','Записи изменились. Автоматически повторим проверку.')};
   if(proof.cp.version===2&&proof.cp.attempted===false){proof.cp.attempted=true;exactStore(storage,AUTO_CHECKPOINT,proof.cp)}
   if(!localStillMatches(storage,local.guard)||storage.getItem(FAMILY_PENDING_KEY)!==raw)return {done:true,view:set('deferred','Записи изменились. Автоматически повторим проверку.')};
   result=await adapter.commit(req);
  }else if(typeof adapter.inspectPending==='function'){
   result=await adapter.inspectPending(req);
   if(result.status==='missing'){
    // A newer revision proves the exact queued operation can no longer
    // commit. If still current, replay only its already-authorized immutable
    // payload/opId, never a guessed replacement. New local edits remain
    // untouched and are merged causally after the receipt.
    remote=await adapter.read(identity);
    if(remote.revision>q.baseRevision)result={status:'conflict'};
    else if(proof.cp.version===2&&proof.cp.attempted===false)result={status:'conflict'};
    else if(remote.revision===q.baseRevision&&remote.bundle&&encodeBundle(remote.bundle)===proof.cp.remote){
      await recheck();if(storage.getItem(FAMILY_PENDING_KEY)!==raw||!localStillMatches(storage,local.guard))return {done:true,view:set('deferred','Записи изменились. Автоматически повторим проверку.')};
      result=await adapter.commit(req);
    }else return {done:true,view:set('conflict','Не удалось подтвердить предыдущую отправку. Новые записи сохранены.')};
   }
  }else return {done:true,view:set('pending','Ожидающая отправка и новые записи сохранены.')};
  if(result.status==='conflict'){
   await recheck();await preserveQueue(q,raw,proof);return {done:false};
  }
  if(result.status!=='committed'||result.revision!==q.baseRevision+1)throw Error('Неверный ответ сервера семейного дневника.');
  remote=await adapter.read(identity);
  if(!remote.bundle||remote.revision<result.revision||remote.revision===result.revision&&encodeBundle(remote.bundle)!==q.payload)return {done:true,view:set('conflict','Серверная версия не подтверждена. Исходные записи сохранены.')};
  // Rebase saves made during the send against the exact local preflight,
  // then merge newer server revisions using the acknowledged operation as
  // their common ancestor. Never overwrite new local edits.
  local=capturePersonalBundle(storage,{includeSleep:true,allowPausedLegacy:true});
  const sent=decodeBundle(q.payload),first=mergeBundles({local:local.bundle,remote:sent,base:proof.local,automatic:true,settingsPreference:'local'});
  if(first.status!=='ready')return {done:true,view:set('conflict','Новые локальные записи пересекаются с отправкой; обе копии сохранены.')};
  const merged=mergeBundles({local:first.bundle,remote:remote.bundle,base:sent,automatic:true});
  if(merged.status!=='ready')return {done:true,view:set('conflict','Новые локальные и общие записи пересекаются; обе копии сохранены.')};
  const payload=encodeBundle(merged.bundle),remotePayload=encodeBundle(remote.bundle),changed=payload!==encodeBundle(local.bundle);
  if(changed&&!autoReady())return {done:true,view:set('deferred','Есть общие изменения. Сверка возобновится после закрытия редактора.')};
  await recheck();checkSleep();
  if(!localStillMatches(storage,local.guard)||storage.getItem(FAMILY_PENDING_KEY)!==raw)return {done:true,view:set('deferred','Есть новые сохранённые записи. Автоматически повторим проверку.')};
  if(changed){
   const rebaseBackup={version:1,local:encodeBundle(local.bundle),remote:remotePayload,pending:raw,checkpoint:proof.cp};
   if(first.resolutions?.length||merged.resolutions?.length){
    await immutablePolicyBackup(storage,{...rebaseBackup,identity:{...identity},guard:local.guard,revision:remote.revision,first:encodeBundle(first.bundle),result:payload,resolutions:[...(first.resolutions??[]),...(merged.resolutions??[])]});
    await recheck();checkSleep();if(!localStillMatches(storage,local.guard)||storage.getItem(FAMILY_PENDING_KEY)!==raw||!autoReady())return {done:true,view:set('deferred','Записи изменились. Автоматически повторим проверку.')};
   }else exactStore(storage,'rezhim-family-auto-rebase-v1-'+makeId(),rebaseBackup);
   applyBundleLocal(storage,merged.bundle,{guard:local.guard,backupConfirmed:true,allowSleep:true,allowPausedLegacy:true,trustedSleepBase:proof.local.sleep,skipUnchanged:true});
  }
  exactStore(storage,FAMILY_BASE_KEY,{version:1,...identity,revision:remote.revision,payload:remotePayload,savedAt:Date.now()});
  if(storage.getItem(FAMILY_PENDING_KEY)!==raw)throw Error('Ожидающая отправка изменилась.');
  storage.removeItem(FAMILY_PENDING_KEY);preview=null;backupGenerated=false;remoteBackupGenerated=false;pendingBackupRaw=null;syncedRevision=remote.revision;lastSuccessfulAt=Date.now();
  const v=set(payload===remotePayload?'synced':'deferred',payload===remotePayload?'Общая версия подтверждена.':'Есть новые записи; синхронизация продолжится автоматически.');
  if(changed)onDataApplied();
  return {done:changed||payload===remotePayload,view:v};
 }
 // Pull-only recovery runs outside the existing merge lock and never writes to the family server.
 async function recoverLocal(){
  if(!recoveryProtection||!sleepEnabled||!identity||busy)return view();
  const missing=missingCanonicalSections(storage,{identity}), eligible=canPullConfirmedRemote(storage,{identity});
  if(missing.status==='ok'&&eligible.status!=='eligible')return view();
  if(eligible.status!=='eligible'){
   if(missing.status==='missing'||missing.status==='blocked'||missing.status==='no-base'&&localEvidence(storage))return set('conflict','Локальные записи неполны или отличаются. Все сохранённые копии защищены; автоматическая замена и отправка остановлены.');
   return view();
  }
  return run(async()=>{
   set('checking','Восстанавливаем подтверждённый семейный дневник без отправки локальных данных.');
   const result=await pullConfirmedRemote({adapter,identity,storage,withLock,autoReady});
   if(result.status==='hydrated'){syncedRevision=result.revision;lastSuccessfulAt=Date.now();preview=null;const v=set('synced','Подтверждённый семейный дневник восстановлен.');onDataApplied();return v}
   if(result.status==='deferred')return set('deferred','Ожидаем сохранения редактора или актуальной общей копии. Восстановление повторится автоматически.');
   if(result.reason==='no-confirmed-family-copy'||result.reason==='confirmed-copy-has-no-sleep-history'){verifiedNoArchive=true;return set('signed-in','Вход подтверждён. На сервере нет подтверждённого архива сна для автоматического восстановления.');}
   return set('conflict','Автоматическое восстановление остановлено: имеющиеся копии сохранены, данные не отправлялись.');
  });
 }
 function needsRecovery(){if(!recoveryProtection||!identity||!sleepEnabled)return false;const missing=missingCanonicalSections(storage,{identity});return missing.status==='missing'||missing.status==='blocked'||missing.status==='no-base'&&!verifiedNoArchive&&canPullConfirmedRemote(storage,{identity}).status==='eligible'||missing.status==='no-base'&&localEvidence(storage)||missing.status==='ok'&&canPullConfirmedRemote(storage,{identity}).status==='eligible'}
 async function autoSync(){
  if(needsRecovery())return recoverLocal();
  if(!autoEnabled()||!(['signed-in','synced','offline','retry','deferred','pending'].includes(phase)||retryablePreview()||retryableLegacyReview())||busy)return view();
  return run(()=>withLock(async()=>{
   if(!autoEnabled())return view();
   for(let pass=0;pass<4;pass++){
    checkSleep();await recheck();const prior=lastBase();if(!prior)return view();
    const raw=storage.getItem(FAMILY_PENDING_KEY),queued=checkStored(raw,'pending');
    if(queued){const recovered=await recoverAuto(queued,raw,prior);if(recovered.done)return recovered.view;continue}
    clearLegacyReview();const local=capturePersonalBundle(storage,{includeSleep:true,allowPausedLegacy:true}),remote=await adapter.read(identity);
    if(!remote.bundle||remote.revision<prior.revision)return set('conflict','Общая версия отсутствует или устарела. Автоматическая отправка остановлена.');
    if(remote.revision===prior.revision&&encodeBundle(remote.bundle)!==prior.payload)return set('conflict','Общая версия изменилась без нового номера. Исходные копии сохранены.');
    // Keep an automatically produced review retryable, but only for a
    // different saved local snapshot or a different confirmed remote revision.
    // User-selected/manual review and downloaded backup context stay frozen.
    if(retryablePreview()&&preview.remote.revision===remote.revision&&encodeBundle(preview.remote.bundle)===encodeBundle(remote.bundle)&&localStillMatches(storage,preview.local.guard))return view();
    if(retryablePreview()&&!autoReady())return set('deferred','Есть общие изменения. Сверка возобновится после закрытия редактора. Черновики сохранены.');
    preview={local,remote,base:decodeBundle(prior.payload),includeSleep:true,choices:Object.create(null),merge:null,origin:'auto'};backupGenerated=false;remoteBackupGenerated=false;rebuild();
    if(preview.merge.status!=='ready')return set('preview','Обе версии содержат несовместимые изменения. Исходные копии сохранены.');
    const payload=encodeBundle(preview.merge.bundle),localPayload=encodeBundle(local.bundle),remotePayload=encodeBundle(remote.bundle);
    if(payload!==localPayload&&!autoReady())return set('deferred','Есть общие изменения. Сверка возобновится после закрытия редактора. Черновики сохранены.');
    if(!localStillMatches(storage,local.guard))return set('deferred','Записи изменились. Автоматически повторим проверку.');
    if(payload===localPayload&&payload===remotePayload&&remote.revision===prior.revision){preview=null;lastSuccessfulAt=Date.now();syncedRevision=remote.revision;return set('synced','Изменений нет. Общая версия подтверждена.')}
    autoOperation=true;
    try{
     let policyBackupKey=null;
     if(preview.merge.resolutions?.length){
      policyBackupKey=await immutablePolicyBackup(storage,policyContext({identity,base:prior.payload,local:localPayload,guard:local.guard,remote:remotePayload,revision:remote.revision,result:payload,resolutions:preview.merge.resolutions}));
      await recheck();checkSleep();if(!localStillMatches(storage,local.guard)||pending()||payload!==localPayload&&!autoReady())return set('deferred','Записи изменились. Автоматически повторим проверку.');
     }
     if(payload===remotePayload){
      exactStore(storage,AUTO_CHECKPOINT,{version:1,local:localPayload,raw:local.guard,remote:remotePayload,revision:remote.revision});
      const latest=await adapter.read(identity);if(!latest.bundle||latest.revision!==remote.revision||encodeBundle(latest.bundle)!==payload)continue;
      if(!localStillMatches(storage,local.guard))return set('deferred','Записи изменились. Автоматически повторим проверку.');
      return await applyAndRemember({remote:latest,local,includeSleep:true});
     }
     const q={version:1,...identity,baseRevision:remote.revision,opId:makeId(),payload,localFingerprint:await fingerprintPayload(localPayload),includeSleep:true};
     await recheck();checkSleep();if(!localStillMatches(storage,local.guard)||pending()||payload!==localPayload&&!autoReady())return set('deferred','Записи изменились. Автоматически повторим проверку.');
     exactStore(storage,AUTO_CHECKPOINT,{version:2,...identity,opId:q.opId,base:prior.payload,local:localPayload,raw:local.guard,remote:remotePayload,revision:remote.revision,attempted:false,mergeVersion:21,...(policyBackupKey?{policyBackupKey}:{})});
     const durable=exactStore(storage,FAMILY_PENDING_KEY,q);
     const recovered=await recoverAuto(q,durable,prior);if(recovered.done)return recovered.view;
    }finally{autoOperation=false}
   }
   return set('deferred','Записи меняются на двух устройствах. Автоматически повторим проверку.');
  }))
 }
 // The private invite open or owner's explicit sharing action authorizes this first safe reconciliation.
 // No state is uploaded before exact local backup, current identity and a compatible merge are confirmed.
 async function bootstrap({confirmed=false}={}){if(!confirmed||!sleepEnabled||busy)return view();if(recoveryProtection&&needsRecovery()&&phase!=='signed-in')return recoverLocal();return run(()=>withLock(async()=>{if(pending())return set('pending','Осталась ожидающая отправка. Сначала проверьте её.');if(recoveryProtection&&missingCanonicalSections(storage,{identity}).status==='no-base'&&localEvidence(storage))return set('conflict','Сохранены прежние копии. Автоматическая замена и отправка остановлены.');checkSleep();await recheck();const stored=readLocal(storage,FAMILY_BASE_KEY,'base');if(stored&&!same(identity,stored))return set('conflict','На этом устройстве сохранён другой семейный дневник. Автоматический перенос остановлен.');const prior=lastBase(),local=capturePersonalBundle(storage,{includeSleep:true,allowPausedLegacy:true}),remote=await adapter.read(identity);if(prior&&(!remote.bundle||remote.revision<prior.revision))return set('conflict','Общая версия отсутствует или устарела. Данные не отправлены.');const fresh=Object.values(local.guard).every(v=>v===null);preview={local,remote,base:prior?decodeBundle(prior.payload):fresh?validateBundle(emptyBundle()):null,includeSleep:true,choices:Object.create(null),merge:null};backupGenerated=false;remoteBackupGenerated=false;rebuild();if(preview.merge.status!=='ready')return set('preview','Записи отличаются. Автоматическая замена остановлена; обе версии сохранены.');const p=preview,payload=encodeBundle(p.merge.bundle),localPayload=encodeBundle(local.bundle);if(payload!==localPayload&&!autoReady())return set('preview','Есть общие изменения. Сначала закройте открытые редакторы и выполните сверку.');if(!localStillMatches(storage,local.guard))return set('conflict','Локальные записи изменились. Автоматический перенос остановлен.');
 const checkpoint='rezhim-family-bootstrap-backup-v1-'+makeId();exactStore(storage,checkpoint,{version:1,raw:local.guard,local:localPayload,remote:remote.bundle?encodeBundle(remote.bundle):null,revision:remote.revision});autoRequested=true;autoOperation=true;try{if(remote.bundle&&payload===encodeBundle(remote.bundle)){const latest=await adapter.read(identity);if(!latest.bundle||latest.revision!==remote.revision||encodeBundle(latest.bundle)!==payload)return set('conflict','Общая версия изменилась. Перенос остановлен.');return await applyAndRemember({remote:latest,local,includeSleep:true})}const q={version:1,...identity,baseRevision:remote.revision,opId:makeId(),payload,localFingerprint:await fingerprintPayload(localPayload),includeSleep:true};await recheck();checkSleep();if(!localStillMatches(storage,local.guard)||pending()||payload!==localPayload&&!autoReady())return set('conflict','Локальные записи изменились. Перенос остановлен.');const durable=exactStore(storage,FAMILY_PENDING_KEY,q);return await sendPending(q,durable,local)}finally{autoOperation=false;autoRequested=null}}))}
 async function sendPending(q,durable,local){
  if(q.includeSleep!==sleepEnabled)throw Error('Ожидающая отправка относится к другому режиму синхронизации. Сохраните копию и сравните записи.');checkSleep();if(!sleepEnabled)ensureNoSleep(decodeBundle(q.payload));if(!same(identity,q))throw Error('Ожидающая отправка относится к другой учётной записи.');
  await recheck();if(await fingerprintPayload(encodeBundle(local.bundle))!==q.localFingerprint||!localStillMatches(storage,local.guard))return set('conflict','Локальный дневник изменился. Ожидающая отправка сохранена, устаревшие данные не отправлены.');if(storage.getItem(FAMILY_PENDING_KEY)!==durable)throw Error('Ожидающая отправка изменилась.');const result=await adapter.commit({identity,baseRevision:q.baseRevision,bundle:decodeBundle(q.payload),opId:q.opId});
  if(result.status==='conflict')return set('conflict','Общая версия изменилась. Ожидающая отправка и локальные записи сохранены.');
  if(result.status!=='committed')throw Error('Неверный ответ сервера семейного дневника.');
  const latest=await adapter.read(identity);
  if(latest.revision!==result.revision||!latest.bundle||encodeBundle(latest.bundle)!==q.payload)return set('conflict','Отправка подтверждена, но появилась более новая общая версия. Сохраните копии и сравните записи.');
  if(await fingerprintPayload(encodeBundle(local.bundle))!==q.localFingerprint||!localStillMatches(storage,local.guard))return set('conflict','Отправка подтверждена, но локальный дневник изменился. Новые локальные записи сохранены.');
  return applyAndRemember({remote:latest,local,includeSleep:q.includeSleep,expectedPending:durable})
 }
 async function resumePending({tabsConfirmed=false,backupConfirmed=false}={}){return run(()=>withLock(async()=>{if(legacyBlocked)throw Error('Прежняя ожидающая отправка защищена. Используйте безопасное восстановление.');if(!tabsConfirmed||!backupConfirmed)throw Error('Закройте остальные вкладки и подтвердите резервную копию.');await recheck();const raw=storage.getItem(FAMILY_PENDING_KEY),q=checkStored(raw,'pending');if(!q||!same(identity,q))throw Error('Нет ожидающей отправки для этой семьи.');if(pendingBackupRaw!==raw)throw Error('Сначала скачайте актуальную ожидающую резервную копию.');if(q.includeSleep!==sleepEnabled)throw Error('Ожидающая отправка относится к другому режиму синхронизации. Сохраните копию и сравните записи.');checkSleep();if(!sleepEnabled)ensureNoSleep(decodeBundle(q.payload));const local=capturePersonalBundle(storage,{includeSleep:q.includeSleep,allowPausedLegacy:sleepEnabled});return sendPending(q,raw,local)}),'pending')}
 async function discardPending({confirmed=false,backupConfirmed=false}={}){return run(()=>withLock(async()=>{if(legacyBlocked)throw Error('Прежняя ожидающая отправка защищена. Используйте безопасное восстановление.');if(!confirmed||!backupConfirmed||!pendingBackupRaw)throw Error('Сначала сохраните ожидающую отправку в резервной копии.');await recheck();const raw=storage.getItem(FAMILY_PENDING_KEY),q=checkStored(raw,'pending');if(!q||!same(identity,q))throw Error('Нет ожидающей отправки для этой семьи.');if(storage.getItem(FAMILY_PENDING_KEY)!==raw||pendingBackupRaw!==raw)throw Error('Ожидающая отправка изменилась.');storage.removeItem(FAMILY_PENDING_KEY);preview=null;backupGenerated=false;remoteBackupGenerated=false;pendingBackupRaw=null;return set('signed-in','Ожидающая отправка снята с этого устройства. Локальные и общие записи не удалялись.')}))}
 async function manage(fn){if(busy)return view();managementReadGeneration++;managementReading=false;busy=true;managementError='';publish();try{await recheck();if(!canManage(identity.role)||!adapter.managementEnabled)throw Error('owner-required');const refreshed=await fn();managed={memberUid:refreshed.memberUid,invite:refreshed.invite??null,ownerDevice:refreshed.ownerDevice??null};if(refreshed.operationConfirmed===false)managementError='Доступ изменился после операции. Проверьте текущий статус.'}catch(e){if(lostAccess(e)||identity?.role==='owner'&&denialCode(e)==='owner-required')stopAccess(e);else{managed=null;managementError=({'member-slot-occupied':'Доступ уже предоставлен второму родителю. Сначала отзовите его.','member-changed':'Доступ изменился. Обновите статус.','permission-denied':'Доступ не изменён. Проверьте код и текущие права.','owner-required':'Управление доступно только владельцу.','confirmation-required':'Подтвердите выбранное действие.','invite-changed':'Приглашение изменилось или истекло. Проверьте текущий доступ.','invite-unverified':'Подключение по коду пока не настроено.','invite-invalid':'Данные приглашения не подтверждены. Обновите статус.'}[e?.code||e?.message]||'Не удалось подтвердить изменение доступа. Обновите статус.')}}finally{busy=false;publish()}return view()}
 async function refreshManagement(){
  if(!identity||!canManage(identity.role)||!adapter.managementEnabled||managementReading)return view();
  const start=identity,generation=++managementReadGeneration;managementReading=true;
  try{
   const refreshed=await waitStage(async()=>{const verified=await adapter.verifiedIdentity();if(!same(verified,start))throw Object.assign(Error('account-or-family-changed'),{code:'account-or-family-changed'});return adapter.managementStatus(start)},'management-read',15000);
   if(generation!==managementReadGeneration||!same(identity,start))return view();
   managed={memberUid:refreshed.memberUid,invite:refreshed.invite??null,ownerDevice:refreshed.ownerDevice??null};managementError='';
  }catch(e){if(generation===managementReadGeneration&&same(identity,start)){if(lostAccess(e)||start.role==='owner'&&denialCode(e)==='owner-required')stopAccess(e);else managementError='Не удалось подтвердить текущий доступ. Синхронизация дневника продолжится отдельно.'}}
  finally{if(generation===managementReadGeneration){managementReading=false;publish()}}
  return view();
 }
 async function issueInvite({confirmed=false}={}){let code=null;const v=await manage(async()=>{if(!managed||managed.memberUid!==null||!confirmed||typeof adapter.issueInvite!=='function')throw Error('confirmation-required');const result=await adapter.issueInvite({identity,confirmed});code=result.code;return result});return {view:v,code:canManage(v.role)&&v.management?.invite?.status==='open'&&!v.management.error?code:null}}
 const cancelInvite=({confirmed=false}={})=>manage(()=>{if(!managed||managed.memberUid!==null||!confirmed||typeof adapter.cancelInvite!=='function')throw Error('confirmation-required');return adapter.cancelInvite({identity,confirmed})});

 const attachParent=({targetUid,confirmed=false}={})=>manage(()=>{if(identity.role!=='owner'||!managed||managed.memberUid!==null||!confirmed)throw Error('confirmation-required');return adapter.attachMember({identity,targetUid,confirmed})});
 const revokeParent=({confirmed=false}={})=>manage(()=>{if(!managed?.memberUid||!confirmed)throw Error('confirmation-required');return adapter.revokeMember({identity,targetUid:managed.memberUid,confirmed})});
 async function issueOwnerDeviceInvite({confirmed=false}={}){if(identity?.role!=='owner'||!adapter.ownerDevicesEnabled||!confirmed)return {view:view(),code:null};let code=null;const v=await manage(async()=>{const result=await adapter.issueOwnerDeviceInvite({identity,confirmed});code=result.code;return result});return {view:v,code:v.role==='owner'&&v.management?.ownerDevice?.invite?.status==='open'&&!v.management.error?code:null}}
 const revokeOwnerDevice=({confirmed=false,cancelOnly=false}={})=>identity?.role==='owner'&&adapter.ownerDevicesEnabled&&confirmed?manage(()=>adapter.revokeOwnerDevice({identity,confirmed,cancelOnly})):Promise.resolve(view());
 async function signOut(){return run(async()=>{managementReadGeneration++;managementReading=false;await adapter.signOut();clearLegacyReview();lastSuccessfulAt=null;identity=null;preview=null;backupGenerated=false;remoteBackupGenerated=false;pendingBackupRaw=null;syncedRevision=null;managed=null;managementError='';return set('signed-out','Вы вышли. Локальные записи и ожидающие копии сохранены.')})}
 return Object.freeze({view,connect,recoverLocal,needsRecovery,prepare,choose,localBackup,remoteBackup,pendingBackup,confirm,resumePending,discardPending,exportLegacyReview,confirmLegacyRecovery,signOut,setAuto,autoSync,watchRemote,bootstrap,refreshManagement,attachParent,revokeParent,issueInvite,cancelInvite,issueOwnerDeviceInvite,revokeOwnerDevice})
}
