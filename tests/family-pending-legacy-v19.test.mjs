import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyBundle,encodeBundle,mergeBundles,PERSONAL_KEYS} from '../js/family-bundle.mjs?v=20';
import {mergeBundles as merge17} from '../js/family-bundle-proof-v17.mjs';
import {mergeBundles as merge18} from '../js/family-bundle-proof-v18.mjs';
import {recoverLegacyPending} from '../js/family-pending-legacy-v19.mjs';
import {fingerprintPayload} from '../js/family-firestore-adapter.mjs?v=20';
import {snapshot,localDate} from '../meals/model.mjs';
const P='rezhim-family-pending-v1',B='rezhim-family-base-v1',CP='rezhim-family-auto-backup-v1',identity={uid:'owner-fixture',familyId:'synthetic_family_000000000001',role:'owner'};
const T=Date.UTC(2026,11,30,7),H=3600000,DAY=86400000;
const copy=structuredClone;
function food(bundle,id){const f=bundle.meals.foods[0];bundle.meals.entries.push({id,date:localDate(T),meal:'breakfast',kind:'actual',time:'08:00',items:[f.id],note:'fixture',intake:'all',snapshot:snapshot([f.id],bundle.meals.foods),planId:null});return bundle}
async function fixture({version=17,checkpoint=true,committed=false,advanced=false}={}){
 const base=emptyBundle();base.sleep={S:{win:[120,150,180],nap:[60,60],custom:true},ST:{events:[T,T+H,T+2*H],over:{},nw:[],qw:[],nl:[]},AR:Array.from({length:46},(_,i)=>{const a=T-DAY*(i+1);return {ev:[a,a+H,a+2*H,a+4*H,a+5*H,a+13*H],nightEnd:a+DAY,win:[120,150,180],nap:[60,60],over:{},nw:[],qw:[],nl:[]}})};
 const local=food(copy(base),'meal-one');local.sleep.ST.events.pop();const originalRemote=copy(base);
 const old=(version===17?merge17:merge18)({local,remote:originalRemote,base});assert.equal(old.status,'ready');const queued=old.bundle;
 const q={version:1,...identity,baseRevision:1,opId:'synthetic_operation_00000000001',payload:encodeBundle(queued),localFingerprint:await fingerprintPayload(encodeBundle(local)),includeSleep:true};const raw=JSON.stringify(q),prior={version:1,...identity,revision:1,payload:encodeBundle(base),savedAt:1};
 const guard=Object.fromEntries(Object.keys(PERSONAL_KEYS).map(k=>[k,JSON.stringify(local[k])]));const cp={version:version===17?1:2,local:encodeBundle(local),raw:guard,remote:encodeBundle(originalRemote),revision:1,...(version===18?{...identity,opId:q.opId,base:prior.payload,attempted:true}:{})};
 const m=new Map(Object.entries(Object.fromEntries(Object.keys(PERSONAL_KEYS).map(k=>[PERSONAL_KEYS[k],guard[k]]))));m.set(P,raw);m.set(B,JSON.stringify(prior));if(checkpoint)m.set(CP,JSON.stringify(cp));
 let remote=committed?copy(queued):copy(base),revision=committed?2:1,reads=0,inspect=0,checks=0;
 if(advanced){remote=food(remote,'meal-peer');revision++}
 const storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};
 const adapter={read:async()=>{reads++;return {bundle:copy(remote),revision}},inspectPending:async req=>{inspect++;assert.equal(req.opId,q.opId);assert.equal(req.baseRevision,q.baseRevision);assert.equal(encodeBundle(req.bundle),q.payload);return committed?{status:'committed',revision:2}:{status:'missing'}},commit:()=>{assert.fail('never replay stale queue')}};
 return {args:{q,raw,prior,identity,adapter,storage,recheck:async()=>{checks++}},m,guard,base,local,remote,queued,cp,get reads(){return reads},get inspect(){return inspect},get checks(){return checks}};
}
for(const committed of [false,true])for(const advanced of [false,true])test(`V17 legacy undo provenance ${committed?'committed':'missing'} ${advanced?'advanced':'unchanged'} remote, never replay old payload`,async()=>{
 const f=await fixture({committed,advanced});assert.equal(f.queued.sleep.ST.events.length,3);const r=await recoverLegacyPending(f.args);assert.equal(r.status,'released',r.reason);assert.equal(f.m.has(P),false);assert.equal(f.m.get(B),JSON.stringify(f.args.prior));assert.equal(f.m.get(CP),JSON.stringify(f.cp));for(const [k,v] of Object.entries(f.guard))assert.equal(f.m.get(PERSONAL_KEYS[k]),v);
 const backups=[...f.m].filter(([k])=>k.startsWith('rezhim-family-legacy-recovery-v19-'));assert.equal(backups.length,1);const saved=JSON.parse(backups[0][1]);assert.equal(saved.pending,f.args.raw);assert.equal(saved.proof,17);assert.equal(saved.remote,encodeBundle(f.remote));assert.equal(f.inspect,1);assert.equal(f.reads,1);
 const modern=mergeBundles({local:f.local,remote:f.remote,base:f.base});assert.equal(modern.status,'ready');assert.equal(modern.bundle.sleep.ST.events.length,2);assert.equal(modern.bundle.sleep.AR.length,46);assert.equal(modern.bundle.meals.entries.length,advanced?2:1);
});
test('V18 exact v2 proof is recoverable, preserving prior base and exact queue backup',async()=>{const f=await fixture({version:18,committed:true});const r=await recoverLegacyPending(f.args);assert.equal(r.status,'released',r.reason);const saved=JSON.parse([...f.m].find(([k])=>k.startsWith('rezhim-family-legacy-recovery-v19-'))[1]);assert.equal(saved.proof,18);assert.equal(f.queued.sleep.ST.events.length,2);assert.equal(f.m.get(B),JSON.stringify(f.args.prior))});
test('manual queue only when unchanged fingerprint and exact conflict-free reconstruction; no checkpoint required',async()=>{const f=await fixture({checkpoint:false,advanced:true});const r=await recoverLegacyPending(f.args);assert.equal(r.status,'released',r.reason);assert.equal(f.m.has(P),false)});
test('manual unknown local edits and q payload mismatch preserve queue',async()=>{const f=await fixture({checkpoint:false});const changed=food(copy(f.local),'local-new');f.m.set(PERSONAL_KEYS.meals,JSON.stringify(changed.meals));assert.equal((await recoverLegacyPending(f.args)).status,'review');assert.equal(f.m.get(P),f.args.raw);assert.equal(f.inspect,1);const g=await fixture({checkpoint:false});g.args.q.payload=encodeBundle(food(copy(g.queued),'unproved'));g.args.raw=JSON.stringify(g.args.q);g.m.set(P,g.args.raw);assert.equal((await recoverLegacyPending(g.args)).status,'review');assert.equal(g.m.get(P),g.args.raw)});
test('foreign identity and checkpoint fingerprint mismatch cannot release pending with later local edits',async()=>{const f=await fixture();f.args.identity={...identity,uid:'other'};assert.equal((await recoverLegacyPending(f.args)).status,'blocked');assert.equal(f.inspect,0);const g=await fixture();g.cp.local=encodeBundle(food(copy(g.local),'tampered'));g.m.set(CP,JSON.stringify(g.cp));g.m.set(PERSONAL_KEYS.meals,JSON.stringify(food(copy(g.local),'later').meals));assert.equal((await recoverLegacyPending(g.args)).status,'review');assert.equal(g.m.get(P),g.args.raw)});
test('receipt revision or exact payload mismatch blocks, no backups or base changes',async()=>{const f=await fixture({committed:true});f.args.adapter.inspectPending=async()=>({status:'committed',revision:3});assert.equal((await recoverLegacyPending(f.args)).status,'blocked');assert.equal(f.m.get(P),f.args.raw);const g=await fixture({committed:true});g.args.adapter.read=async()=>({revision:2,bundle:g.base});assert.equal((await recoverLegacyPending(g.args)).status,'blocked');assert.equal(g.m.get(P),g.args.raw)});
test('advanced current edit during remote read returns deferred and preserves pending; backup quota failure blocks',async()=>{const f=await fixture();const read=f.args.adapter.read;f.args.adapter.read=async()=>{const r=await read();f.m.set(PERSONAL_KEYS.meals,JSON.stringify(food(copy(f.local),'later').meals));return r};assert.equal((await recoverLegacyPending(f.args)).status,'deferred');assert.equal(f.m.get(P),f.args.raw);const g=await fixture();g.args.storage.setItem=()=>{throw Error('quota')};assert.equal((await recoverLegacyPending(g.args)).status,'blocked');assert.equal(g.m.get(P),g.args.raw);assert.equal(g.m.get(B),JSON.stringify(g.args.prior))});

function alterQueue(f,bundle,rev=f.args.q.baseRevision){f.args.q.payload=encodeBundle(bundle);f.args.q.baseRevision=rev;f.args.raw=JSON.stringify(f.args.q);f.m.set(P,f.args.raw);f.args.adapter.inspectPending=async()=>({status:'missing'});}
for(const mode of ['fresh-exact','local-exact','remote-exact'])test('missing historical remote recovers via '+mode,async()=>{
 const f=await fixture({checkpoint:false,advanced:true});const local=food(copy(f.local),'local-new');f.m.set(PERSONAL_KEYS.meals,JSON.stringify(local.meals));
 const r=food(copy(f.remote),'remote-new');const merged=mergeBundles({local,remote:r,base:f.base});assert.equal(merged.status,'ready');
 const q=mode==='fresh-exact'?merged.bundle:mode==='local-exact'?local:r;
 alterQueue(f,q,2);f.args.adapter.read=async()=>({revision:3,bundle:r});
 const v=await recoverLegacyPending(f.args);assert.equal(v.status,'released',v.reason);const saved=JSON.parse([...f.m].find(([k])=>k.startsWith('rezhim-family-legacy-recovery-v19-'))[1]);assert.equal(saved.proof,mode);assert.equal(f.m.get(B),JSON.stringify(f.args.prior));assert.equal(f.m.has(P),false);
});
test('ambiguous q-only record gives exact review, matching token and fresh safe merge releases only pending with backup',async()=>{
 const f=await fixture({checkpoint:false,advanced:true});const q=food(copy(f.queued),'queue-only');alterQueue(f,q,2);f.args.adapter.read=async()=>({revision:3,bundle:f.remote});
 const v=await recoverLegacyPending(f.args);assert.equal(v.status,'review');assert.equal(v.review.ready,true);assert.equal(v.review.diagnostics.code,'historical-remote-missing');assert(v.review.differences.some(d=>d.path.endsWith('queue-only')&&d.queued&&d.fresh===null));assert.equal(v.backup.pending,f.args.raw);assert.equal(f.m.get(P),f.args.raw);
 const wrong=await recoverLegacyPending({...f.args,manualToken:'wrong'});assert.equal(wrong.status,'review');assert.equal(f.m.get(P),f.args.raw);
 const accepted=await recoverLegacyPending({...f.args,manualToken:v.review.token});assert.equal(accepted.status,'released');assert.equal(accepted.backup.pending,f.args.raw);assert.equal(accepted.backup.proof,'manual-review');assert.equal(f.m.has(P),false);assert.equal(f.m.get(B),JSON.stringify(f.args.prior));assert.equal(f.m.get(PERSONAL_KEYS.sleep),f.guard.sleep);
});
test('stale review after local and remote edits cannot release; fresh conflict review never release',async()=>{
 const f=await fixture({checkpoint:false,advanced:true});alterQueue(f,food(copy(f.queued),'queue-only'),2);let remote=copy(f.remote),revision=3;f.args.adapter.read=async()=>({revision,bundle:remote});
 let v=await recoverLegacyPending(f.args);assert.equal(v.review.ready,true);const old=v.review.token;f.m.set(PERSONAL_KEYS.meals,JSON.stringify(food(copy(f.local),'new-local').meals));remote=food(remote,'new-remote');revision++;
 v=await recoverLegacyPending({...f.args,manualToken:old});assert.equal(v.status,'review');assert.notEqual(v.review.token,old);assert.equal(v.review.diagnostics.localFingerprintMatches,false);assert.equal(f.m.get(P),f.args.raw);
 // New incompatible edits of the same sleep mark cannot be overridden by review.
 const l=copy(f.local);l.sleep.ST.events[1]+=60000;remote.sleep.ST.events[1]+=120000;f.m.set(PERSONAL_KEYS.sleep,JSON.stringify(l.sleep));revision++;
 v=await recoverLegacyPending(f.args);assert.equal(v.status,'review');assert.equal(v.review.ready,false);assert.equal(v.review.diagnostics.code,'fresh-conflict');assert(v.backup);assert.equal((await recoverLegacyPending({...f.args,manualToken:v.review.token})).status,'review');assert.equal(f.m.get(P),f.args.raw);
});
test('same revision inconsistency remains hard blocked',async()=>{const f=await fixture({checkpoint:false});f.args.adapter.read=async()=>({revision:1,bundle:food(copy(f.base),'bad')});assert.equal((await recoverLegacyPending(f.args)).status,'blocked');assert.equal(f.m.get(P),f.args.raw)});
test('strict record containment can recover stale subset only when both directional merges reproduce fresh',async()=>{
 const f=await fixture({checkpoint:false,advanced:true});const local=food(copy(f.local),'local-new');f.m.set(PERSONAL_KEYS.meals,JSON.stringify(local.meals));
 const r=food(copy(f.remote),'remote-new');const q=food(copy(f.queued),'meal-peer');alterQueue(f,q,2);f.args.adapter.read=async()=>({revision:3,bundle:r});
 const v=await recoverLegacyPending(f.args);assert.equal(v.status,'released',v.reason);const saved=JSON.parse([...f.m].find(([k])=>k.startsWith('rezhim-family-legacy-recovery-v19-'))[1]);assert.equal(saved.proof,'strict-contained');assert.equal(f.m.has(P),false);
});
test('both directional heuristic merges may reproduce fresh but unique queued prediction must remain review',async()=>{
 const f=await fixture({checkpoint:false,advanced:true});const date=localDate(T),template={id:'t1',meal:'lunch',label:'Обед',enabled:true,anchor:'napWake',napIndex:1,offsetMinutes:0};
 const inst={id:'meal-'+date+'-t1',templateId:'t1',date,meal:'lunch',label:'Обед',ts:T+5*H,status:'predicted',locked:false};
 const base=copy(f.base);base.schedule={version:1,templates:[template],instances:[inst]};f.args.prior.payload=encodeBundle(base);f.m.set(B,JSON.stringify(f.args.prior));
 const l=copy(f.local),r=copy(f.remote),q=food(copy(f.queued),'meal-peer');for(const b of [l,r,q])b.schedule=copy(base.schedule);l.schedule.instances[0].ts+=60000;q.schedule.instances[0].ts+=120000;
 f.m.set(PERSONAL_KEYS.schedule,JSON.stringify(l.schedule));alterQueue(f,q,2);f.args.adapter.read=async()=>({revision:3,bundle:r});
 const fresh=mergeBundles({local:l,remote:r,base});assert.equal(fresh.status,'ready');for(const [a,b] of [[q,fresh.bundle],[fresh.bundle,q]]){const m=mergeBundles({local:a,remote:b,base});assert.equal(m.status,'ready');assert.equal(encodeBundle(m.bundle),encodeBundle(fresh.bundle))};
 const v=await recoverLegacyPending(f.args);assert.equal(v.status,'review');assert(v.review.differences.some(d=>d.path.includes('schedule/instances')));assert.equal(f.m.get(P),f.args.raw);
});
