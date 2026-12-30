import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {INTRO_KEYS,emptyIntroductions,validateIntroductions,startIntroduction,recordIntroduction,confirmIntroductionNext,resumeIntroduction,cancelIntroduction,confirmIntroductionFinal,backupIntroductions,importIntroductions,loadIntroductions,persistIntroductions} from '../meals/introduction.mjs';
const id='intro1', date='2026-01-01';
const start=()=>startIntroduction(emptyIntroductions(),{foodId:'f1',foodName:'Продукт А',id,date});
const trial=(data,d,reaction='none')=>recordIntroduction(data,id,{date:d,quantity:'Записанный объём',reaction,notes:'Отметка семьи'});
const next=data=>confirmIntroductionNext(data,id);
const latest=data=>data.records[0];
test('three manual distinct dated stages, separate explicit next and final confirmations, immutable input',()=>{
 let d=start();const before=JSON.stringify(d);assert.throws(()=>confirmIntroductionFinal(d,id));assert.throws(()=>next(d));assert.throws(()=>trial(d,'2025-12-31'));
 let x=trial(d,date);assert.equal(JSON.stringify(d),before);assert.equal(latest(x).phase,'next');assert.throws(()=>trial(x,'2026-01-02'));assert.throws(()=>confirmIntroductionFinal(x,id));
 x=next(x);assert.equal(latest(x).stage,2);assert.throws(()=>trial(x,date));assert.throws(()=>next(x));x=trial(x,'2026-01-03');x=next(x);assert.equal(latest(x).stage,3);x=trial(x,'2026-01-08');assert.equal(latest(x).phase,'final');assert.equal(latest(x).status,'active');assert.throws(()=>next(x));
 const completed=confirmIntroductionFinal(x,id);assert.equal(latest(completed).status,'completed');assert.equal(latest(x).status,'active');assert.deepEqual(latest(completed).entries.map(e=>e.stage),[1,2,3]);assert.throws(()=>confirmIntroductionFinal(completed,id));
});
test('uncertain or observed outcome explicitly pauses; manual resume repeats stage on later date and preserves reactions',()=>{
 for(const reaction of ['unsure','observed']){let d=trial(start(),date,reaction);assert.equal(latest(d).status,'paused');assert.throws(()=>next(d));assert.throws(()=>trial(d,'2026-01-02'));assert.throws(()=>confirmIntroductionFinal(d,id));d=resumeIntroduction(d,id);assert.equal(latest(d).stage,1);assert.throws(()=>trial(d,date));d=trial(d,'2026-01-02');assert.equal(latest(d).phase,'next');assert.deepEqual(latest(d).entries.map(e=>e.reaction),[reaction,'none']);assert.equal(latest(next(d)).stage,2)}
});
test('cancellation keeps complete history and cannot be silently resumed; duplicate active product rejected',()=>{
 let d=trial(start(),date,'observed');assert.throws(()=>startIntroduction(d,{foodId:'f1',foodName:'Продукт А',id:'intro2',date}));const x=cancelIntroduction(d,id);assert.equal(latest(x).status,'cancelled');assert.deepEqual(latest(x).entries,latest(d).entries);assert.throws(()=>resumeIntroduction(x,id));assert.throws(()=>next(x));assert.throws(()=>confirmIntroductionFinal(x,id));assert.throws(()=>startIntroduction(x,{foodId:'f1',foodName:'Продукт А',id:'intro2',date}));const newRound=startIntroduction(x,{foodId:'f1',foodName:'Продукт А',id:'intro2',date:'2026-01-02'});assert.equal(newRound.records.length,2);
});
test('validator rejects malformed sequence, dates, states, IDs, empty quantities, false completion and duplicated stage',()=>{
 const d=trial(start(),date);const bads=[{...latest(d),stage:3},{...latest(d),status:'completed',phase:'closed'},{...latest(d),id:'bad id'},{...latest(d),entries:[{...latest(d).entries[0],stage:2}]},{...latest(d),entries:[{...latest(d).entries[0],quantity:' '}]},{...latest(d),entries:[...latest(d).entries,{...latest(d).entries[0],stage:2}]},{...latest(d),entries:[...latest(d).entries,{...latest(d).entries[0],date:'2026-01-02',stage:1}]}];
 for(const r of bads)assert.throws(()=>validateIntroductions({version:1,records:[r]}));assert.throws(()=>validateIntroductions({version:1,records:[latest(d),{...latest(d),id:'other'}]}));assert.throws(()=>trial(start(),date,'possible'));assert.throws(()=>trial(start(),'2026-02-31'));
});
test('local storage and backup isolate demo and personal; corrupted or blocked storage cannot silently report success',()=>{
 const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};const data=start();assert.equal(persistIntroductions(storage,'demo',data).ok,true);assert.equal(loadIntroductions(storage,'personal').data.records.length,0);assert.deepEqual(loadIntroductions(storage,'demo').data,data);const b=backupIntroductions(data,'demo');assert.throws(()=>importIntroductions(b,'personal'));assert.deepEqual(importIntroductions(b,'demo'),data);map.set(INTRO_KEYS.personal,'corrupt');assert.ok(loadIntroductions(storage,'personal').error);assert.equal(map.get(INTRO_KEYS.personal),'corrupt');assert.equal(persistIntroductions({setItem(){throw Error('quota')}},'personal',data).ok,false);assert.throws(()=>importIntroductions({...b,data:{version:0}},'demo'));
});
test('family notes and quantities are literal text and unknown fields stripped; pure module does not contact network',()=>{
 const txt='<img src=x onerror=alert(1)>',d=recordIntroduction(start(),id,{date,quantity:txt,reaction:'none',notes:txt});assert.equal(latest(d).entries[0].quantity,txt);assert.equal(latest(d).entries[0].notes,txt);const withExtra={...d,token:'SECRET_MARKER',records:[{...latest(d),token:'SECRET_MARKER'}]};assert.equal(JSON.stringify(validateIntroductions(withExtra)).includes('SECRET_MARKER'),false);assert.doesNotMatch(readFileSync(new URL('../meals/introduction.mjs',import.meta.url),'utf8'),/fetch\s*\(|XMLHttpRequest|sendBeacon|https?:\/\//)
});
