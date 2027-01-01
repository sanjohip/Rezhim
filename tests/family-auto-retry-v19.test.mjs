import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyBundle,validateBundle,encodeBundle,decodeBundle,mergeBundles,PERSONAL_KEYS,capturePersonalBundle,applyBundleLocal} from '../js/family-bundle.mjs';
import {mergeSharedSleep} from '../js/family-sleep.mjs';
import {createFamilySyncController,FAMILY_AUTO_KEY,FAMILY_BASE_KEY,FAMILY_PENDING_KEY} from '../js/family-sync-controller.mjs';
import {snapshot,localDate} from '../meals/model.mjs';
const DAY=86400000,H=3600000,T=Date.UTC(2026,11,30,7),FID='synthetic_family_000000000001',OWNER={uid:'owner-fixture',familyId:FID,role:'owner'},PARTNER={uid:'partner-fixture',familyId:FID,role:'member'};
const copy=structuredClone;
function fixture(){const S={win:[120,150,180],nap:[60,60],custom:true},AR=Array.from({length:46},(_,i)=>{const a=T-DAY*(i+1);return {ev:[a,a+H,a+2*H,a+4*H,a+5*H,a+13*H],nightEnd:a+DAY,win:[120,150,180],nap:[60,60],over:{},nw:[],qw:[],nl:[]}});return {...emptyBundle(),sleep:{S,ST:{events:[T,T+H,T+2*H],over:{},nw:[],qw:[],nl:[]},AR}}}
function meal(b,id,note='fixture'){const f=b.meals.foods[0];b.meals.entries.push({id,date:localDate(T),meal:'breakfast',kind:'actual',time:'08:00',items:[f.id],note,intake:'all',snapshot:snapshot([f.id],b.meals.foods),planId:null});return validateBundle(b)}
function storage(id,b,{auto=true}={}){const m=new Map(),api={m,getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};for(const [k,key] of Object.entries(PERSONAL_KEYS))m.set(key,JSON.stringify(b[k]));m.set(FAMILY_BASE_KEY,JSON.stringify({version:1,...id,revision:1,payload:encodeBundle(b),savedAt:1}));if(auto)m.set(FAMILY_AUTO_KEY,JSON.stringify({version:1,...id}));return api}
const write=(s,key,val)=>s.setItem(PERSONAL_KEYS[key],JSON.stringify(val));
const read=(s,key)=>JSON.parse(s.getItem(PERSONAL_KEYS[key]));
function mutate(s,cb){const b=capturePersonalBundle(s,{includeSleep:true,allowPausedLegacy:true}).bundle;cb(b);for(const [k,v] of Object.entries(PERSONAL_KEYS))s.setItem(v,JSON.stringify(b[k]))}
function server(base){let revision=1,bundle=copy(base),receipts=new Map(),commits=0,online=true,drop=false,dropBefore=false,priorRace=null,afterCommit=null;
 return {get revision(){return revision},get bundle(){return copy(bundle)},get commits(){return commits},setOnline:v=>online=v,dropAck:()=>drop=true,dropBefore:()=>dropBefore=true,race:fn=>priorRace=fn,afterCommit:fn=>afterCommit=fn,
  adapter:id=>({verifiedIdentity:async()=>{if(!online)throw Object.assign(Error('offline'),{code:'unavailable'});return id},read:async()=>({revision,bundle:copy(bundle)}),
   commit:async q=>{commits++;if(dropBefore){dropBefore=false;throw Object.assign(Error("offline"),{code:"unavailable"})}if(priorRace){bundle=priorRace(copy(bundle));priorRace=null;revision++}if(receipts.has(q.opId))return receipts.get(q.opId);if(q.baseRevision!==revision)return {status:'conflict'};bundle=copy(q.bundle);revision++;const r={status:'committed',revision};receipts.set(q.opId,r);if(afterCommit){const fn=afterCommit;afterCommit=null;fn()}if(drop){drop=false;throw Object.assign(Error('offline'),{code:'unavailable'})}return r},
   inspectPending:async q=>receipts.get(q.opId)||{status:'missing'},
   signOut:async()=>{}})};
}
let ix=0;function ctl(a,id,s,ready=()=>true){return createFamilySyncController({adapter:a.adapter(id),storage:s,sleepEnabled:true,sleepReady:()=>true,autoReady:ready,withLock:async f=>f(),makeId:()=>('synthetic_operation_'+String(++ix).padStart(10,'0'))})}

import {familyCompactPresentation as compact} from '../js/family-sync-ui.mjs';
test('automatic preview stays listener eligible and retries only on changed safe facts',async()=>{
 const b=validateBundle(fixture()),a=server(b),sa=storage(OWNER,b),sb=storage(PARTNER,b),ca=ctl(a,OWNER,sa),cb=ctl(a,PARTNER,sb);await ca.connect();await cb.connect();
 mutate(sa,x=>x.sleep.ST.events[1]+=60000);mutate(sb,x=>x.sleep.ST.events[1]+=120000);
 await ca.autoSync();await cb.autoSync();assert.equal(cb.view().phase,'preview');assert.equal(cb.view().autoPreview,true);assert.equal(read(sb,'sleep').ST.events[1],T+H+120000);const rev=a.revision,commits=a.commits;await cb.autoSync();assert.equal(a.revision,rev);assert.equal(a.commits,commits);assert.equal(cb.view().phase,'preview');
 mutate(sa,x=>x.sleep.ST.events[1]=T+H+120000);await ca.autoSync();await cb.autoSync();assert.equal(cb.view().phase,'synced');assert.equal(cb.view().autoPreview,false);assert.equal(read(sb,'sleep').AR.length,46);
});
test('manual preview, explicit backup and current true conflict are not automatically replaced',async()=>{
 for(const manual of ['prepare','backup']){
 const b=validateBundle(fixture()),a=server(b),sa=storage(OWNER,b),sb=storage(PARTNER,b),ca=ctl(a,OWNER,sa),cb=ctl(a,PARTNER,sb);await ca.connect();await cb.connect();
 mutate(sa,x=>x.sleep.ST.events[1]+=60000);mutate(sb,x=>x.sleep.ST.events[1]+=120000);await ca.autoSync();await cb.autoSync();assert.equal(cb.view().phase,'preview');
 if(manual==='prepare')await cb.prepare();else cb.localBackup();assert.equal(cb.view().autoPreview,false);
 mutate(sa,x=>x.sleep.ST.events[1]=T+H+120000);await ca.autoSync();await cb.autoSync();assert.equal(cb.view().phase,'preview');assert.equal(read(sb,'sleep').AR.length,46);
 }
});
test('auto preview re-evaluates changed local revision but never applies over edit',async()=>{
 const b=validateBundle(fixture()),a=server(b),sa=storage(OWNER,b),sb=storage(PARTNER,b),ca=ctl(a,OWNER,sa);let ready=true;const cb=ctl(a,PARTNER,sb,()=>ready);await ca.connect();await cb.connect();
 mutate(sa,x=>x.sleep.ST.events[1]+=60000);mutate(sb,x=>x.sleep.ST.events[1]+=120000);await ca.autoSync();await cb.autoSync();assert.equal(cb.view().phase,'preview');
 mutate(sa,x=>{x.sleep.ST.events[1]=T+H+120000;x.meals=meal(x,'meal1').meals});await ca.autoSync();ready=false;
 await cb.autoSync();assert.equal(cb.view().phase,'deferred');assert.equal(read(sb,'meals').entries.length,0);ready=true;
 await cb.autoSync();assert.equal(cb.view().phase,'synced');assert.equal(read(sb,'meals').entries[0].id,'meal1');assert.equal(read(sb,'sleep').AR.length,46);
});
test('compact labels distinguish a transport queue from editor deferral and a real review',()=>{
 const view={role:'member',autoEnabled:true,phase:'pending',lastSuccessfulAt:1},local={kind:'dirty'};
 assert.deepEqual(compact({view,local}),{kind:'amber',label:'Синхронизация…'});
 assert.deepEqual(compact({view:{...view,phase:'deferred',reason:'Сначала закройте редактор'},local}),{kind:'amber',label:'Сохраните изменения'});
 assert.deepEqual(compact({view:{...view,phase:'deferred',reason:'Есть новые записи'},local}),{kind:'amber',label:'Синхронизация…'});
 assert.deepEqual(compact({view:{...view,phase:'preview'},local}),{kind:'amber',label:'Ожидает сверки'});
 assert.deepEqual(compact({view,local,online:false}),{kind:'red',label:'Локальная версия'});
});

test('manual transfer interrupted before commit is recovered automatically after restart, exact original queue preserved',async()=>{
 const b=validateBundle(fixture()),a=server(b),s=storage(OWNER,b),ca=ctl(a,OWNER,s);await ca.connect();mutate(s,x=>{x.meals=meal(x,'manual-first').meals});await ca.prepare();ca.localBackup();ca.remoteBackup();a.dropBefore();await ca.confirm({backupConfirmed:true});assert.equal(ca.view().phase,'offline');const old=s.getItem(FAMILY_PENDING_KEY);assert(old);assert.equal(a.revision,1);
 const cb=ctl(a,OWNER,s);await cb.connect();await cb.autoSync();assert.equal(cb.view().phase,'synced');assert.equal(a.revision,2);assert.equal(a.bundle.meals.entries[0].id,'manual-first');assert.equal(a.bundle.sleep.AR.length,46);assert.equal(s.getItem(FAMILY_PENDING_KEY),null);const backup=[...s.m].find(([k])=>k.startsWith('rezhim-family-legacy-recovery-v19-'));assert(backup);assert.equal(JSON.parse(backup[1]).pending,old);
});

import {mergeBundles as merge17} from '../js/family-bundle-proof-v17.mjs';
import {fingerprintPayload} from '../js/family-firestore-adapter.mjs';
for(const committed of [false,true])for(const advanced of [false,true])test('V17 undo migration through full controller '+JSON.stringify({committed,advanced}),async()=>{
 const b=validateBundle(fixture()),a=server(b),s=storage(OWNER,b);
 mutate(s,x=>{x.sleep.ST.events.pop();x.meals=meal(x,'legacy-meal').meals});const cap=capturePersonalBundle(s,{includeSleep:true,allowPausedLegacy:true}),old=merge17({local:cap.bundle,remote:b,base:b});assert.equal(old.status,'ready');assert.equal(old.bundle.sleep.ST.events.length,3);
 const q={version:1,...OWNER,baseRevision:1,opId:'synthetic_v17_operation_00001',payload:encodeBundle(old.bundle),localFingerprint:await fingerprintPayload(encodeBundle(cap.bundle)),includeSleep:true},raw=JSON.stringify(q);
 s.setItem(FAMILY_PENDING_KEY,raw);s.setItem('rezhim-family-auto-backup-v1',JSON.stringify({version:1,local:encodeBundle(cap.bundle),raw:cap.guard,remote:encodeBundle(b),revision:1}));
 if(committed)await a.adapter(OWNER).commit({identity:OWNER,baseRevision:1,opId:q.opId,bundle:old.bundle});
 if(advanced){const latest=a.bundle;await a.adapter(PARTNER).commit({identity:PARTNER,baseRevision:a.revision,opId:'synthetic_peer_operation_00001',bundle:meal(latest,'peer-meal')})}
 const c=ctl(a,OWNER,s);await c.connect();await c.autoSync();assert.equal(c.view().phase,'synced');assert.equal(s.getItem(FAMILY_PENDING_KEY),null);assert.equal(read(s,'sleep').ST.events.length,2);assert.equal(a.bundle.sleep.ST.events.length,2);assert.equal(a.bundle.sleep.AR.length,46);assert.equal(a.bundle.meals.entries.length,advanced?2:1);assert.equal([...s.m].find(([k])=>k.startsWith('rezhim-family-legacy-recovery-v19-'))?.[1]!==undefined,true);
});
test('rolled device with updated common base accepts later correction from offline old active day',async()=>{
 const b=fixture();b.sleep.ST.events=[T,T+H,T+2*H,T+4*H,T+5*H,T+13*H];
 const base=validateBundle(b),a=server(base),sa=storage(OWNER,base),sb=storage(PARTNER,base),ca=ctl(a,OWNER,sa),cb=ctl(a,PARTNER,sb);await ca.connect();await cb.connect();
 a.setOnline(false);mutate(sb,x=>x.sleep.ST.events[1]+=120000);await cb.autoSync();assert.equal(cb.view().phase,'offline');
 a.setOnline(true);mutate(sa,x=>{const s=x.sleep;s.AR.unshift({ev:[...s.ST.events],nightEnd:T+DAY,win:[...s.S.win],nap:[...s.S.nap],over:copy(s.ST.over),nw:[...s.ST.nw],qw:[...s.ST.qw],nl:[...s.ST.nl]});s.ST={events:[T+DAY],over:{},nw:[],qw:[],nl:[]}});await ca.autoSync();assert.equal(ca.view().phase,'synced');assert.equal(a.revision,2);assert.equal(JSON.parse(sa.getItem(FAMILY_BASE_KEY)).revision,2);assert.equal(read(sa,'sleep').AR[0].ev[1],T+H);
 await cb.autoSync();assert.equal(cb.view().phase,'synced');assert.equal(a.revision,3);assert.equal(read(sb,'sleep').AR[0].ev[1],T+H+120000);assert.equal(read(sb,'sleep').AR.length,47);
 await ca.autoSync();assert.equal(ca.view().phase,'synced');assert.equal(read(sa,'sleep').AR[0].ev[1],T+H+120000);assert.deepEqual(read(sa,'sleep'),read(sb,'sleep'));assert.deepEqual(read(sa,'sleep').AR.slice(1),base.sleep.AR);assert.equal(sa.getItem(FAMILY_PENDING_KEY),null);assert.equal(sb.getItem(FAMILY_PENDING_KEY),null);assert([...sa.m.keys()].some(k=>k.startsWith('rezhim-sleep-pre-family-v1-')));
});
