import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {OBS_KEYS,emptyObservations,validateObservations,filterObservations,observationReport,backupObservations,importObservations,loadObservations,persistObservations} from '../meals/observations.mjs';
const entry=(changes={})=>({id:'o1',date:'2026-12-30',time:'09:05',appetite:'some',note:'ЛИЧНАЯ заметка',reaction:'РЕАКЦИЯ наблюдение',mealId:'meal1',mealLabel:'Связанный завтрак',foodId:'f1',foodLabel:'Яблоко',...changes});
const state=(...records)=>({version:1,records});
const range={from:'2026-12-29',to:'2026-12-31'};
const fakeStorage=()=>{const map=new Map();return {getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),map}};
test('canonical schema validates date, time, IDs, empty rows and duplicate rows',()=>{
 assert.equal(validateObservations(state(entry())).records[0].foodId,'f1');
 for(const row of [entry({date:'2026-02-30'}),entry({time:'24:00'}),entry({appetite:'unknown'}),entry({id:'<x>'}),entry({foodId:'bad id'}),entry({note:'a'.repeat(2001)}),entry({note:'',reaction:'',mealId:null,mealLabel:'',foodId:null,foodLabel:'',appetite:''})])assert.throws(()=>validateObservations(state(row)));
 assert.throws(()=>validateObservations(state(entry(),entry())));assert.deepEqual(validateObservations(emptyObservations()),emptyObservations());
});
test('filtering by inclusive date, appetite, reaction and Cyrillic search; newest first',()=>{
 const s=state(entry(),entry({id:'o2',date:'2026-12-29',reaction:'',note:'Игра'}),entry({id:'o3',date:'2027-01-01'}));
 assert.deepEqual(filterObservations(s,range).map(r=>r.id),['o1','o2']);assert.deepEqual(filterObservations(s,{...range,reactionOnly:true}).map(r=>r.id),['o1']);assert.equal(filterObservations(s,{query:'иГрА'})[0].id,'o2');assert.equal(filterObservations(s,{appetite:'none'}).length,0);assert.throws(()=>filterObservations(s,{from:'2026-12-31',to:'2026-12-30'}));
});
test('selected report sections and sensitive details are absent unless selected',()=>{
 const data=state(entry());const meal={date:'2026-12-30',time:'09:00',kind:'actual',meal:'breakfast',snapshot:[{name:'СОСТАВ',ingredients:['ИНГРЕДИЕНТ']}],note:'ЕДА_ЛИЧНО',intake:'all'};const sleep={date:'2026-12-30',time:'10:00',end:'11:00',durationMinutes:60,type:'Дневной сон'};
 const sources={meals:[meal,{...meal,kind:'plan',snapshot:[{name:'ПЛАН'}]}],sleepRows:[sleep]};
 let r=observationReport(data,{...range,includeObservations:false,includeActualMeals:false,includeSleep:false},sources);for(const token of ['РЕАКЦИЯ','ЛИЧНАЯ','СОСТАВ','ИНГРЕДИЕНТ','Дневной сон','ПЛАН','ЕДА_ЛИЧНО','Яблоко'])assert.ok(!r.includes(token),token);
 r=observationReport(data,{...range,includeObservations:true,includeActualMeals:true,includeSleep:true,includeNotes:false,includeIngredients:false},sources);assert.match(r,/РЕАКЦИЯ/);assert.match(r,/Дневной сон/);assert.match(r,/Завтрак/);for(const token of ['ЛИЧНАЯ','СОСТАВ','ИНГРЕДИЕНТ','ПЛАН','ЕДА_ЛИЧНО','Яблоко'])assert.ok(!r.includes(token),token);
 r=observationReport(data,{...range,includeObservations:true,includeActualMeals:true,includeIngredients:true,includeNotes:true,includeMeal:true},sources);for(const token of ['ЛИЧНАЯ','СОСТАВ','ИНГРЕДИЕНТ','ЕДА_ЛИЧНО','Яблоко'])assert.ok(r.includes(token),token);assert.ok(!r.includes('meal1'));assert.ok(!r.includes('ПЛАН'));assert.match(observationReport(data,{...range,includeSleep:true}),/Источник сна недоступен/);
});
test('strict demo isolation in both storage and mode-validated backup',()=>{
 const ls=fakeStorage(),data=state(entry());assert.equal(persistObservations(ls,'demo',data).ok,true);assert.equal(loadObservations(ls,'personal').data.records.length,0);assert.equal(loadObservations(ls,'demo').data.records.length,1);const b=backupObservations(data,'demo');assert.throws(()=>importObservations(b,'personal'));assert.deepEqual(importObservations(b,'demo'),data);assert.throws(()=>importObservations({...b,data:{version:2,records:[]}},'demo'));
 ls.setItem(OBS_KEYS.personal,'corrupt');assert.ok(loadObservations(ls,'personal').error);assert.equal(ls.getItem(OBS_KEYS.personal),'corrupt');assert.equal(persistObservations({setItem(){throw Error('quota')}},'personal',data).ok,false);
});
test('untrusted text is kept literal and DOM text not parsed; no network or remote resources',()=>{
 const literal='<img src=x onerror=alert(1)> & <script>test</script>';const data=state(entry({note:literal}));assert.equal(validateObservations(data).records[0].note,literal);assert.ok(observationReport(data,{...range,includeNotes:true}).includes(literal));const source=readFileSync(new URL('../meals/observations.mjs',import.meta.url),'utf8')+readFileSync(new URL('../meals/observations.css',import.meta.url),'utf8');assert.doesNotMatch(source,/innerHTML|outerHTML|insertAdjacentHTML|\bfetch\s*\(|XMLHttpRequest|sendBeacon|https?:\/\//);assert.match(source,/textContent/);assert.match(source,/window\.confirm/);
});
