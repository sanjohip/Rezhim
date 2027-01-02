// Firebase modular SDK adapter candidate. No SDK import, initialization, real network,
// or production connection is performed by this module. Gate stays closed pending
// authorized project/Auth/Rules verification and emulator/two-account tests.
import {encodeBundle,decodeBundle,MAX_BUNDLE_BYTES} from './family-bundle.mjs?v=22';
import {waitStage,stageError} from './family-network.mjs?v=22';
import {ANONYMOUS_PROVIDER,GOOGLE_PROVIDER,verifiedFamilyProvider} from './family-auth-claims.mjs';
import {INVITE_TTL_MS,formatInvitation,generateInvitationSecret,inviteSecretOk,parseInvitation,parseOwnerDeviceInvitation,formatOwnerDeviceInvitation} from './family-invite.mjs';
const OWNER_DEVICE_GATE=true; // V15 release candidate: deploy only after approved matching Rules.
const INVITES_GATE=true; // V12 candidate; do not publish until exact Rules/provider are independently approved and verified.
const MANAGEMENT_GATE=true; // V9 release candidate; publish only after matching owner-management Rules are approved and verified.
const PRODUCTION_GATE=Object.freeze({enabled:true,projectId:'rezhim-fb679',origin:'https://sanjohip.github.io',path:'/Rezhim/'});
const gateAvailable=()=>PRODUCTION_GATE.enabled===true&&globalThis.location?.origin===PRODUCTION_GATE.origin&&(location.pathname===PRODUCTION_GATE.path||location.pathname===PRODUCTION_GATE.path+'index.html');
const fail=code=>Object.assign(new Error(code),{code});
const need=(ok,code)=>{if(!ok)throw fail(code)};
const keys=(x,expected)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===expected.length&&expected.every(k=>Object.hasOwn(x,k));
const uidOk=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const familyOk=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{20,100}$/.test(x);
const opOk=familyOk;
const revOk=x=>Number.isSafeInteger(x)&&x>=0;
const fingerprintOk=x=>typeof x==='string'&&/^[0-9A-F]{64}$/.test(x);
export async function fingerprintLocalContext(text){
 // A local recovery record contains multiple individually validated bundles.
 // It is never sent as a Firestore document and is limited by local storage.
 need(typeof text==='string'&&!!globalThis.crypto?.subtle,'crypto-unavailable');const digest=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return [...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('').toUpperCase()
}
export async function fingerprintPayload(payload){
 need(typeof payload==='string'&&new TextEncoder().encode(payload).byteLength<=MAX_BUNDLE_BYTES,'payload-too-large');
 return fingerprintLocalContext(payload)
}
export async function validateEnvelope(e){
 need(keys(e,['schema','revision','payload','authorUid','opId','fingerprint'])&&e.schema===1&&revOk(e.revision)&&e.revision>0&&uidOk(e.authorUid)&&opOk(e.opId)&&fingerprintOk(e.fingerprint),'invalid-envelope');
 need(await fingerprintPayload(e.payload)===e.fingerprint,'fingerprint-mismatch');return {revision:e.revision,bundle:decodeBundle(e.payload),fingerprint:e.fingerprint,opId:e.opId};
}
function receiptValid(r){return keys(r,['schema','revision','authorUid','opId','fingerprint'])&&r.schema===1&&revOk(r.revision)&&r.revision>0&&uidOk(r.authorUid)&&opOk(r.opId)&&fingerprintOk(r.fingerprint)}
function checkMembership(uid,m,f){
 need(keys(m,['familyId','role','enabled'])&&familyOk(m.familyId)&&m.enabled===true&&['owner','member'].includes(m.role),'not-a-member');
 need(keys(f,['ownerUid','memberUid','active'])&&uidOk(f.ownerUid)&&(f.memberUid===null||uidOk(f.memberUid))&&f.ownerUid!==f.memberUid&&f.active===true,'family-disabled');
 need((m.role==='owner'?f.ownerUid:f.memberUid)===uid,'not-a-member');
 return {uid,familyId:m.familyId,role:m.role}
}
const canManage=id=>['owner','owner-device'].includes(id?.role);
const sameIdentity=(a,b)=>a?.uid===b?.uid&&a?.familyId===b?.familyId&&a?.role===b?.role;
export function productionFamilyAdapterStatus(){const enabled=gateAvailable();return {enabled,mode:enabled?'available':'blocked',reason:enabled?'Войдите своей учётной записью, затем проверьте доступ.':'Семейный доступ недоступен на этом адресе или пока не включён.'}}
export function createProductionFirestoreAdapter(options={}){
 need(gateAvailable()&&PRODUCTION_GATE.projectId,'production-unverified');
 return makeAdapter({...options,projectId:PRODUCTION_GATE.projectId,allowSleep:true,managementEnabled:MANAGEMENT_GATE,invitesEnabled:INVITES_GATE,ownerDevicesEnabled:OWNER_DEVICE_GATE,strictServerMetadata:true});
}
// Explicit injected test SDK only: never bound to browser UI or actual Firebase project.
export function createFirestoreAdapterFixture({syntheticOnly=false,...options}={}){need(syntheticOnly===true,'synthetic-only');return makeAdapter(options)}
function makeAdapter({sdk,auth,db,projectId,allowSleep=true,managementEnabled=false,invitesEnabled=false,ownerDevicesEnabled=false,now=()=>Date.now(),makeInviteSecret=generateInvitationSecret,readTimeoutMs=10000,commitTimeoutMs=18000,strictServerMetadata=false}){
 need(sdk&&auth&&db&&typeof projectId==='string'&&projectId.length,'adapter-config');
 for(const k of ['doc','getDocFromServer','runTransaction','getIdTokenResult'])need(typeof sdk[k]==='function','adapter-config');
 const noSleep=b=>{need(allowSleep||b===null||b?.sleep===null,'sleep-separate');return b};
 const at=(...segments)=>sdk.doc(db,...segments);
 const readServer=async(ref,stage='server-read')=>{const snap=await waitStage(()=>sdk.getDocFromServer(ref),stage,readTimeoutMs);if(snap?.metadata?.fromCache===true||snap?.metadata?.hasPendingWrites===true||strictServerMetadata&&(snap?.metadata?.fromCache!==false||snap?.metadata?.hasPendingWrites!==false))throw stageError('server-unconfirmed',stage);return snap};
 const getData=s=>s?.exists?.()?s.data():null;
 async function tokenUid(){const user=auth.currentUser;need(user&&uidOk(user.uid),'sign-in-required');
  const token=await waitStage(()=>sdk.getIdTokenResult(user,false),'auth-token',readTimeoutMs),c=token?.claims,provider=verifiedFamilyProvider(c,user.uid,projectId);need(provider&&(provider!==ANONYMOUS_PROVIDER||invitesEnabled),'verified-google-required');need(auth.currentUser?.uid===user.uid,'account-changed');return {uid:user.uid,provider}}
 const deviceMap=uid=>at('familyOwnerDeviceMemberships',uid);
 function checkDevice(uid,m,f){need(keys(m,['familyId','role','enabled'])&&m.role==='owner-device'&&m.enabled===true&&familyOk(m.familyId),'not-a-member');need(keys(f,['ownerUid','memberUid','active'])&&uidOk(f.ownerUid)&&f.active===true&&f.ownerUid!==uid&&f.memberUid!==uid&&(f.memberUid===null||uidOk(f.memberUid)),'not-a-member');return {uid,familyId:m.familyId,role:'owner-device'}}
 async function verifiedIdentity(){const {uid,provider}=await tokenUid(),m=getData(await readServer(at('familyMemberships',uid),'membership'));let result;if(m===null&&ownerDevicesEnabled&&provider===ANONYMOUS_PROVIDER){const d=getData(await readServer(deviceMap(uid),'membership'));need(d&&familyOk(d.familyId),'not-a-member');const f=getData(await readServer(at('familiesV1',d.familyId),'membership'));result=checkDevice(uid,d,f)}else{need(keys(m,['familyId','role','enabled'])&&familyOk(m.familyId)&&m.enabled===true&&['owner','member'].includes(m.role),'not-a-member');need(m.role==='member'||m.role==='owner'&&provider===GOOGLE_PROVIDER,'owner-google-required');const f=getData(await readServer(at('familiesV1',m.familyId),'membership'));result=checkMembership(uid,m,f)}need(auth.currentUser?.uid===uid,'account-changed');return result}
 async function transactionIdentity(tx,id){const m=getData(await tx.get(id.role==='owner-device'?deviceMap(id.uid):at('familyMemberships',id.uid))),f=getData(await tx.get(refs(id.familyId).family));const actual=id.role==='owner-device'?checkDevice(id.uid,m,f):checkMembership(id.uid,m,f);need(sameIdentity(actual,id)&&auth.currentUser?.uid===id.uid,'account-or-family-changed');return f}
 async function recheck(expected){const identity=await verifiedIdentity();need(sameIdentity(identity,expected),'account-or-family-changed');return identity}
 const refs=fid=>({state:at('familiesV1',fid,'state','current'),family:at('familiesV1',fid)});
 async function read(identity){const id=await recheck(identity),raw=getData(await readServer(refs(id.familyId).state,'state-read'));need(auth.currentUser?.uid===id.uid,'account-changed');const result=raw===null?{revision:0,bundle:null}:await validateEnvelope(raw);need(auth.currentUser?.uid===id.uid,'account-changed');noSleep(result.bundle);return result}
 // Realtime invalidation only: require a confirmed server snapshot; payload remains private to CAS read().
 async function watchState(identity,onRevision,onError=()=>{}){need(typeof sdk.onSnapshot==='function','watch-unavailable');const id=await recheck(identity);let live=true;const stop=sdk.onSnapshot(refs(id.familyId).state,{includeMetadataChanges:true},snap=>{if(!live)return;if(auth.currentUser?.uid!==id.uid){onError(fail('account-changed'));return}if(snap.metadata?.fromCache!==false||snap.metadata?.hasPendingWrites!==false)return;const data=getData(snap),rev=data===null?0:data.revision;if(!revOk(rev)||data!==null&&rev===0){onError(fail('invalid-envelope'));return}onRevision(rev)},err=>{if(live)onError(err)});return ()=>{if(live){live=false;stop()}}}
 async function commitTransaction({identity,baseRevision,bundle,opId,expectedBaseFingerprint=null}){
  const id=await recheck(identity);need(revOk(baseRevision)&&baseRevision<Number.MAX_SAFE_INTEGER&&opOk(opId)&&(expectedBaseFingerprint===null||fingerprintOk(expectedBaseFingerprint)),'invalid-operation');
  noSleep(bundle);const payload=encodeBundle(bundle),fingerprint=await fingerprintPayload(payload),paths=refs(id.familyId),receiptRef=at('familiesV1',id.familyId,'receipts',opId),memberRef=at('familyMemberships',id.uid);
  const localReceipt={schema:1,revision:baseRevision+1,authorUid:id.uid,opId,fingerprint};
  let result;try{result=await sdk.runTransaction(db,async tx=>{
   // Every read precedes any write. Rules independently enforce membership and atomic pairing.
   await transactionIdentity(tx,id);
   const old=getData(await tx.get(paths.state)),prior=getData(await tx.get(receiptRef));
   const current=old===null?{revision:0,bundle:null}:await validateEnvelope(old);noSleep(current.bundle);
   if(prior!==null){need(receiptValid(prior)&&prior.authorUid===id.uid&&prior.opId===opId&&prior.revision===localReceipt.revision&&prior.fingerprint===fingerprint,'operation-reused');need(current.revision>=prior.revision,'invalid-receipt');return {status:'committed',revision:prior.revision,idempotent:true}}
   if(current.revision!==baseRevision)return {status:'conflict',remote:current};
   need(expectedBaseFingerprint===null||current.fingerprint===expectedBaseFingerprint,'base-payload-mismatch');
   tx.set(paths.state,{...localReceipt,payload});tx.set(receiptRef,localReceipt);
   return {status:'committed',revision:localReceipt.revision,idempotent:false};
  })}catch(err){
   // Rules may reject a just-stale write before the SDK retries the transaction.
   // Never interpret denial as conflict until fresh server membership and exact identity
   // are established; revoked/outsider/network failures must remain hard failures.
   if(!['permission-denied','aborted','firestore/permission-denied','firestore/aborted'].includes(err?.code))throw err;
   await recheck(id);
   const raw=getData(await readServer(paths.state,'state-read')),prior=getData(await readServer(receiptRef,'receipt-read'));
   const current=raw===null?{revision:0,bundle:null}:await validateEnvelope(raw);noSleep(current.bundle);
   await recheck(id);
   if(prior!==null){need(receiptValid(prior)&&prior.authorUid===id.uid&&prior.opId===opId&&prior.revision===localReceipt.revision&&prior.fingerprint===fingerprint,'operation-reused');need(current.revision>=prior.revision,'invalid-receipt');result={status:'committed',revision:prior.revision,idempotent:true}}
   else if(current.revision!==baseRevision)result={status:'conflict',remote:current};
   else {need(expectedBaseFingerprint===null||current.fingerprint===expectedBaseFingerprint,'base-payload-mismatch');throw err}
  }
  need(auth.currentUser?.uid===id.uid,'account-changed');return result;
 }
 // A Firestore transaction can't be safely aborted after it may have reached
 // the server. Keep one exact promise by operation and inspect the immutable
 // receipt following timeouts. Never overlap different ambiguous mutations.
 let activeCommit=null;
 async function commit(request){
  const {identity,baseRevision,bundle,opId,expectedBaseFingerprint=null}=request;
  const fingerprint=await fingerprintPayload(encodeBundle(bundle));
  const signature=JSON.stringify([identity?.uid,identity?.familyId,identity?.role,baseRevision,opId,fingerprint,expectedBaseFingerprint]);
  if(activeCommit){
   const active=activeCommit;
   if(active.request.opId===opId&&active.signature!==signature)throw fail('operation-reused');
   if(!sameIdentity(active.request.identity,identity))throw fail('account-or-family-changed');
   // Read state FIRST, then receipt. Once a newer revision has been observed,
   // an uncommitted transaction based at that older revision cannot write.
   const current=await read(identity),receipt=await inspectPending(active.request);
   if(activeCommit!==null&&activeCommit!==active)throw stageError('commit-pending','receipt-wait');
   const finished=receipt.status==='committed'?receipt:current.revision>active.request.baseRevision?{status:'conflict',remote:current}:null;
   if(finished){if(activeCommit===active)activeCommit=null;if(active.signature===signature)return finished}
   else {
    if(active.signature!==signature)throw stageError('commit-pending','receipt-wait');
    return await waitStage(()=>active.promise,'commit-confirmation',commitTimeoutMs);
   }
  }
  if(activeCommit!==null)throw stageError('commit-pending','receipt-wait');
  const active={signature,request,promise:null};activeCommit=active;
  active.promise=commitTransaction(request).finally(()=>{if(activeCommit===active)activeCommit=null});
  return waitStage(()=>active.promise,'commit-confirmation',commitTimeoutMs);
 }
 // Read only the caller's exact operation receipt and the current state; no
 // transaction or write is needed when local edits appeared after enqueue.
 async function inspectPending({identity,baseRevision,bundle,opId}){
  const id=await recheck(identity);need(revOk(baseRevision)&&opOk(opId),'invalid-operation');
  const fingerprint=await fingerprintPayload(encodeBundle(bundle)),prior=getData(await readServer(at('familiesV1',id.familyId,'receipts',opId),'receipt-read'));
  await recheck(id);
  if(prior===null)return {status:'missing'};
  need(receiptValid(prior)&&prior.authorUid===id.uid&&prior.opId===opId&&prior.revision===baseRevision+1&&prior.fingerprint===fingerprint,'operation-reused');
  return {status:'committed',revision:prior.revision,idempotent:true};
 }
 const inviteSlot=fid=>at('familiesV1',fid,'inviteSlot','current');
 const inviteRef=(fid,secret)=>at('familiesV1',fid,'invites',secret);
 const proofRef=uid=>at('familyAnonymousProofs',uid);
 const millis=t=>{try{const n=t?.toMillis?.();return Number.isFinite(n)&&n>=0&&n<=Number.MAX_SAFE_INTEGER?n:null}catch{return null}};
 function publicInvite(raw){
  need(keys(raw,['status','createdAt','expiresAt','redeemedBy'])&&['open','cancelled','redeemed'].includes(raw.status)&&millis(raw.createdAt)!==null&&millis(raw.expiresAt)!==null&&millis(raw.expiresAt)>millis(raw.createdAt)&&(raw.status==='redeemed'?uidOk(raw.redeemedBy):raw.redeemedBy===null),'invite-invalid');
  const expiresAt=millis(raw.expiresAt),status=raw.status==='open'&&expiresAt<=now()?'expired':raw.status;return {status,expiresAt}
 }
 function slotSecret(slot){need(keys(slot,['secret'])&&inviteSecretOk(slot.secret),'invite-invalid');return slot.secret}
 async function inviteInfo(fid){const slot=getData(await readServer(inviteSlot(fid)));if(slot===null)return {status:'none',expiresAt:null};return publicInvite(getData(await readServer(inviteRef(fid,slotSecret(slot)))))}
 async function issueInvite({identity,confirmed=false}={}){need(invitesEnabled&&managementEnabled,'invite-unverified');need(confirmed===true,'confirmation-required');const id=await recheck(identity);need(canManage(id),'owner-required');need(typeof sdk.Timestamp?.fromMillis==='function'&&typeof sdk.serverTimestamp==='function','invite-unverified');const secret=makeInviteSecret(),code=formatInvitation(id.familyId,secret),expiresAt=sdk.Timestamp.fromMillis(now()+INVITE_TTL_MS);const fref=refs(id.familyId).family,mref=at('familyMemberships',id.uid),sref=inviteSlot(id.familyId),iref=inviteRef(id.familyId,secret);
  await sdk.runTransaction(db,async tx=>{const f=await transactionIdentity(tx,id);need(canManage(id),'owner-required');need(f.memberUid===null,'member-slot-occupied');await tx.get(sref);tx.set(sref,{secret});tx.set(iref,{status:'open',createdAt:sdk.serverTimestamp(),expiresAt,redeemedBy:null})});
  // Read only owner metadata, and only reveal code if the exact current pointer still matches.
  const latest=await managementStatus(id),slot=getData(await readServer(sref));need(latest.memberUid===null&&latest.invite?.status==='open'&&slotSecret(slot)===secret&&auth.currentUser?.uid===id.uid,'invite-changed');return {...latest,code};
 }
 async function cancelInvite({identity,confirmed=false}={}){need(invitesEnabled&&managementEnabled,'invite-unverified');need(confirmed===true,'confirmation-required');const id=await recheck(identity);need(canManage(id),'owner-required');const fref=refs(id.familyId).family,mref=at('familyMemberships',id.uid),sref=inviteSlot(id.familyId);await sdk.runTransaction(db,async tx=>{const f=await transactionIdentity(tx,id);need(canManage(id),'owner-required');need(f.memberUid===null,'member-slot-occupied');const slot=getData(await tx.get(sref)),iref=inviteRef(id.familyId,slotSecret(slot)),raw=getData(await tx.get(iref));need(publicInvite(raw).status==='open','invite-changed');tx.update(iref,{status:'cancelled'})});return managementStatus(id)}
 async function redeemInvite(value){if(parseOwnerDeviceInvitation(value))return redeemOwnerDeviceInvite(value);need(invitesEnabled,'invite-unverified');const invite=parseInvitation(value);need(invite,'invalid-invite');const {uid,provider}=await tokenUid();need(provider===ANONYMOUS_PROVIDER,'invite-anonymous-required');need(typeof sdk.writeBatch==='function','invite-unverified');const batch=sdk.writeBatch(db);need(auth.currentUser?.uid===uid,'account-changed');
  // No anonymous invite/family reads: the server atomically verifies one active secret,
  // current pointer, TTL, empty member slot, exact new member and proof via getAfter().
  batch.update(refs(invite.familyId).family,{memberUid:uid});batch.set(at('familyMemberships',uid),{familyId:invite.familyId,role:'member',enabled:true});batch.update(inviteRef(invite.familyId,invite.secret),{status:'redeemed',redeemedBy:uid});batch.set(proofRef(uid),{familyId:invite.familyId,inviteId:invite.secret});
  await batch.commit();need(auth.currentUser?.uid===uid,'account-changed');const id=await verifiedIdentity();need(id.uid===uid&&id.familyId===invite.familyId&&id.role==='member','not-a-member');return id
 }
 async function managementStatus(identity){need(managementEnabled,'management-unverified');const id=await recheck(identity);need(canManage(id),'owner-required');const raw=getData(await readServer(refs(id.familyId).family));need(keys(raw,['ownerUid','memberUid','active'])&&(id.role==='owner'?raw.ownerUid===id.uid:raw.ownerUid!==id.uid)&&raw.active===true&&(raw.memberUid===null||uidOk(raw.memberUid))&&raw.memberUid!==id.uid,'owner-required');need(auth.currentUser?.uid===id.uid,'account-changed');const invite=invitesEnabled?await inviteInfo(id.familyId):null;need(auth.currentUser?.uid===id.uid,'account-changed');return {memberUid:raw.memberUid,...(invitesEnabled?{invite}:{}),...(ownerDevicesEnabled&&id.role==='owner'?{ownerDevice:await ownerDeviceStatus(id)}:{})}}
 async function changeMember({identity,targetUid,confirmed=false,remove=false}){need(managementEnabled,'management-unverified');need(confirmed===true&&uidOk(targetUid),'confirmation-required');const id=await recheck(identity);need(canManage(id)&&(id.role==='owner'||remove)&&targetUid!==id.uid,'owner-required');const fref=refs(id.familyId).family,ownerRef=at('familyMemberships',id.uid),targetRef=at('familyMemberships',targetUid);
  await sdk.runTransaction(db,async tx=>{const f=await transactionIdentity(tx,id);need(canManage(id)&&(id.role==='owner'||remove),'owner-required');need(remove?f.memberUid===targetUid:f.memberUid===null,remove?'member-changed':'member-slot-occupied');
   // Intentionally never read the target mapping. Rules enforce prior absent/same-family disabled/enabled state and atomic pair.
   tx.set(fref,{ownerUid:f.ownerUid,memberUid:remove?null:targetUid,active:true});tx.set(targetRef,{familyId:id.familyId,role:'member',enabled:!remove});
  });
  const status=await managementStatus(id);return {...status,operationConfirmed:status.memberUid===(remove?null:targetUid)}
 }
 const deviceBinding=fid=>at('familiesV1',fid,'ownerDevice','current'),deviceSlot=fid=>at('familiesV1',fid,'ownerDeviceInviteSlot','current'),deviceInvite=(fid,secret)=>at('familiesV1',fid,'ownerDeviceInvites',secret);
 async function ownerDeviceStatus(id){need(ownerDevicesEnabled&&id.role==='owner','owner-required');const binding=getData(await readServer(deviceBinding(id.familyId))),slot=getData(await readServer(deviceSlot(id.familyId)));need(binding===null||keys(binding,['uid','inviteId'])&&(binding.uid===null&&binding.inviteId===null||uidOk(binding.uid)&&inviteSecretOk(binding.inviteId)),'invite-invalid');let invite={status:'none',expiresAt:null};if(slot!==null)invite=publicInvite(getData(await readServer(deviceInvite(id.familyId,slotSecret(slot)))));await recheck(id);return {occupied:!!binding?.uid,invite}}
 async function issueOwnerDeviceInvite({identity,confirmed=false}={}){need(ownerDevicesEnabled&&confirmed===true,'confirmation-required');const id=await recheck(identity);need(id.role==='owner','owner-required');const secret=makeInviteSecret(),code=formatOwnerDeviceInvitation(id.familyId,secret),s=deviceSlot(id.familyId),r=deviceInvite(id.familyId,secret),expiresAt=sdk.Timestamp.fromMillis(now()+INVITE_TTL_MS);await sdk.runTransaction(db,async tx=>{await transactionIdentity(tx,id);await tx.get(s);tx.set(s,{secret});tx.set(r,{status:'open',createdAt:sdk.serverTimestamp(),expiresAt,redeemedBy:null})});const status=await managementStatus(id),slot=getData(await readServer(s));need(status.ownerDevice?.invite?.status==='open'&&slotSecret(slot)===secret&&auth.currentUser?.uid===id.uid,'invite-changed');return {...status,code}}
 async function revokeOwnerDevice({identity,confirmed=false,cancelOnly=false}={}){need(ownerDevicesEnabled&&confirmed===true,'confirmation-required');const id=await recheck(identity);need(id.role==='owner','owner-required');await sdk.runTransaction(db,async tx=>{await transactionIdentity(tx,id);const b=deviceBinding(id.familyId),s=deviceSlot(id.familyId),binding=getData(await tx.get(b)),slot=getData(await tx.get(s));let ref=null,invite=null;if(slot!==null){ref=deviceInvite(id.familyId,slotSecret(slot));invite=getData(await tx.get(ref))}if(invite&&publicInvite(invite).status==='open')tx.update(ref,{status:'cancelled'});if(!cancelOnly&&binding?.uid)tx.set(b,{uid:null,inviteId:null})});return managementStatus(id)}
 async function redeemOwnerDeviceInvite(value){need(ownerDevicesEnabled,'invite-unverified');const token=parseOwnerDeviceInvitation(value),{uid,provider}=await tokenUid();need(token&&provider===ANONYMOUS_PROVIDER,'invite-anonymous-required');need(typeof sdk.writeBatch==='function','invite-unverified');const batch=sdk.writeBatch(db);need(auth.currentUser?.uid===uid,'account-changed');batch.set(deviceBinding(token.familyId),{uid,inviteId:token.secret});batch.set(deviceMap(uid),{familyId:token.familyId,role:'owner-device',enabled:true});batch.update(deviceInvite(token.familyId,token.secret),{status:'redeemed',redeemedBy:uid});await batch.commit();const id=await verifiedIdentity();need(id.uid===uid&&id.familyId===token.familyId&&id.role==='owner-device','not-a-member');return id}
 const attachMember=options=>changeMember({...options,remove:false});
 const revokeMember=options=>changeMember({...options,remove:true});
 async function signIn(){need(typeof sdk.GoogleAuthProvider==='function'&&typeof sdk.signInWithPopup==='function','sign-in-unavailable');const provider=new sdk.GoogleAuthProvider();await sdk.signInWithPopup(auth,provider);return verifiedIdentity()}
 async function signOut(){need(typeof sdk.signOut==='function','sign-out-unavailable');await sdk.signOut(auth)}
 return Object.freeze({verifiedIdentity,read,watchState,commit,inspectPending,signIn,signOut,managementEnabled,managementStatus,attachMember,revokeMember,invitesEnabled,issueInvite,cancelInvite,redeemInvite,ownerDevicesEnabled,issueOwnerDeviceInvite,revokeOwnerDevice})
}
