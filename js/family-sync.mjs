// Secure-sync preparation only. This module has NO network or implicit cloud adapter.
// Memory transport is for synthetic tests, not an authentication implementation.
import {validateTemplate, validateSchedule} from './meal-schedule.mjs';

const KINDS=new Set(['meal','food','meal-template','schedule-template','schedule-instance']);
const MEALS=new Set(['breakfast','lunch','snack','dinner']);
const GROUPS=new Set(['grain','fruit','dairy','protein','meat','fish','egg','legume','vegetable','other']);
const ID=/^[A-Za-z0-9_-]{1,100}$/;
const FAMILY=/^[A-Za-z0-9_-]{24,100}$/;
const own=(o,k)=>Object.hasOwn(o,k);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
const keys=(o,list)=>obj(o)&&Object.keys(o).every(k=>list.includes(k));
const str=(x,n)=>typeof x==='string'&&x.length<=n;
const id=x=>typeof x==='string'&&ID.test(x);
const list=(x,n,test)=>Array.isArray(x)&&x.length<=n&&x.every(test);
const unique=x=>x.length===new Set(x).size;
const positive=x=>Number.isSafeInteger(x)&&x>=0;
const time=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x);
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const groups=x=>list(x,12,g=>GROUPS.has(g));
const ids=x=>list(x,100,id)&&unique(x);
const atom=x=>keys(x,['id','name','groups'])&&id(x.id)&&str(x.name,100)&&x.name.trim()&&groups(x.groups)&&x.groups.length;
const snapshot=x=>keys(x,['id','name','groups','ingredients','atoms'])&&id(x.id)&&str(x.name,100)&&groups(x.groups)&&list(x.ingredients,100,n=>str(n,100))&&list(x.atoms,100,atom)&&x.atoms.length;
const fail=(code)=>Object.assign(new Error(code),{code});
const need=(ok,code='invalid-record')=>{if(!ok)throw fail(code)};
function clone(x){return structuredClone(x)}
function canonical(x){if(Array.isArray(x))return '['+x.map(canonical).join(',')+']';if(obj(x))return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';return JSON.stringify(x)}

export function familySyncStatus(){return Object.freeze({enabled:false,mode:'blocked',label:'Синхронизация пока недоступна',reason:'Не подтверждены проект Firebase, правила RTDB и вход двух членов семьи.',detail:'Новые записи остаются только на этом устройстве. Серверное подключение не выполнено.'})}
export function createProductionFamilySync(){throw fail('production-unverified')}
export function familyRecordPath(familyId,kind,recordId){need(typeof familyId==='string'&&FAMILY.test(familyId)&&KINDS.has(kind)&&id(recordId),'invalid-path');return `/familySyncV1/${familyId}/records/${kind}/${recordId}`}

// Only explicit whitelisted records. No legacy S/ST/AR, tokens, arbitrary extras, URLs,
// demo flag, or whole snapshots. Domain records reference stable IDs; apply/merge
// with whole-app validation remains a production prerequisite.
export function validateFamilyRecord(record){
  need(keys(record,['kind','id','payload'])&&KINDS.has(record.kind)&&id(record.id)&&obj(record.payload));
  const p=record.payload,k=record.kind;
  if(k==='meal')need(keys(p,['id','date','meal','kind','time','items','snapshot','note','intake','planId'])&&p.id===record.id&&date(p.date)&&MEALS.has(p.meal)&&['plan','actual'].includes(p.kind)&&time(p.time)&&ids(p.items)&&p.items.length&&list(p.snapshot,100,snapshot)&&p.snapshot.length===p.items.length&&p.snapshot.every((s,i)=>s.id===p.items[i])&&str(p.note,1000)&&['','all','some','taste','none'].includes(p.intake)&&(p.planId==null||id(p.planId)));
  else if(k==='food')need(keys(p,['id','name','groups','ingredients','status','date','note'])&&p.id===record.id&&str(p.name,100)&&p.name.trim()&&groups(p.groups)&&ids(p.ingredients)&&!p.ingredients.includes(p.id)&&(p.ingredients.length||p.groups.length===1)&&['new','introduced','paused','restricted'].includes(p.status)&&(p.date===''||date(p.date))&&str(p.note,1000));
  else if(k==='meal-template')need(keys(p,['id','groups'])&&p.id===record.id&&MEALS.has(p.id)&&groups(p.groups));
  else if(k==='schedule-template'){let t;try{t=validateTemplate(p)}catch{}need(t&&t.id===record.id&&canonical(t)===canonical(p))}
  else if(k==='schedule-instance'){let s;try{s=validateSchedule({version:1,templates:[],instances:[p]})}catch{}need(s&&s.instances[0].id===record.id&&canonical(s.instances[0])===canonical(p))}
  need(canonical(record).length<=65536,'record-too-large');return clone(record)
}
function validateOperation(o){need(keys(o,['source','kind','id','opId','baseRevision','deleted','payload'])&&o.source==='personal'&&KINDS.has(o.kind)&&id(o.id)&&id(o.opId)&&positive(o.baseRevision)&&o.baseRevision<Number.MAX_SAFE_INTEGER&&typeof o.deleted==='boolean','invalid-operation');if(o.deleted)need(o.payload===null);else validateFamilyRecord({kind:o.kind,id:o.id,payload:o.payload});return clone(o)}
const key=(kind,id)=>kind+'/'+id;
const randomId=()=>{need(typeof globalThis.crypto?.randomUUID==='function','random-unavailable');return globalThis.crypto.randomUUID()};

// Synthetic memory-only transport. Server owns opaque authenticated test-session
// object identities (WeakMap), membership and revisions; clients cannot self-enroll.
export function createMemoryFamilyTransport({syntheticOnly=false,now=()=>Date.now()}={}){
  need(syntheticOnly===true,'synthetic-only');const sessions=new WeakMap(),families=new Map();let online=true,dropAck=false;
  function sessionUid(s){const u=obj(s)&&sessions.get(s);need(!!u,'unauthenticated');return u}
  function access(s,f){if(!online)throw fail('offline');const u=sessionUid(s),space=families.get(f);need(space?.members.has(u),'forbidden');return {u,space}}
  const api={
    // These controls are fixture-only, not exposed by the client or any UI.
    fixtureSession(uid){need(id(uid),'invalid-identity');const s=Object.freeze({});sessions.set(s,uid);return s},
    fixtureCreateFamily(f,owner){need(typeof f==='string'&&FAMILY.test(f)&&!families.has(f)&&id(owner),'invalid-family');families.set(f,{owner,members:new Set([owner]),records:new Map(),operations:new Map(),invites:new Map()})},
    fixtureGrantMember(ownerSession,f,uid){const {u,space}=access(ownerSession,f);need(u===space.owner&&id(uid),'forbidden');space.members.add(uid)},
    fixtureIssueInvite(ownerSession,f,targetUid,expiresAt){const {u,space}=access(ownerSession,f);need(u===space.owner&&id(targetUid)&&targetUid!==u&&positive(expiresAt)&&expiresAt>now(),'forbidden');const token=randomId();space.invites.set(token,{targetUid,expiresAt});return token},
    fixtureRevokeInvite(ownerSession,f,token){const {u,space}=access(ownerSession,f);need(u===space.owner,'forbidden');space.invites.delete(token)},
    fixtureClaimInvite(session,f,token){if(!online)throw fail('offline');const u=sessionUid(session),space=families.get(f),invite=space?.invites.get(token);need(invite&&invite.targetUid===u,'forbidden');if(invite.expiresAt<=now()){space.invites.delete(token);throw fail('invite-expired')}space.members.add(u);space.invites.delete(token)},
    fixtureRevokeMember(ownerSession,f,uid){const {u,space}=access(ownerSession,f);need(u===space.owner&&uid!==u,'forbidden');space.members.delete(uid)},
    fixtureOnline(value){online=!!value},fixtureDropNextAck(){dropAck=true},
    async read(s,f,kind,recordId){familyRecordPath(f,kind,recordId);const {space}=access(s,f);return clone(space.records.get(key(kind,recordId))||null)},
    async write(s,f,operation){const o=validateOperation(operation);familyRecordPath(f,o.kind,o.id);const {u,space}=access(s,f),opKey=u+'/'+o.opId;
      if(space.operations.has(opKey)){const previous=space.operations.get(opKey);need(previous.signature===canonical(o),'operation-reused');return clone(previous.result)}
      const k=key(o.kind,o.id),old=space.records.get(k)||null;
      if((old?.revision||0)!==o.baseRevision)return {status:'conflict',remote:clone(old)};
      const record={kind:o.kind,id:o.id,revision:o.baseRevision+1,deleted:o.deleted,payload:o.payload,by:u,opId:o.opId};
      space.records.set(k,clone(record));const result={status:'committed',record:clone(record)};space.operations.set(opKey,{signature:canonical(o),result});
      if(dropAck){dropAck=false;throw fail('offline')}return result;
    }
  };return Object.freeze(api)
}

// Optional queue snapshot provided by test harness; no localStorage or secret
// persistence. Pending changes are never silently discarded on network failure,
// conflicts or permission failures. Caller must explicitly resolve conflicts.
export function createSyntheticSyncClient({syntheticOnly=false,transport,session,familyId,queue=[],makeId=randomId}={}){
  need(syntheticOnly===true&&transport&&typeof transport.write==='function'&&typeof familyId==='string'&&FAMILY.test(familyId)&&Array.isArray(queue)&&queue.length<=1000,'synthetic-only');
  const pending=queue.map(validateOperation);need(unique(pending.map(o=>o.opId))&&unique(pending.map(o=>key(o.kind,o.id))),'invalid-queue');let conflicts=new Map(),flushing=false;
  function enqueue({source,record,baseRevision,deleted=false}){need(source==='personal','demo-denied');need(obj(record)&&KINDS.has(record.kind)&&id(record.id),'invalid-record');const o=validateOperation({source,kind:record.kind,id:record.id,opId:makeId(),baseRevision,deleted,payload:deleted?null:record.payload});need(pending.length<1000,'queue-full');need(!pending.some(p=>key(p.kind,p.id)===key(o.kind,o.id))&&!pending.some(p=>p.opId===o.opId),'pending-record');pending.push(o);return o.opId}
  async function flush(){need(!flushing,'flush-in-progress');flushing=true;const results=[];try{for(const o of [...pending]){if(conflicts.has(o.opId))continue;try{const r=await transport.write(session,familyId,o);if(r.status==='committed'){pending.splice(pending.indexOf(o),1);results.push({opId:o.opId,status:'committed',record:clone(r.record)})}else if(r.status==='conflict'){conflicts.set(o.opId,clone(r.remote));results.push({opId:o.opId,status:'conflict',remote:clone(r.remote)})}else throw fail('invalid-response')}catch(e){results.push({opId:o.opId,status:'pending',code:e?.code||'transport-error'})}}return results}finally{flushing=false}}
  function resolve(opId,choice){need(!flushing,'flush-in-progress');const index=pending.findIndex(x=>x.opId===opId);need(index>=0&&conflicts.has(opId)&&['remote','local'].includes(choice),'not-a-conflict');const old=pending[index],remote=conflicts.get(opId);if(choice==='remote'){pending.splice(index,1)}else{const next=validateOperation({...old,opId:makeId(),baseRevision:remote?.revision||0});need(!pending.some(x=>x.opId===next.opId),'operation-reused');pending[index]=next}conflicts.delete(opId);return clone(remote)}
  return Object.freeze({enqueue,flush,resolve,read:(kind,id)=>transport.read(session,familyId,kind,id),queueSnapshot:()=>clone(pending),conflicts:()=>clone([...conflicts])})
}
