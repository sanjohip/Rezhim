import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {calculateInstances,combineTimeline,emptySchedule,setManualInstance,instanceId} from '../js/meal-schedule.mjs';
import {blank as emptyFood, validate as validateFood,snapshot,suggestions,diversity} from '../meals/model.mjs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');const d='2026-12-30',ts=(h,m=0)=>new Date(2026,11,30,h,m).getTime();
const rawEvent=(id,kind,time,extra={})=>({id,kind,time,date:d,meal:'breakfast',items:[],snapshot:[],...extra});
const schedule={...emptySchedule(),templates:[{id:'a',meal:'breakfast',label:'Завтрак',enabled:true,anchor:'morningWake',offsetMinutes:30},{id:'b',meal:'lunch',label:'Обед',enabled:true,anchor:'napWake',napIndex:1,offsetMinutes:30},{id:'c',meal:'snack',label:'Перекус',enabled:true,anchor:'fixed',clock:'16:00'}]};
const events=[ts(7),ts(9)],rows=[{type:'awake',idx:0,start:ts(7)},{type:'awake',idx:1,start:ts(10)}];
test('meal projection does not mutate synthetic sleep events, rows or schedule',()=>{const before=structuredClone({events,rows,schedule});const s=calculateInstances({date:d,events,rows,state:schedule,now:ts(7)});assert.deepEqual({events,rows,schedule},before);assert.equal(s.instances[0].ts,ts(7,30));assert.equal(s.instances[0].status,'actual');assert.equal(s.instances[1].ts,ts(10,30));assert.equal(s.instances[1].status,'predicted');assert.equal(s.instances[2].ts,ts(16));assert.equal(s.instances[2].status,'fixed')});
test('future prediction follows wake, locked manual and linked meals keep time',()=>{let s=calculateInstances({date:d,events,rows,state:schedule,now:ts(7)});s=calculateInstances({date:d,events:[...events,ts(10,20)],rows,state:s,now:ts(9)});assert.equal(s.instances[1].ts,ts(10,50));s=setManualInstance(s,instanceId('b',d),ts(11,10));const linked=rawEvent(instanceId('a',d),'plan','07:30');s=calculateInstances({date:d,events:[ts(7,10),ts(9),ts(10,40)],rows,state:s,now:ts(7),entries:[linked]});assert.equal(s.instances[0].ts,ts(7,30));assert.equal(s.instances[1].ts,ts(11,10));assert(s.instances[1].locked)});
test('explicit plan/fact association suppresses only represented projected instance; both plan and fact retained',()=>{const s=calculateInstances({date:d,events,rows,state:schedule,now:ts(7)});const plan=rawEvent(instanceId('a',d),'plan','07:30'),actual=rawEvent('fact-1','actual','07:35',{planId:plan.id});const timeline=combineTimeline({date:d,instances:s.instances,entries:[actual,plan]});assert.equal(timeline.filter(x=>x.instanceId===plan.id).length,2);assert.equal(timeline.filter(x=>x.source==='instance').length,2);assert.equal(timeline.find(x=>x.id==='fact-1').kind,'actual');assert.equal(timeline.find(x=>x.id===plan.id).kind,'plan');const free=rawEvent('free-plan','plan','07:30');assert.equal(combineTimeline({date:d,instances:s.instances,entries:[free]}).filter(x=>x.source==='instance').length,3)});
test('new V2 food journal still blank, introduced-only and composite restrictions, no false intake stats',()=>{const f=emptyFood();assert.equal(f.entries.length,0);assert(f.foods.every(x=>x.status==='new'));const rice=f.foods.find(x=>x.name==='Рисовая каша'),pear=f.foods.find(x=>x.name==='Груша');rice.status=pear.status='introduced';const r=suggestions([rice.id],'breakfast',f.foods,f.templates);assert.deepEqual(r.missing,['fruit']);assert.deepEqual(r.byGroup.fruit.map(x=>x.id),[pear.id]);const e={id:'a',date:d,meal:'breakfast',kind:'actual',time:'07:30',note:'',intake:'none',items:[rice.id],snapshot:snapshot([rice.id],f.foods)};assert.equal(diversity([e],f.foods),0);f.entries.push(e);assert.equal(validateFood(f).entries.length,1)});
test('sleep and food use distinct local storage keys; separate food code does not perform external network calls',()=>{const sleep=read('index.html'),food=read('meals/app.mjs'),schedule=read('js/meal-schedule.mjs');assert.match(sleep,/KEY = 'rezhim-malysha-v1'/);assert.match(sleep,/SYNC_KEY = 'rezhim-malysha-sync-v1'/);assert.match(food,/key='rezhim-meals-v1',demoKey='rezhim-meals-demo-v1'/);for(const code of [food,schedule])assert.doesNotMatch(code,/\b(fetch\s*\(|XMLHttpRequest\b|WebSocket\s*\(|sendBeacon\s*\(|EventSource\s*\()/)});

test('parent and child message bridge check same origin and exact frame/parent identity, validate actual saved record',()=>{
 const parent=read('js/routine.mjs'),child=read('meals/app.mjs');
 assert.match(parent,/e\.origin!==origin\|\|origin==='null'\|\|e\.source!==\$\('mealsFrame'\)\.contentWindow/);
 assert.match(child,/window\.parent===window\|\|e\.source!==window\.parent\|\|e\.origin!==location\.origin\|\|location\.origin==='null'/);
 assert.match(parent,/\.postMessage\([^\n]*,origin\)/);assert.match(child,/\.postMessage\([^\n]*,location\.origin\)/);
 assert.match(parent,/m\.type==='saved'[^\n]*foodEntries\(\)\.some\(x=>x\.id===m\.id&&x\.kind===m\.kind\)/);
 assert.match(child,/m\.type!=='open'[^\n]*Object\.hasOwn\(meals,m\.meal\)[^\n]*isDate\(m\.date\)/);
 assert.doesNotMatch(parent+/\n/.source+child,/postMessage\([^\n]*,\s*['"]\*['"]\)/);
 assert.match(child,/isDemo=false;date=m\.date/); // routine opens personal mode, not a demo journal
 assert.match(child,/if\(!isDemo\)bridgeNotify\('changed'\)/);
});
test('V1 relative origin separation preserved; V2 migration requires explicit file and confirmation (mode-specific)',()=>{
 const p=read('js/routine.mjs'),child=read('meals/app.mjs');assert.match(p,/SKEY='rezhim-meal-schedule-v1',MKEY='rezhim-meals-v1'/);
 assert.doesNotMatch(p+child,/getItem\(\s*['"]my-plate-v1/);
 assert.match(child,/pendingImport=prepareRestore\(json,isDemo\?'demo':'personal'\)/);
 const backup=read('meals/backup.mjs');assert.match(backup,/payload\?\.format==='my-plate'&&payload\.mode===mode/);assert.match(backup,/payload\.mode!==mode/);
 assert.match(child,/pendingImport=prepareRestore[^\n]*openModal\('Восстановить дневник\?'/);
 assert.match(child,/action==='confirm-import'\)\{if\(!pendingImport\)return;try\{if\(!isDemo\)storage\.assertCurrent\?\.\(\);const changed=restoreLocal\(storage,pendingImport[^\n]*if\(isDemo\)sample=pendingImport\.data;else personal=pendingImport\.data/);
 assert.doesNotMatch(child,/localStorage\.clear\(/);
});
