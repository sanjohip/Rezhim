/** Deterministic local family meal rotation. No I/O, no saved-plan mutation. */
import {foodGroups,known,atoms,entryAtoms,isDate,shiftDate,defaultTimes} from './model.mjs';

export const poolRoles=['porridge','garnish','meat','fish','vegetable','fruit','dairy','additions','dishes'];
const ROLE_LABEL={porridge:'каша на завтрак',garnish:'обычный гарнир',protein:'мясо или рыба',meat:'мясо',fish:'рыба',vegetable:'овощи',fruit:'фрукты',dairy:'кисломолочные продукты',additions:'добавки',dish:'готовое блюдо',dishes:'готовые блюда'};
const requirements={breakfast:['porridge','fruit'],lunch:['garnish','protein','vegetable'],snack:['dairy','fruit'],dinner:['garnish','protein','vegetable']};
const mealOrder=Object.keys(requirements);
const safeId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
function uniqueIds(x){if(!Array.isArray(x)||x.length>2000||x.some(id=>!safeId(id))||new Set(x).size!==x.length)throw Error('Некорректный набор продуктов');return [...x]}
export function emptyRotation(){return {version:1,pools:Object.fromEntries(poolRoles.map(r=>[r,[]])),excluded:[],allowedMealsByProduct:{},autoDishes:false}}
export function validateRotation(s){
 if(!s||s.version!==1||!s.pools||typeof s.pools!=='object'||Array.isArray(s.pools))throw Error('Некорректные настройки чередования');
 const pools=Object.fromEntries(poolRoles.map(r=>[r,uniqueIds(s.pools[r]??[])])),excluded=uniqueIds(s.excluded??s.seasonExcluded??[]);
 const allowedMealsByProduct={};
 if(s.allowedMealsByProduct!==undefined&&(!s.allowedMealsByProduct||typeof s.allowedMealsByProduct!=='object'||Array.isArray(s.allowedMealsByProduct)||Object.keys(s.allowedMealsByProduct).length>2000))throw Error('Некорректные ограничения приёмов пищи');
 for(const [id,allowed] of Object.entries(s.allowedMealsByProduct||{})){
  if(!safeId(id)||!Array.isArray(allowed)||allowed.some(m=>!mealOrder.includes(m))||new Set(allowed).size!==allowed.length)throw Error('Некорректные ограничения приёмов пищи');
  Object.defineProperty(allowedMealsByProduct,id,{value:[...allowed],enumerable:true,writable:true,configurable:true})
 }
 if(s.autoDishes!==undefined&&typeof s.autoDishes!=='boolean')throw Error('Некорректная настройка готовых блюд');
 return {version:1,pools,excluded,allowedMealsByProduct,autoDishes:s.autoDishes===true};
}
const mapFoods=db=>new Map((db?.foods||[]).map(f=>[f.id,f]));
function allIds(f,by,seen=new Set()){if(!f||seen.has(f.id))return new Set();const next=new Set([...seen,f.id]),ids=new Set([f.id]);for(const id of f.ingredients||[])for(const i of allIds(by.get(id),by,next))ids.add(i);return ids}
function groupMatch(role,g){return role==='protein'?g.some(x=>x==='meat'||x==='fish'):role==='porridge'?g.includes('grain'):role==='garnish'?g.some(x=>x==='grain'||x==='vegetable'||x==='legume'):role==='additions'?true:g.includes(role)}
function roleGroup(role,f,foods){return groupMatch(role,foodGroups(f,foods))}
function mealViolations(db,s,id,meal){const by=mapFoods(db),f=by.get(id),violations=[];
 if(!f)return [{id,name:'Неизвестный продукт',meal}];
 for(const ref of allIds(f,by)){const item=by.get(ref),configured=Object.hasOwn(s.allowedMealsByProduct,ref)?s.allowedMealsByProduct[ref]:null,inline=Array.isArray(item?.allowedMeals)?item.allowedMeals:null;
  if(configured&&!configured.includes(meal)||inline&&!inline.includes(meal))violations.push({id:ref,name:item?.name||ref,meal})}
 return violations
}
export function allowedAtMeal(db,settings,id,meal){return mealOrder.includes(meal)&&mealViolations(db,validateRotation(settings),id,meal).length===0}
export function validateMealItems({db,settings,meal,items}){
 if(!mealOrder.includes(meal)||!Array.isArray(items))return {ok:false,reason:'Некорректный приём пищи.',violations:[]};
 const s=validateRotation(settings),violations=[...new Map(items.flatMap(id=>mealViolations(db,s,id,meal)).map(x=>[x.id,x])).values()];
 return {ok:!violations.length,reason:violations.length?'Для этого приёма пищи ограничены: '+violations.map(x=>x.name).join(', ')+'.':'',violations}
}
function eligibleFood(f,db,s,meal){const by=mapFoods(db),excluded=new Set(s.excluded);return !!f&&known(f,db.foods)&&![...allIds(f,by)].some(id=>excluded.has(id))&&(!meal||!mealViolations(db,s,f.id,meal).length)}
/** A prepared dish covers three distinct atomic ingredients, not just three labels on one ingredient. */
export function dishCoverage(db,settings,id,meal){
 const s=validateRotation(settings),by=mapFoods(db),f=by.get(id);
 if(!f||!f.ingredients?.length||meal&&!['lunch','dinner'].includes(meal)||!eligibleFood(f,db,s,meal))return null;
 return coverageFromAtoms(atoms(f,db.foods),s);
}
function coverageFromAtoms(a,s){
 const indiv=[...new Map(a.map(x=>[x.id,x])).values()],targets=['garnish','protein','vegetable'],
 selected={garnish:s.pools.garnish,protein:[...s.pools.meat,...s.pools.fish],vegetable:s.pools.vegetable};
 // At most two other slots can block a candidate; top three per slot suffice for optimal distinct matching.
 const candidates=Object.fromEntries(targets.map(role=>[role,indiv.filter(a=>groupMatch(role,a.groups)&&!(role==='garnish'&&s.pools.porridge.includes(a.id))).sort((a,b)=>Number(selected[role].includes(b.id))-Number(selected[role].includes(a.id))||a.id.localeCompare(b.id)).slice(0,3)]));
 let best=null,score=-1,bestKey='';
 const walk=(i,m,used,n)=>{if(i===targets.length){const key=targets.map(r=>m[r]).join('|');if(n>score||n===score&&(!bestKey||key<bestKey)){score=n;bestKey=key;best={...m}}return}
  const role=targets[i];for(const a of candidates[role]){if(used.has(a.id))continue;
   walk(i+1,{...m,[role]:a.id},new Set([...used,a.id]),n+(selected[role].includes(a.id)?1:0))}
 };walk(0,{},new Set(),0);return best;
}

export function eligiblePool(db,settings,role,meal){const s=validateRotation(settings),by=mapFoods(db),foods=db?.foods||[];
 const ids=role==='protein'?[...new Set([...s.pools.meat,...s.pools.fish])]:s.pools[role==='dish'?'dishes':role]||[];
 return ids.map(id=>by.get(id)).filter(f=>eligibleFood(f,db,s,meal)&&(role==='dish'||role==='dishes'?!!dishCoverage(db,s,f.id,meal):roleGroup(role,f,foods))&&!(role==='garnish'&&s.pools.porridge.includes(f.id))).sort((a,b)=>a.id.localeCompare(b.id))
}
export function allowedPoolIds(db,settings,role,meal){return eligiblePool(db,settings,role,meal).map(f=>f.id)}
export function monday(date){if(!isDate(date))throw Error('Неверная дата');const d=new Date(date+'T12:00:00');return shiftDate(date,-((d.getDay()+6)%7))}
/** Actual overrides linked plan; when link absent use only unambiguous single plan in the same slot. */
export function effectiveEntries(entries=[]){const seen=new Set(),valid=entries.filter(e=>e&&safeId(e.id)&&!seen.has(e.id)&&(seen.add(e.id),true)&&isDate(e.date)&&mealOrder.includes(e.meal)&&['plan','actual'].includes(e.kind)),actual=valid.filter(e=>e.kind==='actual'),plans=valid.filter(e=>e.kind==='plan'),over=new Set(actual.map(e=>e.planId).filter(Boolean));
 for(const a of actual){if(a.planId&&plans.some(p=>p.id===a.planId))continue;const same=plans.filter(p=>p.date===a.date&&p.meal===a.meal&&!over.has(p.id));if(same.length===1)over.add(same[0].id)}
 return valid.filter(e=>e.kind==='actual'||!over.has(e.id));
}
function actualAtoms(e,db){return e.kind==='actual'&&e.intake==='none'?[]:entryAtoms(e,db.foods)}
const fishAtoms=a=>a.some(x=>x.groups?.includes('fish'));
function itemAtoms(ids,db){const by=mapFoods(db);return ids.flatMap(id=>atoms(by.get(id),db.foods))}
function hasFish(ids,db){return fishAtoms(itemAtoms(ids,db))}
function increment(m,k,n=1){m.set(k,(m.get(k)||0)+n)}
function fishCounts(entries,db){const m=new Map();for(const e of entries)if(fishAtoms(actualAtoms(e,db)))increment(m,monday(e.date));return m}
const slot=(date,meal)=>date+'|'+meal;
function existingItems(e){return Array.isArray(e.items)?e.items:[]}
function entryRoleUse(e,eligible,db,role,s){const set=new Set(eligible.map(f=>f.id)),ids=new Set(existingItems(e));
 for(const a of actualAtoms(e,db))ids.add(a.id);
 if(e.kind==='actual'&&e.intake==='none')return [];
 const out=new Set([...ids].filter(id=>set.has(id)));
 if(s&&['garnish','protein','vegetable'].includes(role))for(const id of existingItems(e))if(s.pools.dishes.includes(id)){
  const historic=e.snapshot?.find(x=>x.id===id)?.atoms||itemAtoms([id],db),coverage=coverageFromAtoms(historic,s);if(coverage?.[role])out.add(coverage[role])
 }
 return [...out]
}
function selectedRoleFor(id,db,role){const by=mapFoods(db),f=by.get(id);return f&&roleGroup(role,f,db.foods)}
function conflictAtoms(f,used,db){return atoms(f,db.foods).some(a=>used.has(a.id))}
function countDateUse(date,mealRows,role,id){return mealRows.some(row=>row.date===date&&(row.meal==='lunch'||row.meal==='dinner')&&row.roles[role]===id)}
function rowIssues(row){const missing=requirements[row.meal].filter(r=>!row.roles[r]&&!(row.roles.dish&&row.coverage?.[r]));return missing.map(r=>'Нет доступного семейного варианта: '+ROLE_LABEL[r]+'.')}
function weightCmp(a,b,role,dayUsed,batch,history,last,date,db,settings){const ac=dayUsed.has(a.id)?1:0,bc=dayUsed.has(b.id)?1:0;if(ac!==bc)return ac-bc;
 const x=batch.get(role+'|'+a.id)||0,y=batch.get(role+'|'+b.id)||0;if(x!==y)return x-y;const ax=history.get(role+'|'+a.id)||0,bx=history.get(role+'|'+b.id)||0;if(ax!==bx)return ax-bx;
 const al=last.get(role+'|'+a.id)||'',bl=last.get(role+'|'+b.id)||'';return al.localeCompare(bl)||a.id.localeCompare(b.id)
}
export function rotationPreview({db,settings,startDate,days=2}){
 if(!db||!Array.isArray(db.foods)||!Array.isArray(db.entries)||!isDate(startDate)||!Number.isInteger(days)||days<1||days>31)throw Error('Неверный период меню');
 const s=validateRotation(settings),effective=effectiveEntries(db.entries),dates=Array.from({length:days},(_,i)=>shiftDate(startDate,i)),end=dates.at(-1),slots=new Map(),history=new Map(),last=new Map(),batch=new Map(),dateUse=new Map(),weekly=fishCounts(effective,db),issues=[],rows=[];
 const roles=['porridge','garnish','protein','vegetable','fruit','dairy','additions'],eligible=Object.fromEntries(roles.map(r=>[r,eligiblePool(db,s,r)]));
 for(const e of effective){const k=slot(e.date,e.meal);if(!slots.has(k))slots.set(k,[]);slots.get(k).push(e);
  if(e.date<shiftDate(startDate,-28)||e.date>end)continue;
  for(const role of requirements[e.meal])for(const id of entryRoleUse(e,eligible[role],db,role,s)){
   const key=role+'|'+id;increment(history,key);if(e.date>(last.get(key)||''))last.set(key,e.date);
   if(e.date>=startDate&&e.date<=end){increment(batch,key);const d=e.date+'|'+role;const use=dateUse.get(d)||new Set();use.add(id);dateUse.set(d,use)}
  }
 }
 for(const [w,n] of weekly)if(n>1&&dates.some(d=>monday(d)===w))issues.push('В неделе с '+w+' уже '+n+' приёмов с рыбой; существующие записи не изменены.');
 if(s.pools.porridge.some(id=>s.pools.garnish.includes(id)))issues.push('Продукты, отмеченные и кашей, и гарниром, исключены из гарниров. Настройте разные наборы.');
 for(const date of dates)for(const meal of mealOrder){
  const found=slots.get(slot(date,meal));if(found?.length){rows.push({date,meal,time:found[0].time||defaultTimes[meal],status:'existing',entries:found.map(e=>e.id),items:[...new Set(found.flatMap(existingItems))],roles:{},issues:[]});continue}
  const row={date,meal,time:defaultTimes[meal],status:'suggested',entries:[],items:[],roles:{},issues:[]},used=new Set();
  const useRole=(role,id)=>{let key=role+'|'+id;increment(batch,key);increment(history,key);last.set(key,date);const dayKey=date+'|'+role,dayUsed=dateUse.get(dayKey)||new Set();dayUsed.add(id);dateUse.set(dayKey,dayUsed)};
  if(s.autoDishes&&['lunch','dinner'].includes(meal)){
   const dayUsed=dateUse.get(date+'|garnish')||new Set();
   const dishes=eligiblePool(db,s,'dish',meal).map(f=>({f,c:dishCoverage(db,s,f.id,meal)})).filter(({f,c})=>c&&!dayUsed.has(c.garnish)&&!atoms(f,db.foods).some(a=>eligible.garnish.some(g=>g.id===a.id)&&dayUsed.has(a.id))&&(!hasFish([f.id],db)||(weekly.get(monday(date))||0)<1));
   dishes.sort((x,y)=>weightCmp({id:x.c.garnish},{id:y.c.garnish},'garnish',dayUsed,batch,history,last,date,db,s)||x.f.id.localeCompare(y.f.id));
   const regular=eligiblePool(db,s,'garnish',meal).filter(f=>!dayUsed.has(f.id)).sort((a,b)=>weightCmp(a,b,'garnish',dayUsed,batch,history,last,date,db,s))[0],d=dishes[0];
   if(d&&(!regular||weightCmp({id:d.c.garnish},regular,'garnish',dayUsed,batch,history,last,date,db,s)<=0)){
    row.roles.dish=d.f.id;row.coverage=d.c;row.items=[d.f.id];
    for(const role of ['garnish','protein','vegetable']){
     const ids=new Set([d.c[role],...atoms(d.f,db.foods).filter(a=>eligible[role].some(x=>x.id===a.id)&&a.id!==d.c.garnish&&a.id!==d.c.protein).map(a=>a.id)]);for(const id of ids)useRole(role,id)
    }
   }
  }
  if(!row.roles.dish)for(const role of requirements[meal]){
   const useDateKey=date+'|'+role,dayUsed=dateUse.get(useDateKey)||new Set();
   let candidates=eligiblePool(db,s,role,meal).filter(f=>!row.items.includes(f.id)&&!conflictAtoms(f,used,db)&&(!hasFish([f.id],db)||hasFish(row.items,db)||(weekly.get(monday(date))||0)<1));
   // Strictly different lunch/dinner garnishes on the same day. Across days repeat only once all eligible options have been used.
   if(role==='garnish'&&(meal==='lunch'||meal==='dinner'))candidates=candidates.filter(f=>!dayUsed.has(f.id));
   candidates.sort((a,b)=>weightCmp(a,b,role,dayUsed,batch,history,last,date,db,s));
   const chosen=candidates[0];if(!chosen)continue;
   row.roles[role]=chosen.id;row.items.push(chosen.id);for(const a of atoms(chosen,db.foods))used.add(a.id);useRole(role,chosen.id)
  }
  row.issues=rowIssues(row);if(row.issues.length){row.status='incomplete';if(requirements[meal].includes('protein')&&!row.roles.protein&&eligible.protein.some(f=>hasFish([f.id],db))&&(weekly.get(monday(date))||0)>=1)row.issues.push('Лимит рыбы на эту календарную неделю уже использован.')}
  if(hasFish(row.items,db))increment(weekly,monday(date));
  rows.push(row)
 }
 return {startDate,days,rows,issues,weeklyFish:Object.fromEntries(weekly)};
}
function rowGarnishes(row,db,s){const ids=new Set();if(row.roles?.garnish)ids.add(row.roles.garnish);if(row.coverage?.garnish)ids.add(row.coverage.garnish);const candidates=new Set(allowedPoolIds(db,s,'garnish'));if(row.roles?.dish||row.status==='existing')for(const a of itemAtoms(row.items||[],db))if(candidates.has(a.id))ids.add(a.id);return ids}
function buildReplacement(r,role,id,db,s){const row=structuredClone(r);if(role==='dish'){
  const additions=row.roles?.additions;
  row.roles={};delete row.coverage;
  if(id!==null){row.roles.dish=id;row.coverage=dishCoverage(db,s,id,row.meal)}
  if(additions)row.roles.additions=additions;
 }else{row.roles={...row.roles,[role]:id};if(id===null)delete row.roles[role]}
 row.items=[...new Set(Object.values(row.roles).filter(Boolean))];row.issues=rowIssues(row);row.status=row.issues.length?'incomplete':'suggested';return row}
export function validateReplacement({db,settings,preview,date,meal,role,id,rowIndex}){
 const s=validateRotation(settings),rows=preview?.rows;if(!Array.isArray(rows))return {ok:false,reason:'Нет предпросмотра меню.'};
 const index=Number.isInteger(rowIndex)?rowIndex:rows.findIndex(x=>x.date===date&&x.meal===meal),r=rows[index];
 const dishRole=role==='dish'&&['lunch','dinner'].includes(r?.meal);
 if(!r||r.status==='existing'||!requirements[r.meal]||(!requirements[r.meal].includes(role)&&role!=='additions'&&!dishRole))return {ok:false,reason:'Существующую запись нельзя менять в предпросмотре.'};
 if(effectiveEntries(db.entries).some(e=>e.date===r.date&&e.meal===r.meal))return {ok:false,reason:'Приём пищи уже записан. Обновите предпросмотр.'};
 if(r.roles?.dish&&role!=='dish'&&role!=='additions')return {ok:false,reason:'Готовое блюдо уже включает гарнир, белок и овощи. Сначала уберите блюдо.'};
 if(!(id===null&&(role==='additions'||dishRole))&&!allowedPoolIds(db,s,role,r.meal).includes(id))return {ok:false,reason:'Продукт не введён, исключён, запрещён для этого приёма пищи или не выбран для этой роли.'};
 const next=buildReplacement(r,role,id,db,s);const roleIds=Object.values(next.roles).filter(Boolean);if(new Set(roleIds).size!==roleIds.length)return {ok:false,reason:'Этот продукт уже есть в этом приёме пищи.'};
 if(id!==null&&dishRole&&!next.coverage)return {ok:false,reason:'Готовое блюдо должно включать три разных знакомых ингредиента: гарнир, мясо или рыбу, овощи.'};
 const checked=validateMealItems({db,settings:s,meal:r.meal,items:next.items});if(!checked.ok)return checked;
 const seen=new Set(),by=mapFoods(db);for(const item of next.items){const own=new Set(atoms(by.get(item),db.foods).map(a=>a.id));for(const a of own){if(seen.has(a))return {ok:false,reason:'Этот продукт или его ингредиент уже есть в этом приёме пищи.'};seen.add(a)}}
 if(role==='garnish'||dishRole){const garnish=rowGarnishes(next,db,s);
  const clashes=rows.some((x,i)=>i!==index&&x.date===r.date&&['lunch','dinner'].includes(x.meal)&&[...rowGarnishes(x,db,s)].some(id=>garnish.has(id)))||effectiveEntries(db.entries).some(e=>e.date===r.date&&e.meal!==r.meal&&['lunch','dinner'].includes(e.meal)&&entryRoleUse(e,eligiblePool(db,s,'garnish'),db,'garnish',s).some(id=>garnish.has(id)));
  if(clashes)return {ok:false,reason:'Обед и ужин должны иметь разные гарниры.'}
 }
 const w=monday(r.date),counts=fishCounts(effectiveEntries(db.entries),db);
 for(const [i,x] of rows.entries())if(i!==index&&x.status!=='existing'&&monday(x.date)===w&&hasFish(x.items,db))increment(counts,w);
 if(hasFish(next.items,db)&&(counts.get(w)||0)>=1)return {ok:false,reason:'Лимит рыбы на эту календарную неделю уже использован.'};
 return {ok:true,reason:''}
}
export function replaceRole(args){const result=validateReplacement(args);if(!result.ok)return result;const fresh=structuredClone(args.preview),index=Number.isInteger(args.rowIndex)?args.rowIndex:fresh.rows.findIndex(x=>x.date===args.date&&x.meal===args.meal);
 fresh.rows[index]=buildReplacement(fresh.rows[index],args.role,args.id,args.db,validateRotation(args.settings));
 const counts=fishCounts(effectiveEntries(args.db.entries),args.db);for(const x of fresh.rows)if(x.status!=='existing'&&hasFish(x.items,args.db))increment(counts,monday(x.date));fresh.weeklyFish=Object.fromEntries(counts);
 return {...result,preview:fresh}
}
