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
test('trusted wake, mark, nudge, exact morning-archive linked correction and ordinary undo retain all 46 archived days',()=>{
 const b=fixture(),l=copy(b);l.sleep.ST.events[0]+=60000;l.sleep.AR[0].nightEnd+=60000;l.sleep.ST.events[1]+=120000;l.sleep.ST.over[0]=15;
 const m=mergeBundles({local:l,remote:b,base:b});assert.equal(m.status,'ready');assert.deepEqual(m.bundle.sleep,l.sleep);assert.equal(m.bundle.sleep.AR.length,46);
 const n=copy(l);n.sleep.ST.events.pop();assert.deepEqual(mergeBundles({local:l,remote:n,base:l}).bundle.sleep,n.sleep);
 const s=storage(OWNER,l),cap=capturePersonalBundle(s,{includeSleep:true,allowPausedLegacy:true});
 assert.throws(()=>applyBundleLocal(s,n,{guard:cap.guard,backupConfirmed:true,allowSleep:true}),/сохраняет/);
 applyBundleLocal(s,n,{guard:cap.guard,backupConfirmed:true,allowSleep:true,trustedSleepBase:l.sleep});assert.deepEqual(read(s,'sleep').ST.events,n.sleep.ST.events);assert([...s.m.keys()].some(k=>k.startsWith('rezhim-sleep-pre-family-v1-')));
 assert.equal(mergeBundles({local:b,remote:l}).status,'conflict');
});
test('morning undo restores the exact former archived day, no unrelated historic removal',()=>{
 const b=fixture();b.sleep.ST.events=[T];const l=copy(b),last=l.sleep.AR.shift();l.sleep.ST={events:last.ev,over:last.over,nw:last.nw,qw:last.qw,nl:last.nl};const m=mergeSharedSleep(l.sleep,b.sleep,b.sleep);assert.deepEqual(m.sleep,l.sleep);assert.equal(m.conflicts.length,0);
 const broken=copy(l);broken.sleep.AR.pop();assert.equal(mergeSharedSleep(broken.sleep,b.sleep,b.sleep).sleep,null);
 const invalid=copy(b);invalid.sleep.AR.pop();assert.equal(mergeSharedSleep(invalid.sleep,b.sleep,b.sleep).sleep,null);
});
test('disjoint sleep corrections / append and nudge merge, conflicting timestamp blocks with archive retained',()=>{
 const b=fixture(),l=copy(b),r=copy(b);l.sleep.ST.events[1]+=60000;r.sleep.ST.events.push(T+3*H);r.sleep.ST.over[2]=5;
 const m=mergeBundles({local:l,remote:r,base:b});assert.equal(m.status,'ready');assert.deepEqual(m.bundle.sleep.ST.events,[T,T+H+60000,T+2*H,T+3*H]);assert.deepEqual(m.bundle.sleep.ST.over,{2:5});assert.equal(m.bundle.sleep.AR.length,46);
 r.sleep.ST.events[1]+=120000;const c=mergeBundles({local:l,remote:r,base:b});assert.equal(c.status,'conflict');assert(c.conflicts.some(x=>x.unresolvedSleep));
});
test('two phones correct same-day sleep then add, change, and remove nutrition without settings or archive loss',async()=>{
 const b=validateBundle(fixture()),a=server(b),sa=storage(OWNER,b),sb=storage(PARTNER,b),ca=ctl(a,OWNER,sa),cb=ctl(a,PARTNER,sb);await ca.connect();await cb.connect();
 mutate(sa,x=>x.sleep.ST.events[1]+=60000);await ca.autoSync();await cb.autoSync();assert.equal(cb.view().phase,'synced');assert.equal(read(sb,'sleep').ST.events[1],T+H+60000);
 mutate(sb,x=>{x.meals=meal(x,'meal-first').meals});await cb.autoSync();await ca.autoSync();assert.equal(read(sa,'meals').entries[0].id,'meal-first');
 mutate(sa,x=>{x.meals.entries[0].note='Уточнение'});await ca.autoSync();await cb.autoSync();assert.equal(read(sb,'meals').entries[0].note,'Уточнение');
 mutate(sb,x=>{x.meals.entries=[]});await cb.autoSync();await ca.autoSync();assert.equal(read(sa,'meals').entries.length,0);
 assert.equal(read(sa,'sleep').AR.length,46);assert.deepEqual(read(sa,'sleep').AR,read(sb,'sleep').AR);assert.equal(sa.getItem(FAMILY_PENDING_KEY),null);assert.equal(sb.getItem(FAMILY_PENDING_KEY),null);
});
test('simultaneous nonoverlapping save CAS races rebase automatically; true same mark conflict stays unmodified',async()=>{
 const b=validateBundle(fixture()),a=server(b),sa=storage(OWNER,b),ca=ctl(a,OWNER,sa);await ca.connect();
 mutate(sa,x=>x.sleep.ST.events[1]+=60000);a.race(x=>meal(x,'peer-food'));await ca.autoSync();assert.equal(ca.view().phase,'synced');assert.equal(a.revision,3);assert.equal(a.bundle.sleep.ST.events[1],T+H+60000);assert.equal(a.bundle.meals.entries[0].id,'peer-food');assert.equal(sa.getItem(FAMILY_PENDING_KEY),null);assert([...sa.m.keys()].some(k=>k.startsWith('rezhim-family-auto-recovery-v1-')));
 mutate(sa,x=>x.sleep.ST.events[1]+=60000);a.race(x=>{x.sleep.ST.events[1]+=180000;return x});await ca.autoSync();assert.equal(ca.view().phase,'preview');assert.equal(a.bundle.sleep.ST.events[1],T+H+240000);assert.equal(read(sa,'sleep').ST.events[1],T+H+120000);assert.equal(read(sa,'sleep').AR.length,46);
});
test('lost acknowledgement exact durable retry after restart is idempotent; next save still automatic',async()=>{
 const b=validateBundle(fixture()),a=server(b),s=storage(OWNER,b),ca=ctl(a,OWNER,s);await ca.connect();mutate(s,x=>{x.meals=meal(x,'food1').meals});a.dropAck();await ca.autoSync();assert.equal(ca.view().phase,'offline');const pending=s.getItem(FAMILY_PENDING_KEY);assert(pending);assert.equal(a.revision,2);
 const cb=ctl(a,OWNER,s);await cb.connect();await cb.autoSync();assert.equal(cb.view().phase,'synced');assert.equal(a.revision,2);assert.equal(s.getItem(FAMILY_PENDING_KEY),null);mutate(s,x=>x.sleep.ST.events[1]+=60000);await cb.autoSync();assert.equal(a.revision,3);assert.equal(a.bundle.sleep.AR.length,46);assert.equal(a.bundle.meals.entries.length,1);
});
test('local save during acknowledgement retained causally and sent on subsequent automatic cycle',async()=>{
 const b=validateBundle(fixture()),a=server(b),s=storage(OWNER,b),ca=ctl(a,OWNER,s);await ca.connect();mutate(s,x=>{x.meals=meal(x,'first').meals});
 a.afterCommit(()=>mutate(s,x=>{x.meals.entries[0].note='Новое уточнение';x.sleep.ST.events[1]+=60000}));
 await ca.autoSync();await ca.autoSync();assert.equal(ca.view().phase,'synced');assert.equal(a.bundle.meals.entries[0].note,'Новое уточнение');assert.equal(a.bundle.sleep.ST.events[1],T+H+60000);assert.equal(a.bundle.sleep.AR.length,46);
});
test('saved common base migrates deleted old auto flag, explicit opt-out survives restart and later preview defaults preserve previous opt-in',async()=>{
 const b=validateBundle(fixture()),a=server(b),s=storage(OWNER,b,{auto:false}),ca=ctl(a,OWNER,s);await ca.connect();assert(ca.view().autoEnabled);await ca.autoSync();await ca.prepare();ca.localBackup();ca.remoteBackup();await ca.confirm({backupConfirmed:true});assert(ca.view().autoEnabled);
 await ca.setAuto(false);const cb=ctl(a,OWNER,s);await cb.connect();assert.equal(cb.view().autoEnabled,false);mutate(s,x=>x.sleep.ST.events.push(T+3*H));await cb.autoSync();assert.equal(a.revision,1);
});
test('unlinked derived predictions and lock-only schedule changes do not force reconciliation; incompatible manual times do',()=>{
 const b=fixture(),date=localDate(T),id='meal-'+date+'-t1';const rec={id,templateId:'t1',date,meal:'lunch',label:'Обед',ts:T+5*H,status:'predicted',locked:false};b.schedule.instances=[rec];const l=copy(b),r=copy(b);l.schedule.instances[0].ts+=60000;r.schedule.instances[0].ts+=120000;
 assert.equal(mergeBundles({local:l,remote:r,base:b}).status,'ready');l.schedule.instances[0]={...rec,locked:true};r.schedule.instances[0]=rec;assert.equal(mergeBundles({local:l,remote:r,base:b}).bundle.schedule.instances[0].locked,true);
 l.schedule.instances[0]={...rec,manual:true,locked:true,status:'manual',ts:T+H};r.schedule.instances[0]={...rec,manual:true,locked:true,status:'manual',ts:T+2*H};assert.equal(mergeBundles({local:l,remote:r,base:b}).status,'conflict');
});

test('network loss before first commit plus a later local edit: exact queued operation then causal rebase, no manual action',async()=>{
 const b=validateBundle(fixture()),a=server(b),s=storage(OWNER,b),ca=ctl(a,OWNER,s);await ca.connect();mutate(s,x=>{x.meals=meal(x,'first').meals});a.dropBefore();await ca.autoSync();assert.equal(ca.view().phase,'offline');assert.equal(a.revision,1);const q=JSON.parse(s.getItem(FAMILY_PENDING_KEY));
 mutate(s,x=>{x.meals.entries[0].note='Уточнили до соединения';x.sleep.ST.events[1]+=60000});
 const cb=ctl(a,OWNER,s);await cb.connect();await cb.autoSync();await cb.autoSync();assert.equal(cb.view().phase,'synced');assert.equal(a.revision,3);assert.equal(a.bundle.meals.entries[0].note,'Уточнили до соединения');assert.equal(a.bundle.sleep.ST.events[1],T+H+60000);assert.equal(a.bundle.sleep.AR.length,46);assert.equal(s.getItem(FAMILY_PENDING_KEY),null);assert(q.opId);
});
test('food-only auto pulls do not create new sleep checkpoints or rewrite sleep bytes',async()=>{
 const b=validateBundle(fixture()),a=server(b),sa=storage(OWNER,b),sb=storage(PARTNER,b),ca=ctl(a,OWNER,sa),cb=ctl(a,PARTNER,sb);await ca.connect();await cb.connect();
 const old=sb.getItem(PERSONAL_KEYS.sleep);for(let i=0;i<3;i++){mutate(sa,x=>{x.meals=meal(x,'meal-'+i).meals});await ca.autoSync();await cb.autoSync();assert.equal(sb.getItem(PERSONAL_KEYS.sleep),old);assert.equal(cb.view().phase,'synced')}
 assert.equal([...sb.m.keys()].filter(k=>k.startsWith('rezhim-sleep-pre-family-v1-')).length,0);assert.equal(read(sb,'meals').entries.length,3);
});
