// Firebase modular SDK adapter candidate. No SDK import, initialization, real network,
// or production connection is performed by this module. Gate stays closed pending
// authorized project/Auth/Rules verification and emulator/two-account tests.
import {encodeBundle,decodeBundle,MAX_BUNDLE_BYTES} from './family-bundle.mjs';
import {GOOGLE_PROVIDER,verifiedFamilyProvider} from './family-auth-claims.mjs';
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
export async function fingerprintPayload(payload){
 need(typeof payload==='string'&&new TextEncoder().encode(payload).byteLength<=MAX_BUNDLE_BYTES,'payload-too-large');
 need(!!globalThis.crypto?.subtle,'crypto-unavailable');const digest=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(payload));return [...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('').toUpperCase()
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
const sameIdentity=(a,b)=>a?.uid===b?.uid&&a?.familyId===b?.familyId&&a?.role===b?.role;
export function productionFamilyAdapterStatus(){const enabled=gateAvailable();return {enabled,mode:enabled?'available':'blocked',reason:enabled?'Войдите своей учётной записью, затем проверьте доступ.':'Семейный доступ недоступен на этом адресе или пока не включён.'}}
export function createProductionFirestoreAdapter(options={}){
 need(gateAvailable()&&PRODUCTION_GATE.projectId,'production-unverified');
 return makeAdapter({...options,projectId:PRODUCTION_GATE.projectId,allowSleep:false,managementEnabled:MANAGEMENT_GATE});
}
// Explicit injected test SDK only: never bound to browser UI or actual Firebase project.
export function createFirestoreAdapterFixture({syntheticOnly=false,...options}={}){need(syntheticOnly===true,'synthetic-only');return makeAdapter(options)}
function makeAdapter({sdk,auth,db,projectId,allowSleep=true,managementEnabled=false}){
 need(sdk&&auth&&db&&typeof projectId==='string'&&projectId.length,'adapter-config');
 for(const k of ['doc','getDocFromServer','runTransaction','getIdTokenResult'])need(typeof sdk[k]==='function','adapter-config');
 const noSleep=b=>{need(allowSleep||b===null||b?.sleep===null,'sleep-separate');return b};
 const at=(...segments)=>sdk.doc(db,...segments);
 const getData=s=>s?.exists?.()?s.data():null;
 async function tokenUid(){const user=auth.currentUser;need(user&&uidOk(user.uid),'sign-in-required');
  const token=await sdk.getIdTokenResult(user,true),c=token?.claims,provider=verifiedFamilyProvider(c,user.uid,projectId);need(provider,'verified-google-required');need(auth.currentUser?.uid===user.uid,'account-changed');return {uid:user.uid,provider}}
 async function verifiedIdentity(){const {uid,provider}=await tokenUid(),m=getData(await sdk.getDocFromServer(at('familyMemberships',uid)));need(keys(m,['familyId','role','enabled'])&&familyOk(m.familyId)&&m.enabled===true&&['owner','member'].includes(m.role),'not-a-member');need(m.role==='member'||m.role==='owner'&&provider===GOOGLE_PROVIDER,'owner-google-required');const f=getData(await sdk.getDocFromServer(at('familiesV1',m.familyId)));const result=checkMembership(uid,m,f);need(auth.currentUser?.uid===uid,'account-changed');return result}
 async function recheck(expected){const identity=await verifiedIdentity();need(sameIdentity(identity,expected),'account-or-family-changed');return identity}
 const refs=fid=>({state:at('familiesV1',fid,'state','current'),family:at('familiesV1',fid)});
 async function read(identity){const id=await recheck(identity),raw=getData(await sdk.getDocFromServer(refs(id.familyId).state));need(auth.currentUser?.uid===id.uid,'account-changed');const result=raw===null?{revision:0,bundle:null}:await validateEnvelope(raw);need(auth.currentUser?.uid===id.uid,'account-changed');noSleep(result.bundle);return result}
 async function commit({identity,baseRevision,bundle,opId}){
  const id=await recheck(identity);need(revOk(baseRevision)&&baseRevision<Number.MAX_SAFE_INTEGER&&opOk(opId),'invalid-operation');
  noSleep(bundle);const payload=encodeBundle(bundle),fingerprint=await fingerprintPayload(payload),paths=refs(id.familyId),receiptRef=at('familiesV1',id.familyId,'receipts',opId),memberRef=at('familyMemberships',id.uid);
  const localReceipt={schema:1,revision:baseRevision+1,authorUid:id.uid,opId,fingerprint};
  let result;try{result=await sdk.runTransaction(db,async tx=>{
   // Every read precedes any write. Rules independently enforce membership and atomic pairing.
   const m=getData(await tx.get(memberRef)),f=getData(await tx.get(paths.family)),actual=checkMembership(id.uid,m,f);need(sameIdentity(actual,id)&&auth.currentUser?.uid===id.uid,'account-or-family-changed');
   const old=getData(await tx.get(paths.state)),prior=getData(await tx.get(receiptRef));
   const current=old===null?{revision:0,bundle:null}:await validateEnvelope(old);noSleep(current.bundle);
   if(prior!==null){need(receiptValid(prior)&&prior.authorUid===id.uid&&prior.opId===opId&&prior.revision===localReceipt.revision&&prior.fingerprint===fingerprint,'operation-reused');need(current.revision>=prior.revision,'invalid-receipt');return {status:'committed',revision:prior.revision,idempotent:true}}
   if(current.revision!==baseRevision)return {status:'conflict',remote:current};
   tx.set(paths.state,{...localReceipt,payload});tx.set(receiptRef,localReceipt);
   return {status:'committed',revision:localReceipt.revision,idempotent:false};
  })}catch(err){
   // Rules may reject a just-stale write before the SDK retries the transaction.
   // Never interpret denial as conflict until fresh server membership and exact identity
   // are established; revoked/outsider/network failures must remain hard failures.
   if(!['permission-denied','aborted','firestore/permission-denied','firestore/aborted'].includes(err?.code))throw err;
   await recheck(id);
   const raw=getData(await sdk.getDocFromServer(paths.state)),prior=getData(await sdk.getDocFromServer(receiptRef));
   const current=raw===null?{revision:0,bundle:null}:await validateEnvelope(raw);noSleep(current.bundle);
   await recheck(id);
   if(prior!==null){need(receiptValid(prior)&&prior.authorUid===id.uid&&prior.opId===opId&&prior.revision===localReceipt.revision&&prior.fingerprint===fingerprint,'operation-reused');need(current.revision>=prior.revision,'invalid-receipt');result={status:'committed',revision:prior.revision,idempotent:true}}
   else if(current.revision!==baseRevision)result={status:'conflict',remote:current};
   else throw err
  }
  need(auth.currentUser?.uid===id.uid,'account-changed');return result;
 }
 async function managementStatus(identity){need(managementEnabled,'management-unverified');const id=await recheck(identity);need(id.role==='owner','owner-required');const raw=getData(await sdk.getDocFromServer(refs(id.familyId).family));need(keys(raw,['ownerUid','memberUid','active'])&&raw.ownerUid===id.uid&&raw.active===true&&(raw.memberUid===null||uidOk(raw.memberUid))&&raw.memberUid!==id.uid,'owner-required');need(auth.currentUser?.uid===id.uid,'account-changed');return {memberUid:raw.memberUid}}
 async function changeMember({identity,targetUid,confirmed=false,remove=false}){need(managementEnabled,'management-unverified');need(confirmed===true&&uidOk(targetUid),'confirmation-required');const id=await recheck(identity);need(id.role==='owner'&&targetUid!==id.uid,'owner-required');const fref=refs(id.familyId).family,ownerRef=at('familyMemberships',id.uid),targetRef=at('familyMemberships',targetUid);
  await sdk.runTransaction(db,async tx=>{const m=getData(await tx.get(ownerRef)),f=getData(await tx.get(fref));const actual=checkMembership(id.uid,m,f);need(sameIdentity(id,actual)&&actual.role==='owner'&&auth.currentUser?.uid===id.uid,'owner-required');need(remove?f.memberUid===targetUid:f.memberUid===null,remove?'member-changed':'member-slot-occupied');
   // Intentionally never read the target mapping. Rules enforce prior absent/same-family disabled/enabled state and atomic pair.
   tx.set(fref,{ownerUid:id.uid,memberUid:remove?null:targetUid,active:true});tx.set(targetRef,{familyId:id.familyId,role:'member',enabled:!remove});
  });
  const status=await managementStatus(id);return {...status,operationConfirmed:status.memberUid===(remove?null:targetUid)}
 }
 const attachMember=options=>changeMember({...options,remove:false});
 const revokeMember=options=>changeMember({...options,remove:true});
 async function signIn(){need(typeof sdk.GoogleAuthProvider==='function'&&typeof sdk.signInWithPopup==='function','sign-in-unavailable');const provider=new sdk.GoogleAuthProvider();await sdk.signInWithPopup(auth,provider);return verifiedIdentity()}
 async function signOut(){need(typeof sdk.signOut==='function','sign-out-unavailable');await sdk.signOut(auth)}
 return Object.freeze({verifiedIdentity,read,commit,signIn,signOut,managementEnabled,managementStatus,attachMember,revokeMember})
}
