import test from 'node:test';
import assert from 'node:assert/strict';
import {waitStage,acquirePersonalLock,isTransientSyncError,retryDelay,stageError} from '../js/family-network.mjs';
import {createFirestoreAdapterFixture,fingerprintPayload} from '../js/family-firestore-adapter.mjs';
import {emptyBundle,PERSONAL_KEYS,encodeBundle,validateBundle} from '../js/family-bundle.mjs';
import {createFamilySyncController,FAMILY_AUTO_KEY,FAMILY_BASE_KEY,FAMILY_PENDING_KEY} from '../js/family-sync-controller.mjs';
import {familySyncPresentation,familyCompactPresentation} from '../js/family-sync-ui.mjs';
const UID='syntheticOwner',FID='synthetic-family-1234567890',PROJECT='demo-v22',identity={uid:UID,familyId:FID,role:'owner'};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
const T=Date.UTC(2026,11,30,7),DAY=86400000,H=3600000;
function bundle(){const b=emptyBundle();b.sleep={S:{win:[120,150,180],nap:[60,60],custom:true},ST:{events:[T],over:{},nw:[],qw:[],nl:[]},AR:[{ev:[T-DAY,T-DAY+H,T-DAY+2*H,T-DAY+4*H,T-DAY+5*H,T-DAY+13*H],nightEnd:T,win:[120,150,180],nap:[60,60],over:{},nw:[],qw:[],nl:[]}]};return validateBundle(b)}
function adapterFixture(){
 const docs=new Map([['familyMemberships/'+UID,{familyId:FID,role:'owner',enabled:true}],['familiesV1/'+FID,{ownerUid:UID,memberUid:null,active:true}]]),force=[],auth={currentUser:{uid:UID}};
 let hangRead=false,hangToken=false,lateAck=null,beforeTx=null,metadata=null,writes=0,transactions=0;const get=k=>({exists:()=>docs.has(k),data:()=>structuredClone(docs.get(k)),metadata});
 const sdk={doc:(_,...s)=>s.join('/'),getIdTokenResult:async(u,f)=>{force.push(f);if(hangToken)return new Promise(()=>{});return {claims:{sub:u.uid,aud:PROJECT,iss:'https://securetoken.google.com/'+PROJECT,email_verified:true,firebase:{sign_in_provider:'google.com'}}}},getDocFromServer:async k=>{if(hangRead)return new Promise(()=>{});return get(k)},runTransaction:async(_,fn)=>{transactions++;if(beforeTx)await beforeTx.promise;const staged=[];const r=await fn({get:async k=>get(k),set:(k,v)=>staged.push([k,structuredClone(v)])});for(const [k,v] of staged){docs.set(k,v);writes++}if(lateAck)await lateAck.promise;return r}};
 const a=createFirestoreAdapterFixture({syntheticOnly:true,sdk,auth,db:{},projectId:PROJECT,readTimeoutMs:25,commitTimeoutMs:45});
 return {a,docs,force,hangRead:v=>hangRead=v,hangToken:v=>hangToken=v,stallAck:()=>lateAck=deferred(),stallBefore:()=>beforeTx=deferred(),setMetadata:v=>metadata=v,get writes(){return writes},get transactions(){return transactions}};
}
const q=(rev,b=emptyBundle(),i=1)=>({identity,baseRevision:rev,bundle:b,opId:'synthetic-v22-op-0000000'+i});
test('read-only deadline releases caller, late result/rejection does not resume control flow',async()=>{const d=deferred();await assert.rejects(waitStage(()=>d.promise,'state-read',10),{code:'sync-timeout',stage:'state-read'});d.reject(Error('late'));await pause(1)});
test('waiting Web Lock cancels queued request only; acquired callback retains lock until completion',async()=>{
 let acquired=false;const locks={request:(_,options,fn)=>new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new DOMException('abort','AbortError')),{once:true}))};
 await assert.rejects(acquirePersonalLock('safe',()=>{acquired=true},{locks,timeoutMs:10}),{code:'lock-timeout'});assert.equal(acquired,false);
 const immediate={request:async(_,options,fn)=>{const r=await fn();assert.equal(options.signal.aborted,false);return r}};
 assert.equal(await acquirePersonalLock('safe',async()=>{await pause(20);return 123},{locks:immediate,timeoutMs:5}),123);
});
test('ordinary token validation uses SDK cached token; still read server membership and retry timed-out token/read',async()=>{
 const f=adapterFixture();await f.a.verifiedIdentity();assert.deepEqual(f.force,[false]);f.hangToken(true);await assert.rejects(f.a.verifiedIdentity(),{code:'sync-timeout',stage:'auth-token'});f.hangToken(false);f.hangRead(true);await assert.rejects(f.a.verifiedIdentity(),{code:'sync-timeout',stage:'membership'});f.hangRead(false);assert.equal((await f.a.verifiedIdentity()).role,'owner');assert(f.force.every(v=>v===false));assert.equal(f.writes,0)
});
test('ambiguous transaction acknowledgment recovered by exact receipt without second transaction; then next operation succeeds',async()=>{
 const f=adapterFixture();const wait=f.stallAck();const req=q(0);await assert.rejects(f.a.commit(req),{code:'sync-timeout',stage:'commit-confirmation'});assert.equal(f.transactions,1);assert.equal(f.writes,2);
 const r=await f.a.commit(req);assert.equal(r.status,'committed');assert.equal(r.revision,1);assert.equal(f.transactions,1);wait.resolve();await pause(1);const next=await f.a.commit(q(1,emptyBundle(),2));assert.equal(next.revision,2);assert.equal(f.transactions,2);assert.equal(f.writes,4);
});
function controllerFixture(){
 const base=bundle(),m=new Map(Object.entries(Object.fromEntries(Object.entries(PERSONAL_KEYS).map(([k,key])=>[key,JSON.stringify(base[k])]))));m.set(FAMILY_AUTO_KEY,JSON.stringify({version:1,...identity}));m.set(FAMILY_BASE_KEY,JSON.stringify({version:1,...identity,revision:1,payload:encodeBundle(base),savedAt:1}));const storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};let error=null,reads=0,management=deferred(),remote=base,revision=1,commits=0;
 const adapter={managementEnabled:true,verifiedIdentity:async()=>identity,read:async()=>{reads++;if(error)throw error;return {revision,bundle:structuredClone(remote)}},commit:async req=>{commits++;revision++;remote=req.bundle;return {status:'committed',revision}},inspectPending:async()=>({status:'missing'}),managementStatus:async()=>management.promise};
 const c=createFamilySyncController({adapter,storage,withLock:fn=>fn(),sleepEnabled:true,sleepReady:()=>true,autoReady:()=>true,makeId:()=> 'synthetic-v22-operation-00001'});return {c,storage,setError:v=>error=v,management,get reads(){return reads},get commits(){return commits}};
}
test('retryable resource limit, deadline, lock and quota failure never become terminal or false green; next automatic cycle succeeds',async()=>{
 const f=controllerFixture();await f.c.connect();for(const e of [stageError('resource-exhausted','state-read'),stageError('sync-timeout','state-read'),stageError('lock-timeout','lock'),new DOMException('quota','QuotaExceededError')]){f.setError(e);await f.c.autoSync();const v=f.c.view();assert.equal(v.phase,'retry');assert(v.retryable);assert.equal(v.busy,false);assert.equal(familyCompactPresentation({view:v}).kind,'amber');assert.match(familySyncPresentation({view:v}).label,/Повторяем/);f.setError(null);await f.c.autoSync();assert.equal(f.c.view().phase,'synced')}assert.equal(f.commits,0);assert.equal(f.storage.getItem(FAMILY_PENDING_KEY),null);assert.equal(retryDelay(10),60000)
});
test('read-only management hanging does not occupy family sync busy or prevent regular records from committing',async()=>{
 const f=controllerFixture();await f.c.connect();const management=f.c.refreshManagement();await pause(0);assert.equal(f.c.view().busy,false);const sleep=JSON.parse(f.storage.getItem(PERSONAL_KEYS.sleep));sleep.ST.events.push(T+H,T+2*H);f.storage.setItem(PERSONAL_KEYS.sleep,JSON.stringify(sleep));await f.c.autoSync();assert.equal(f.c.view().phase,'synced');assert.equal(f.commits,1);f.management.resolve({memberUid:null});await management;assert.equal(f.c.view().phase,'synced')
});
test('permission denied stays blocked, no endless retry, preserved local data',async()=>{const f=controllerFixture();await f.c.connect();f.setError(stageError('permission-denied','state-read'));await f.c.autoSync();assert.equal(f.c.view().role,null);assert.equal(f.c.view().phase,'error');assert.equal(f.c.view().retryable,false);const n=f.reads;await f.c.autoSync();assert.equal(f.reads,n);assert.equal(f.commits,0)});

test('no server confirmation from cache or local overlay; later server-only metadata accepted',async()=>{const f=adapterFixture();for(const m of [{fromCache:true,hasPendingWrites:false},{fromCache:false,hasPendingWrites:true}]){f.setMetadata(m);await assert.rejects(f.a.verifiedIdentity(),{code:'server-unconfirmed',stage:'membership'})}f.setMetadata({fromCache:false,hasPendingWrites:false});assert.equal((await f.a.verifiedIdentity()).role,'owner');assert.equal(f.writes,0)});
test('unresolved in-flight transaction refuses different operation, retries exact one only; no new CAS until receipt',async()=>{const f=adapterFixture(),before=f.stallBefore(),req=q(0);await assert.rejects(f.a.commit(req),{code:'sync-timeout'});assert.equal(f.transactions,1);assert.equal(f.writes,0);await assert.rejects(f.a.commit(q(0,emptyBundle(),2)),{code:'commit-pending'});await assert.rejects(f.a.commit(req),{code:'sync-timeout'});assert.equal(f.transactions,1);before.resolve();await pause(1);const got=await f.a.commit(req);assert.equal(got.revision,1);assert.equal(f.writes,2)});
