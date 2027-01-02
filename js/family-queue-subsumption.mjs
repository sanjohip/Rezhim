// Additional conservative proof for releasing an unproven historical queue.
// Exact per-record compatibility supplements the general three-way merge:
// derived time/lock heuristics are not evidence that a queued value was saved.
import {canonicalJson,encodeBundle,mergeBundles,validateBundle} from './family-bundle.mjs?v=20';
const same=(a,b)=>a===undefined||b===undefined?a===b:canonicalJson(a)===canonicalJson(b);
const map=(rows,key)=>{const m=new Map();for(const row of rows){const id=row[key];if(id===undefined||m.has(id))throw Error('ambiguous key');m.set(id,row)}return m};
function atoms(q,f,b,key){
 const qm=map(q,key),fm=map(f,key),bm=map(b,key);
 for(const id of new Set([...qm.keys(),...fm.keys(),...bm.keys()]))if(!same(qm.get(id),fm.get(id))&&!same(qm.get(id),bm.get(id)))return false;
 return true;
}
function templateAtoms(q,f,b){for(const k of new Set([...Object.keys(q),...Object.keys(f),...Object.keys(b)]))if(!same(q[k],f[k])&&!same(q[k],b[k]))return false;return true}
const liveFromArchive=row=>({events:row.ev,over:row.over,nw:row.nw,qw:row.qw,nl:row.nl});
export function queuedSleepContained(q,f,b,l,r){
 if(!q||!f||!b||!l||!r||![f,b,l,r].some(x=>same(x,q)))return false;
 const qr=map(q.AR.map(row=>({id:row.ev[0],row})),'id'),fr=map(f.AR.map(row=>({id:row.ev[0],row})),'id'),br=map(b.AR.map(row=>({id:row.ev[0],row})),'id');
 // Unique latest row may move from archive to current only via the exact
 // prior-base morning undo. No guessed day identity or archive deletion.
 const previous=[...b.AR].sort((a,c)=>c.ev[0]-a.ev[0])[0];
 const exactUndo=previous&&b.ST.events.length===1&&previous.nightEnd===b.ST.events[0]&&same(liveFromArchive(previous),f.ST)&&!fr.has(previous.ev[0]);
 for(const [id,{row}] of qr){
  if(fr.has(id))continue;
  if(!exactUndo||id!==previous.ev[0]||!same(row,br.get(id)?.row))return false;
 }
 return true;
}
export function queueContained({queued,fresh,base,local,remote}){
 try{
  const [q,f,b,l,r]=[queued,fresh,base,local,remote].map(x=>validateBundle(x,{strict:true}));
  // Both independent merges must produce an identical fresh candidate.
  const fp=encodeBundle(f);
  for(const [a,c] of [[q,f],[f,q]]){const m=mergeBundles({local:a,remote:c,base:b});if(m.status!=='ready'||encodeBundle(m.bundle)!==fp)return false}
  const exact=(name,field,key='id')=>atoms(q[name][field],f[name][field],b[name][field],key);
  return exact('meals','foods')&&exact('meals','entries')&&templateAtoms(q.meals.templates,f.meals.templates,b.meals.templates)
    &&exact('week','favorites')&&exact('week','shopping','week')&&exact('observations','records')&&exact('introductions','records')
    &&exact('schedule','templates')&&exact('schedule','instances')
    &&(same(q.rotation,f.rotation)||same(q.rotation,b.rotation))
    &&(same(q.activities,f.activities)||same(q.activities,b.activities))
    &&queuedSleepContained(q.sleep,f.sleep,b.sleep,l.sleep,r.sleep);
 }catch{return false}
}
