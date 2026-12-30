import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeWeek,summarizePeriod,weekStart} from '../js/weekly-analytics.mjs';
process.env.TZ='Europe/Berlin';
const at=s=>new Date(s).getTime(), now=at('2027-01-03T23:00:00');
const archive=(ev,nightEnd,nw=[],qw=[])=>({ev:ev.map(at),nightEnd:at(nightEnd),nw:nw.map(at),qw:qw.map(at)});
const find=(r,date)=>r.days.find(d=>d.date===date);
test('Monday week and actual night crosses local midnight; night waking subtracted',()=>{
  const data={now,archive:[archive(['2026-12-29T22:00:00','2026-12-29T22:00:00'],'2026-12-30T07:00:00',['2026-12-30T02:00:00','2026-12-30T02:30:00'],['2026-12-30T04:30:00'])]};
  const r=summarizeWeek(data,'2026-12-30');
  assert.equal(weekStart('2027-01-03'),'2026-12-28');
  assert.equal(find(r,'2026-12-29').sleepMinutes,120);
  assert.equal(find(r,'2026-12-30').sleepMinutes,390);
  assert.equal(find(r,'2026-12-30').awakeMinutes,30);
  assert.equal(r.totals.sleepMinutes,510);
  assert.equal(r.totals.nightSleepMinutes,510);
  assert.equal(r.totals.quickWakes,1);
  assert.equal(r.totals.nightWakes,1);
  assert.deepEqual(find(r,'2026-12-30').morningWakes,[at('2026-12-30T07:00:00')]);
  assert.equal(find(r,'2026-12-31').sleepMinutes,null);
});
test('unfinished current day not projected; actual nap and awake boundaries',()=>{
 const data={now,events:['2026-12-30T07:00:00','2026-12-30T11:00:00','2026-12-30T12:30:00','2026-12-30T22:00:00'].map(at),nightActive:true};
 const r=summarizeWeek(data,'2026-12-30');
 assert.equal(r.totals.sleepMinutes,90);
 assert.equal(r.totals.napMinutes,90);
 assert.equal(r.totals.completedNaps,1);
 assert.equal(r.totals.nightSleepMinutes,null);
 assert.equal(r.totals.awakeMinutes,810);
 const live={...data,nightWakes:['2026-12-30T23:00:00','2026-12-30T23:30:00','2026-12-31T02:00:00'].map(at)};
 const r2=summarizeWeek(live,'2026-12-30');
 assert.equal(r2.totals.nightSleepMinutes,210);
 assert.equal(r2.totals.awakeMinutes,840);
});
test('spring and fall DST uses actual elapsed duration, not 24-hour day',()=>{
 const spring=summarizePeriod({now,archive:[archive(['2026-03-28T22:00:00','2026-03-28T22:00:00'],'2026-03-29T07:00:00')]},'2026-03-28','2026-03-29');
 assert.equal(spring.days[0].sleepMinutes,120);
 assert.equal(spring.days[1].sleepMinutes,360);
 const fall=summarizePeriod({now,archive:[archive(['2026-10-24T22:00:00','2026-10-24T22:00:00'],'2026-10-25T07:00:00')]},'2026-10-24','2026-10-25');
 assert.equal(fall.days[1].sleepMinutes,480);
});
test('unique actual records and historical ingredients; refusals count separately; plans excluded',()=>{
 const atom=id=>({id,name:id,groups:['fruit']});
 const entry=(id,date,kind,intake,ids)=>({id,date,kind,intake,snapshot:[{id:'composite',atoms:ids.map(atom)}]});
 const a=entry('a','2026-12-28','actual','all',['apple','pear','apple']);
 const data={now,entries:[a,a,entry('b','2026-12-29','actual','none',['banana']),entry('c','2026-12-29','plan','all',['orange']),entry('d','2026-12-30','actual','some',['apple','kiwi'])]};
 const before=JSON.stringify(data),r=summarizeWeek(data,'2026-12-30');
 assert.equal(r.totals.foodLogs,3); assert.equal(r.totals.ingredients,3); assert.equal(r.totals.refusedLogs,1);
 assert.equal(find(r,'2026-12-29').ingredients,0); assert.equal(find(r,'2026-12-31').foodLogs,null);
 assert.equal(JSON.stringify(data),before);
});
test('duplicated archived periods do not inflate totals',()=>{
 const a=archive(['2026-12-29T22:00:00','2026-12-29T22:00:00'],'2026-12-30T07:00:00');
 assert.equal(summarizeWeek({now,archive:[a,a]},'2026-12-30').totals.sleepMinutes,540);
});
test('actual archive morning closes an open night waking interval',()=>{
 const a=archive(['2026-12-29T21:00:00','2026-12-29T22:00:00'],'2026-12-30T07:00:00',['2026-12-30T06:30:00']);
 assert.equal(summarizeWeek({now,archive:[a]},'2026-12-30').totals.sleepMinutes,510);
});
test('future events and malformed period do not manufacture data',()=>{
 const r=summarizeWeek({now,events:[at('2026-12-30T07:00:00'),now+1],entries:[{id:'f',kind:'actual',date:'2027-01-04'}]},'2026-12-30');
 assert.equal(r.totals.sleepMinutes,null);
 assert.equal(r.totals.awakeMinutes,null);
 assert.equal(r.totals.foodLogs,null);
 assert.throws(()=>summarizePeriod({},'2026-02-31','2026-03-03'),RangeError);
});
