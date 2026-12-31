import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
const dir=fileURLToPath(new URL('../',import.meta.url));
const baseline='97809148f57f38a413b5786220c5de8b3a4ae4ea';
export const original=execFileSync('git',['show',baseline+':index.html'],{cwd:dir,encoding:'utf8'});
export const current=()=>readFileSync(dir+'/index.html','utf8');
export const date=(day=30,h=7,m=0)=>new Date(2026,11,day,h,m).getTime();
const plain=x=>JSON.parse(JSON.stringify(x));
export function harness(html,{sharedStorage=null,locks=null}={}){
 const script=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(x=>x[1]).find(s=>s.includes('function rowsFor')&&s.includes('function curInfo'));
 assert(script,'sleep controller script');
 const boundary=script.lastIndexOf('\n  load();');assert(boundary>0,'sleep startup boundary');
 let now=date(),els=new Map(),storage=sharedStorage||new Map(),requests=[],listeners=[];
 const get=id=>{if(!els.has(id))els.set(id,{textContent:'',value:'',dataset:{},hidden:false,setAttribute(){},scrollIntoView(){}});return els.get(id)};
 class DateMock extends Date{constructor(...a){super(...(a.length?a:[now]))}static now(){return now}}
 const context=vm.createContext({navigator:locks?{locks}:{},Date:DateMock,console,Math,Number,Array,String,Object,JSON,Uint8Array,Intl,setTimeout(){return 1},clearTimeout(){},setInterval(){},clearInterval(){},document:{getElementById:get,addEventListener(...args){listeners.push(args)}},window:{addEventListener(){},scrollTo(){}},location:{origin:'https://synthetic.invalid',pathname:'/',hash:''},localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},fetch:(url,opts)=>{requests.push({url,opts});return Promise.resolve({ok:true,json:async()=>null})}});
 const suffix=`\n renderToday=function(){}; renderSettings=function(){}; renderArchive=function(){}; scheduleReminder=function(){}; rerender=function(){};\n globalThis.sleep={rowsFor,curInfo,ingest,load,persistLocal,save,doPress,doNightWake,doNightQuick,doNightMorning,undo,nudge,nudgeReset,missedAdd,saveEdit,resetDay,rollover,nwStats,cleanNw,parseSync,flush,applyRemote,nightKey,handleRemote,pull,syncStart,syncResume,pruneAR,validSleepRecovery:typeof validSleepRecovery==='function'?validSleepRecovery:null,nonDestructiveRecovery:typeof nonDestructiveRecovery==='function'?nonDestructiveRecovery:null,\n  state:()=>({S,ST,AR,SY}), setManual:()=>{actTouched=true}, edit:i=>{editing=i}, sync:()=>{SY.cfg={url:'https://example.firebaseio.com',code:'synthetic000000000000'}; SY.dev='test';SY.dirty=true}, keys:()=>({KEY,SYNC_KEY})};\n})();`;
 vm.runInContext(script.slice(0,boundary)+suffix,context,{filename:'sleep-controller-test.js',timeout:3000});
 return {sleep:context.sleep,get,storage,requests,listeners,now:t=>{now=t},state:()=>plain(context.sleep.state()), rows:(events,cfg,over)=>plain(context.sleep.rowsFor(events,cfg,over)),cur:()=>plain(context.sleep.curInfo())};
}
function config(n){return {win:Array.from({length:n+1},(_,i)=>120+i*30),nap:Array(n).fill(60),custom:true,remind:{on:false,lead:15,name:''}}}
function fixture(n,events=[],over={},nw=[],qw=[],nl=[]){return {S:config(n),ST:{events,over,nw,qw,nl},AR:[]}}
function run(html){const h=harness(html),s=h.sleep,checks={};
 for(let n=1;n<=4;n++){const start=date(),cfg=config(n),events=[start]; for(let i=0;i<2*n+1;i++)events.push(events.at(-1)+(i%2?55:125+i*10)*60000); const partial=events.slice(0,Math.min(3,events.length)); for(const e of [[],[start],partial,events]){s.ingest(fixture(n,e,{1:-10}));checks[`rows${n}/${e.length}`]=h.rows(e,cfg,{1:-10});checks[`cur${n}/${e.length}`]=h.cur();}}
 s.ingest(fixture(2));h.now(date(30,8));h.get('startTime').value='07:10';s.doPress();checks.morning=h.state();assert.equal(h.state().ST.events[0],date(30,7,10));
 h.now(date(30,9,40));h.get('actTime').value='09:25';s.setManual();s.doPress();checks.manual=h.state();assert.equal(h.state().ST.events.at(-1),date(30,9,25));
 h.now(date(30,10,20));s.doPress();checks.wake=h.state();s.nudge(15);checks.nudge=h.state();s.nudgeReset();checks.resetNudge=h.state();
 h.now(date(30,14));h.get('missSleep').value='12:30';h.get('missWake').value='13:25';s.missedAdd();checks.missed=h.state();const prior=h.state().ST.events.length;s.undo();checks.undo=h.state();assert.equal(h.state().ST.events.length,prior-1);
 s.edit(1);h.get('editTime').value='09:20';s.saveEdit();checks.edit=h.state();assert.equal(h.state().ST.events[1],date(30,9,20));
 const ev=[date(29,7),date(29,9),date(29,10),date(29,12,30),date(29,13,30),date(29,19)];s.ingest(fixture(2,ev));h.now(date(29,22));s.doNightQuick();checks.quick=h.state();h.now(date(30,2));s.doNightWake();checks.nightWake=h.state();h.now(date(30,2,20));s.doPress();checks.nightReturn=h.state();assert.equal(h.state().ST.nw.length,2);h.now(date(30,7));s.doNightWake();s.doNightMorning();checks.rollover=h.state();assert.equal(h.state().AR.length,1);assert.deepEqual(h.state().ST.events,[date(30,7)]);s.undo();checks.undoArchive=h.state();assert.deepEqual(h.state().ST.events,ev);assert.equal(h.state().AR.length,0);
 checks.nwStats=plain(s.nwStats([date(30,1),date(30,1,20),date(30,2)],date(30,2,10)));assert.equal(checks.nwStats.tot,30*60000);
 const stateBefore=h.state().ST;s.persistLocal();checks.local=JSON.parse(h.storage.get('rezhim-malysha-v1'));assert.deepEqual(checks.local.ST,stateBefore);assert.deepEqual(Object.keys(checks.local).sort(),['AR','S','ST']);checks.keys=plain(s.keys());assert.deepEqual(checks.keys,{KEY:'rezhim-malysha-v1',SYNC_KEY:'rezhim-malysha-sync-v1'});
 s.sync();s.flush();if(html===original){const put=JSON.parse(h.requests.at(-1).opts.body);assert.deepEqual(Object.keys(JSON.parse(put.d)).sort(),['AR','S','ST']);assert.deepEqual(JSON.parse(put.d).ST,stateBefore);}else assert.equal(h.requests.length,0);
 return checks;}
const base=run(original);test('original synthetic baseline, 1–4 naps, morning/manual/compensation, missed/undo/edit/night/archive, storage and sync schema',()=>{assert(Object.keys(base).length>40)});test('integrated sleep parity with exact original HEAD fixture results',()=>assert.deepEqual(run(current()),base));

test('safe legacy mode blocks empty/stale snapshots and all automatic requests while preserving archive beyond 14 days',()=>{const h=harness(current()),s=h.sleep,old=fixture(2,[date(30,7)]);for(let i=0;i<20;i++){const t=date(30,7)-i*86400000;old.AR.push({ev:[t,t+3600000],nightEnd:t+7200000,win:[120,150,180],nap:[60,60]})}s.ingest(old);assert.equal(h.state().AR.length,20);s.persistLocal();const before=h.storage.get('rezhim-malysha-v1');s.sync();s.syncStart();s.syncResume();s.pull();s.flush();s.handleRemote(null);s.handleRemote({rev:1,by:'other',d:JSON.stringify(fixture(2))});s.applyRemote(JSON.stringify(fixture(2)));assert.equal(h.requests.length,0);assert.equal(h.storage.get('rezhim-malysha-v1'),before);assert.equal(h.state().AR.length,20);const candidate=s.validSleepRecovery(fixture(2));assert.equal(s.nonDestructiveRecovery(candidate,old),false);const full=s.validSleepRecovery(old);assert.equal(s.nonDestructiveRecovery(full,old),true);assert.throws(()=>s.validSleepRecovery({S:{},ST:{},AR:[]}));});
test('stale tab cannot replace newer sleep raw and previous snapshot is retained before local change',()=>{const h=harness(current()),s=h.sleep,base=fixture(2,[date(30,7)]);s.ingest(base);assert.equal(s.persistLocal(),true);const before=h.storage.get('rezhim-malysha-v1');s.ingest(fixture(2,[date(30,7),date(30,9)]));assert.equal(s.persistLocal(),true);assert.equal(h.storage.get('rezhim-sleep-recovery-v1'),before);const other=JSON.stringify(fixture(2,[date(30,7),date(30,9),date(30,10)]));h.storage.set('rezhim-malysha-v1',other);assert.equal(s.persistLocal(),false);assert.equal(h.storage.get('rezhim-malysha-v1'),other)});

test('same origin sleep lock serializes two V10 editors and second stale write fails closed',async()=>{const shared=new Map(),a=harness(current(),{sharedStorage:shared,locks:navigator.locks}),b=harness(current(),{sharedStorage:shared,locks:navigator.locks});a.sleep.ingest(fixture(2,[date(30,7)]));assert.equal(await a.sleep.persistLocal(),true);b.sleep.load();a.sleep.ingest(fixture(2,[date(30,7),date(30,9)]));b.sleep.ingest(fixture(2,[date(30,7),date(30,10)]));const [first,second]=await Promise.all([a.sleep.persistLocal(),b.sleep.persistLocal()]);assert.equal(first,true);assert.equal(second,false);assert.deepEqual(JSON.parse(shared.get('rezhim-malysha-v1')).ST.events,[date(30,7),date(30,9)])});
