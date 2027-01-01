import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyBundle,validateBundle,encodeBundle,mergeBundles,PERSONAL_KEYS,capturePersonalBundle,applyBundleLocal} from '../js/family-bundle.mjs';
import {mergeSharedSleep} from '../js/family-sleep.mjs';
import {localDate,snapshot} from '../meals/model.mjs';
import {calculateInstances} from '../js/meal-schedule.mjs';
import {createFamilySyncController,FAMILY_AUTO_KEY,FAMILY_BASE_KEY} from '../js/family-sync-controller.mjs';
const DAY=86400000,H=3600000,T=Date.UTC(2026,11,30,7),copy=structuredClone;
function fixture(){const S={win:[120,150,180],nap:[60,60],custom:true},AR=Array.from({length:46},(_,i)=>{const a=T-DAY*(i+1);return {ev:[a,a+H,a+2*H,a+4*H,a+5*H,a+13*H],nightEnd:a+DAY,win:[120,150,180],nap:[60,60],over:{},nw:[],qw:[],nl:[]}});return {...emptyBundle(),sleep:{S,ST:{events:[T,T+H,T+2*H],over:{},nw:[],qw:[],nl:[]},AR}}}
function applyFixture(b,prior,merged){const m=new Map(),storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};for(const [k,key] of Object.entries(PERSONAL_KEYS))m.set(key,JSON.stringify(b[k]));const guard=capturePersonalBundle(storage,{includeSleep:true,allowPausedLegacy:true}).guard;
 applyBundleLocal(storage,merged,{guard,backupConfirmed:true,allowSleep:true,trustedSleepBase:prior.sleep});assert.deepEqual(JSON.parse(storage.getItem(PERSONAL_KEYS.sleep)),merged.sleep);return m;}
test('V19 first-wake correction and independent missed nap append merge and apply to both copies',()=>{const b=fixture(),l=copy(b),r=copy(b);l.sleep.ST.events[0]+=60000;l.sleep.AR[0].nightEnd+=60000;r.sleep.ST.events.push(T+3*H,T+4*H);
 const m=mergeBundles({local:l,remote:r,base:b});assert.equal(m.status,'ready');assert.deepEqual(m.bundle.sleep.ST.events,[T+60000,T+H,T+2*H,T+3*H,T+4*H]);assert.equal(m.bundle.sleep.AR[0].nightEnd,T+60000);assert.equal(m.bundle.sleep.AR.length,46);assert.deepEqual(m.bundle.sleep.AR.slice(1),b.sleep.AR.slice(1));
 applyFixture(l,b,m.bundle);applyFixture(r,b,m.bundle);
 const c=copy(l);c.sleep.ST.events[0]+=60000;c.sleep.AR[0].nightEnd+=60000;assert.equal(mergeBundles({local:l,remote:c,base:b}).status,'conflict')});
test('V19 exact completed day rollover and independent prior live correction merge and apply both sides',()=>{const b=fixture();b.sleep.ST.events=[T,T+H,T+2*H,T+4*H,T+5*H,T+13*H];const l=copy(b),r=copy(b);l.sleep.ST.events=[T+DAY];l.sleep.AR.unshift({ev:b.sleep.ST.events,nightEnd:T+DAY,win:[120,150,180],nap:[60,60],over:{},nw:[],qw:[],nl:[]});r.sleep.ST.events[1]+=60000;
 const m=mergeBundles({local:l,remote:r,base:b});assert.equal(m.status,'ready');assert.deepEqual(m.bundle.sleep.ST.events,[T+DAY]);assert.equal(m.bundle.sleep.AR.length,47);assert.equal(m.bundle.sleep.AR[0].ev[1],T+H+60000);assert.deepEqual(m.bundle.sleep.AR.slice(1),b.sleep.AR);applyFixture(l,b,m.bundle);applyFixture(r,b,m.bundle);
 const c=copy(l);c.sleep.AR[0].ev[1]+=120000;assert.equal(mergeBundles({local:c,remote:r,base:b}).status,'conflict');
 const different=copy(l);different.sleep.ST.events[0]+=60000;different.sleep.AR[0].nightEnd+=60000;assert.equal(mergeBundles({local:different,remote:l,base:b}).status,'conflict')});
test('V19 actual calculator lock and prediction change never stop unlinked nutrition sync',()=>{const b=fixture(),date=localDate(T);b.schedule.templates=[{id:'t1',meal:'lunch',label:'Обед',anchor:'napWake',napIndex:2,offsetMinutes:0,enabled:true}];const calc=(x,start,now)=>calculateInstances({date,events:x.sleep.ST.events,rows:[{type:'awake',idx:2,start}],state:x.schedule,now});b.schedule=calc(b,T+5*H,T+3*H);const l=copy(b),r=copy(b);l.schedule=calc(l,T+4*H,T+4.5*H);r.schedule=calc(r,T+6*H,T+4.5*H);assert.equal(l.schedule.instances[0].locked,true);const m=mergeBundles({local:l,remote:r,base:b});assert.equal(m.status,'ready');assert.deepEqual(m.bundle.schedule.instances,l.schedule.instances);
 const lock=copy(b),changed=copy(b);lock.schedule.instances[0].locked=true;changed.schedule.instances[0].ts=T+6*H;changed.schedule.instances[0].status='actual';assert.deepEqual(mergeBundles({local:lock,remote:changed,base:b}).bundle.schedule.instances,changed.schedule.instances);
 // A linked record or real manual edit is not a disposable prediction.
 const id=b.schedule.instances[0].id,f=b.meals.foods[0];for(const x of [b,lock,changed])x.meals.entries.push({id:'actual-entry',date,meal:'lunch',kind:'actual',time:'12:00',items:[f.id],note:'fixture',intake:'all',snapshot:snapshot([f.id],x.meals.foods),planId:id});
 assert.equal(mergeBundles({local:lock,remote:changed,base:b}).status,'conflict');
 const ml=copy(b),mr=copy(b);ml.schedule.instances[0]={...ml.schedule.instances[0],locked:true,manual:true,status:'manual',ts:T+H};mr.schedule.instances[0]={...mr.schedule.instances[0],locked:true,manual:true,status:'manual',ts:T+2*H};assert.equal(mergeBundles({local:ml,remote:mr,base:b}).status,'conflict')});
test('V19 first morning wake and missed first nap have exact linked prior night proof',()=>{const b=fixture();b.sleep.ST.events=[T];const l=copy(b),r=copy(b);l.sleep.ST.events[0]+=60000;l.sleep.AR[0].nightEnd+=60000;r.sleep.ST.events.push(T+H,T+2*H);const m=mergeBundles({local:l,remote:r,base:b});assert.equal(m.status,'ready');assert.deepEqual(m.bundle.sleep.ST.events,[T+60000,T+H,T+2*H]);assert.equal(m.bundle.sleep.AR[0].nightEnd,T+60000);assert.deepEqual(m.bundle.sleep.AR.slice(1),b.sleep.AR.slice(1));applyFixture(l,b,m.bundle);applyFixture(r,b,m.bundle);
 const b2=copy(b),l2=copy(l),r2=copy(r);b2.sleep.AR=[];l2.sleep.AR=[];r2.sleep.AR=[];assert.equal(mergeBundles({local:l2,remote:r2,base:b2}).status,'conflict')});
test('V19 receiver whose common base already contains the rollover accepts one prior live mark correction',()=>{const b=fixture();b.sleep.ST.events=[T,T+H,T+2*H,T+4*H,T+5*H,T+13*H];const a=copy(b),offline=copy(b);a.sleep.ST.events=[T+DAY];a.sleep.AR.unshift({ev:b.sleep.ST.events,nightEnd:T+DAY,win:[120,150,180],nap:[60,60],over:{},nw:[],qw:[],nl:[]});offline.sleep.ST.events[1]+=120000;
 const fromB=mergeBundles({local:offline,remote:a,base:b});assert.equal(fromB.status,'ready');applyFixture(offline,b,fromB.bundle);
 const atA=mergeBundles({local:a,remote:fromB.bundle,base:a});assert.equal(atA.status,'ready');assert.deepEqual(atA.bundle.sleep,fromB.bundle.sleep);applyFixture(a,a,atA.bundle);assert.equal(atA.bundle.sleep.AR.length,47);assert.equal(atA.bundle.sleep.AR[0].ev[1],T+H+120000);assert.deepEqual(atA.bundle.sleep.AR.slice(1),b.sleep.AR);
 const divergent=copy(a);divergent.sleep.AR[0].ev[1]+=60000;assert.equal(mergeBundles({local:divergent,remote:fromB.bundle,base:a}).status,'conflict');
 const unrelated=copy(fromB.bundle);unrelated.sleep.AR[1].ev[1]+=60000;assert.equal(mergeBundles({local:a,remote:unrelated,base:a}).status,'conflict');
 const removed=copy(fromB.bundle);removed.sleep.AR.pop();assert.equal(mergeBundles({local:a,remote:removed,base:a}).status,'conflict');
 const many=copy(fromB.bundle);many.sleep.AR[0].ev[2]+=60000;assert.equal(mergeBundles({local:a,remote:many,base:a}).status,'conflict');
 assert.equal(mergeBundles({local:a,remote:fromB.bundle}).status,'conflict')});

test('V19 controller two peers auto-sync rollover then lagging old-live correction without settings',async()=>{
 const b=validateBundle(fixture());b.sleep.ST.events=[T,T+H,T+2*H,T+4*H,T+5*H,T+13*H];
 const familyId='synthetic_family_000000000001',owner={uid:'owner-fixture',familyId,role:'owner'},other={uid:'member-fixture',familyId,role:'member'};
 let revision=1,remote=copy(b),seq=0;const receipts=new Map();
 const adapter=id=>({verifiedIdentity:async()=>id,read:async()=>({revision,bundle:copy(remote)}),commit:async q=>{if(receipts.has(q.opId))return receipts.get(q.opId);if(q.baseRevision!==revision)return {status:'conflict'};remote=copy(q.bundle);const receipt={status:'committed',revision:++revision};receipts.set(q.opId,receipt);return receipt},inspectPending:async q=>receipts.get(q.opId)||{status:'missing'}});
 const create=id=>{const m=new Map(),storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};for(const [k,key] of Object.entries(PERSONAL_KEYS))m.set(key,JSON.stringify(b[k]));m.set(FAMILY_BASE_KEY,JSON.stringify({version:1,...id,revision:1,payload:encodeBundle(b),savedAt:1}));m.set(FAMILY_AUTO_KEY,JSON.stringify({version:1,...id}));return {storage,controller:createFamilySyncController({adapter:adapter(id),storage,sleepEnabled:true,sleepReady:()=>true,autoReady:()=>true,withLock:async f=>f(),makeId:()=>('synthetic_operation_'+String(++seq).padStart(10,'0'))})}};
 const a=create(owner),peer=create(other);await a.controller.connect();await peer.controller.connect();await a.controller.autoSync();await peer.controller.autoSync();
 const rolled=copy(b.sleep);rolled.ST.events=[T+DAY];rolled.AR.unshift({ev:b.sleep.ST.events,nightEnd:T+DAY,win:[120,150,180],nap:[60,60],over:{},nw:[],qw:[],nl:[]});
 const corrected=copy(b.sleep);corrected.ST.events[1]+=120000;peer.storage.setItem(PERSONAL_KEYS.sleep,JSON.stringify(corrected));
 a.storage.setItem(PERSONAL_KEYS.sleep,JSON.stringify(rolled));await a.controller.autoSync();assert.equal(a.controller.view().phase,'synced');assert.equal(revision,2);
 await peer.controller.autoSync();assert.equal(peer.controller.view().phase,'synced');assert.equal(revision,3);
 await a.controller.autoSync();assert.equal(a.controller.view().phase,'synced');assert.equal(revision,3);
 assert.deepEqual(JSON.parse(a.storage.getItem(PERSONAL_KEYS.sleep)),remote.sleep);assert.deepEqual(JSON.parse(peer.storage.getItem(PERSONAL_KEYS.sleep)),remote.sleep);assert.equal(remote.sleep.AR.length,47);assert.equal(remote.sleep.AR[0].ev[1],T+H+120000);assert.deepEqual(remote.sleep.AR.slice(1),b.sleep.AR);
});
