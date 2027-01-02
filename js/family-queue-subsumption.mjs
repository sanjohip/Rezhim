// Additional conservative proof for releasing an unproven historical queue.
// Exact per-record compatibility supplements the general three-way merge:
// derived time/lock heuristics are not evidence that a queued value was saved.
import {canonicalJson,encodeBundle,mergeBundles,validateBundle} from './family-bundle.mjs?v=21';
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
// The only new legacy relaxation is a queued exact local copy with older
// same-shape sleep preferences. Every other section, every recorded current
// mark and historical row must be byte-equivalent to the local snapshot.
// The fresh result must contain the old exact archive rows and the same live
// day with all of its recorded marks intact (possibly extended by the peer).
// Callers may use this only when all exact original snapshots are preserved.
export function queuedSettingsOnlyContained({queued:q,fresh:f,base:b,local:l,remote:r}){
 if(![q,f,b,l,r].every(x=>x?.sleep)||![q,l,r].every(x=>x.sleep.S.win.length===f.sleep.S.win.length))return false;
 if(same(q.sleep.S,l.sleep.S)&&same(q.sleep.S,f.sleep.S))return false;
 // A shared old cardinality may differ only if both current copies and the
 // queued copy agree on the new shape. Do not normalize the historical base
 // for a rollover or archive edit; its old shape is needed to prove those.
 if(b.sleep.S.win.length!==f.sleep.S.win.length&&(!same(b.sleep.AR,l.sleep.AR)||!same(l.sleep.AR,r.sleep.AR)||!same(r.sleep.AR,f.sleep.AR)||!same(b.sleep.ST.over,f.sleep.ST.over)||!['events','nw','qw','nl'].every(k=>b.sleep.ST[k].length<=f.sleep.ST[k].length&&b.sleep.ST[k].every((v,i)=>v===f.sleep.ST[k][i]))))return false;
 const lm=new Map(l.meals.entries.map(e=>[e.id,e])),bm=new Map(b.meals.entries.map(e=>[e.id,e])),qm=new Map(q.meals.entries.map(e=>[e.id,e]));
 // Later local saves may add new factual or planned records, never alter
 // or remove a queued record. Omitted base records cannot be resurrected.
 if(q.meals.entries.some(e=>!same(e,lm.get(e.id)))||l.meals.entries.some(e=>!qm.has(e.id)&&bm.has(e.id)))return false;
 const normalize=x=>({...x,meals:{...x.meals,entries:l.meals.entries},sleep:{...x.sleep,S:f.sleep.S,ST:l.sleep.ST}});
 if(!same(normalize(q),normalize(l)))return false;
 const m=new Map(f.sleep.AR.map(row=>[row.ev[0],row]));
 if(q.sleep.AR.some(row=>!same(row,m.get(row.ev[0]))))return false;
 const qs=q.sleep.ST,fs=f.sleep.ST,ls=l.sleep.ST,prefix=(a,c)=>a.length<=c.length&&a.every((v,i)=>v===c[i]);
 if(!same(qs.over,fs.over)||!same(qs.over,ls.over)||!['events','nw','qw','nl'].every(k=>prefix(qs[k],fs[k])&&prefix(qs[k],ls[k])))return false;
 return true;
}
export function queueContained({queued,fresh,base,local,remote,allowOldSleepSettings=false}){
 try{
  let [q,f,b,l,r]=[queued,fresh,base,local,remote].map(x=>validateBundle(x,{strict:true}));
  const settingsProof=allowOldSleepSettings&&queuedSettingsOnlyContained({queued:q,fresh:f,base:b,local:l,remote:r});
  if(settingsProof){
   const normalize=x=>({...x,sleep:{...x.sleep,S:f.sleep.S}});
   [q,b,l,r]=[q,b,l,r].map(normalize);
  }
  // Both independent merges must produce an identical fresh candidate.
  const fp=encodeBundle(f);
  for(const [a,c] of [[q,f],[f,q]]){const m=mergeBundles({local:a,remote:c,base:b});if(m.status!=='ready'||encodeBundle(m.bundle)!==fp)return false}
  const exact=(name,field,key='id')=>atoms(q[name][field],f[name][field],b[name][field],key);
  return exact('meals','foods')&&exact('meals','entries')&&templateAtoms(q.meals.templates,f.meals.templates,b.meals.templates)
    &&exact('week','favorites')&&exact('week','shopping','week')&&exact('observations','records')&&exact('introductions','records')
    &&exact('schedule','templates')&&exact('schedule','instances')
    &&(same(q.rotation,f.rotation)||same(q.rotation,b.rotation))
    &&(same(q.activities,f.activities)||same(q.activities,b.activities))
    &&(settingsProof||queuedSleepContained(q.sleep,f.sleep,b.sleep,l.sleep,r.sleep));
 }catch{return false}
}
