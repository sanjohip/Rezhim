export const groups={grain:'Крупы и каши',fruit:'Фрукты',dairy:'Кисломолочные',protein:'Белковые продукты',meat:'Мясо и птица',fish:'Рыба',egg:'Яйца',legume:'Бобовые',vegetable:'Овощи',other:'Другое'};
export const meals={breakfast:'Завтрак',lunch:'Обед',snack:'Перекус',dinner:'Ужин'};
export const defaultTemplates={breakfast:['grain','fruit'],lunch:['protein','vegetable','grain'],snack:['dairy','fruit'],dinner:[]};
export const defaultTimes={breakfast:'08:30',lunch:'12:30',snack:'16:00',dinner:'19:00'};
const initial={
grain:['Рисовая каша','Гречневая каша','Овсяная каша','Пшённая каша','Кукурузная каша','Рис','Гречка','Макароны'],
fruit:['Яблоко','Груша','Банан','Персик','Слива','Черника','Абрикос','Авокадо'],
dairy:['Натуральный йогурт','Кефир','Творог','Ряженка'],
meat:['Курица','Индейка','Говядина'],fish:['Рыба'],egg:['Яйцо','Яичный желток','Яичный белок'],legume:['Чечевица','Фасоль'],
vegetable:['Кабачок','Брокколи','Морковь','Тыква','Цветная капуста','Картофель','Огурец','Свёкла'],
other:['Оливковое масло','Сливочное масло','Вода']};
export const uid=()=>globalThis.crypto?.randomUUID?.()??Date.now().toString(36)+Math.random().toString(36).slice(2);
export const localDate=d=>{const x=d?new Date(d):new Date();return [x.getFullYear(),String(x.getMonth()+1).padStart(2,'0'),String(x.getDate()).padStart(2,'0')].join('-')};
export const shiftDate=(d,n)=>{let x=new Date(d+'T12:00:00');x.setDate(x.getDate()+n);return localDate(x)};
export const isDate=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&!isNaN(Date.parse(x+'T00:00:00'))&&localDate(x+'T12:00:00')===x;
export const statuses={new:'Не пробовали',introduced:'Введён',paused:'Пауза',restricted:'Ограничение'};
export function blank(){return {version:1,foods:Object.entries(initial).flatMap(([g,arr])=>arr.map((name,i)=>({id:g+'-'+i,name,groups:[g],ingredients:[],status:'new',date:'',note:''}))),entries:[],templates:structuredClone(defaultTemplates)}}
export function demo(){const d=blank(),today=localDate();let names=['Рисовая каша','Гречневая каша','Овсяная каша','Яблоко','Груша','Банан','Натуральный йогурт','Кефир','Творог','Курица','Индейка','Кабачок','Морковь','Брокколи','Сливочное масло'];for(const f of d.foods){if(names.includes(f.name)){f.status='introduced';f.date=shiftDate(today,-8)}if(f.name==='Черника'){f.status='paused';f.note='Демонстрационная заметка';f.date=shiftDate(today,-5)}} const ids=(names)=>names.map(n=>d.foods.find(f=>f.name===n).id); const add=(date,meal,kind,names,note='',intake='')=>d.entries.push({id:uid(),date,meal,kind,time:defaultTimes[meal],items:ids(names),note,intake});add(today,'breakfast','actual',['Рисовая каша','Груша'],'С удовольствием','all');add(today,'lunch','plan',['Курица','Кабачок','Гречневая каша']);add(today,'snack','plan',['Натуральный йогурт','Яблоко']);add(shiftDate(today,-1),'breakfast','actual',['Овсяная каша','Банан'],'','some');add(shiftDate(today,-1),'lunch','actual',['Индейка','Брокколи','Гречневая каша']);d.entries.forEach(e=>e.snapshot=snapshot(e.items,d.foods));return d}
export function foodGroups(food,foods,seen=new Set()){if(!food||seen.has(food.id))return [];let next=new Set([...seen,food.id]);const result=[...new Set([...(food.groups||[]),...(food.ingredients||[]).flatMap(id=>foodGroups(foods.find(f=>f.id===id),foods,next))])];if(result.some(g=>['meat','fish','egg','legume'].includes(g)))result.push('protein');return [...new Set(result)]}
export function blocked(food,foods,seen=new Set()){if(!food||seen.has(food.id)||['paused','restricted'].includes(food.status))return true;let next=new Set([...seen,food.id]);return (food.ingredients||[]).some(id=>blocked(foods.find(f=>f.id===id),foods,next))}
export function known(food,foods,seen=new Set()){if(!food||seen.has(food.id)||food.status!=='introduced'||blocked(food,foods))return false;let next=new Set([...seen,food.id]);return (food.ingredients||[]).every(id=>known(foods.find(f=>f.id===id),foods,next))}
export function atoms(food,foods,seen=new Set()){
 if(!food||seen.has(food.id))return [];
 if(!food.ingredients.length)return [{id:food.id,name:food.name,groups:foodGroups(food,foods)}];
 const next=new Set([...seen,food.id]);return food.ingredients.flatMap(id=>atoms(foods.find(f=>f.id===id),foods,next))
}
function selectedAtoms(ids,foods){return [...new Map(ids.flatMap(id=>atoms(foods.find(f=>f.id===id),foods)).map(a=>[a.id,a])).values()]}
export function snapshot(ids,foods){return ids.map(id=>{const f=foods.find(x=>x.id===id);if(!f)return null;const arr=atoms(f,foods);return {id:f.id,name:f.name,groups:foodGroups(f,foods),ingredients:f.ingredients.length?arr.map(a=>a.name):[],atoms:arr}}).filter(Boolean)}
export function covered(ids,foods){return new Set(ids.flatMap(id=>foodGroups(foods.find(f=>f.id===id),foods)))}
export function matchSlots(ids,target,foods){
 const items=selectedAtoms(ids,foods),owners=new Map();
 function assign(i,seen){
  for(const a of items){if(!a.groups.includes(target[i])||seen.has(a.id))continue;seen.add(a.id);const other=owners.get(a.id);if(other===undefined||assign(other,seen)){owners.set(a.id,i);return true}}
  return false
 }
 target.forEach((g,i)=>assign(i,new Set()));return new Set(owners.values())
}
export function suggestions(ids,meal,foods,templates){
 const target=templates[meal]||[],matched=matchSlots(ids,target,foods),indices=target.map((g,i)=>i).filter(i=>!matched.has(i)),missing=indices.map(i=>target[i]);
 const candidates=foods.filter(f=>!ids.includes(f.id)&&known(f,foods));
 const byIndex=Object.fromEntries(indices.map(i=>[i,candidates.filter(f=>{const n=matchSlots([...ids,f.id],target,foods);return n.size>matched.size&&n.has(i)})]));
 return {matched,indices,missing,byIndex,byGroup:Object.fromEntries(indices.map(i=>[target[i],byIndex[i]]))}
}
export function entryAtoms(e,foods){return (e.snapshot||snapshot(e.items,foods)).flatMap(s=>s.atoms||atoms(foods.find(f=>f.id===s.id),foods))}
export function diversity(entries,foods){return new Set(entries.filter(e=>e.kind==='actual'&&e.intake!=='none').flatMap(e=>entryAtoms(e,foods)).map(a=>a.id)).size}
const isStr=(v,n=1000)=>typeof v==='string'&&v.length<=n;const safeId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);const unique=a=>new Set(a).size===a.length;
export function validate(data){if(!data||typeof data!=='object'||data.version!==1||!Array.isArray(data.foods)||!Array.isArray(data.entries)||!data.templates||data.foods.length>2000||data.entries.length>20000)throw Error('Неверный формат резервной копии.');const ids=new Set(),eids=new Set();for(const f of data.foods){if(!f||!safeId(f.id)||ids.has(f.id)||!isStr(f.name,100)||!f.name.trim()||!Array.isArray(f.groups)||f.groups.some(g=>!Object.hasOwn(groups,g))||(!f.ingredients?.length&&f.groups.length!==1)||!Array.isArray(f.ingredients)||!unique(f.ingredients)||f.ingredients.some(x=>!safeId(x))||!Object.hasOwn(statuses,f.status)||!(f.date===''||isDate(f.date))||!isStr(f.note))throw Error('Некорректная запись продукта.');ids.add(f.id)}for(const f of data.foods){if(f.ingredients.some(id=>!ids.has(id)))throw Error('Не найдены ингредиенты.');const walk=(id,path)=>{if(path.has(id))throw Error('Обнаружен цикл ингредиентов.');const v=data.foods.find(x=>x.id===id);v.ingredients.forEach(i=>walk(i,new Set([...path,id])))};walk(f.id,new Set())}for(const e of data.entries){if(!e||!safeId(e.id)||eids.has(e.id)||!isDate(e.date)||!Object.hasOwn(meals,e.meal)||!['actual','plan'].includes(e.kind)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(e.time)||!Array.isArray(e.items)||e.items.length===0||!unique(e.items)||e.items.some(id=>!safeId(id)||!ids.has(id))||(e.planId!=null&&!safeId(e.planId))||!isStr(e.note)||!['','all','some','taste','none'].includes(e.intake))throw Error('Некорректная запись приёма пищи.');if(e.snapshot!==undefined&&(!Array.isArray(e.snapshot)||e.snapshot.length!==e.items.length||e.snapshot.some((s,i)=>!s||s.id!==e.items[i]||!isStr(s.name,100)||!Array.isArray(s.groups)||s.groups.some(g=>!Object.hasOwn(groups,g))||!Array.isArray(s.ingredients)||s.ingredients.some(x=>!isStr(x,100))||(s.atoms!==undefined&&(!Array.isArray(s.atoms)||!s.atoms.length||s.atoms.some(a=>!a||!safeId(a.id)||!isStr(a.name,100)||!Array.isArray(a.groups)||!a.groups.length||a.groups.some(g=>!Object.hasOwn(groups,g))))))))throw Error('Некорректный снимок состава блюда.');eids.add(e.id)}for(const m of Object.keys(meals)){if(!Array.isArray(data.templates[m])||data.templates[m].length>12||data.templates[m].some(g=>!Object.hasOwn(groups,g)))throw Error('Некорректные шаблоны.')}const copy=structuredClone(data);for(const e of copy.entries){if(!e.snapshot)e.snapshot=snapshot(e.items,copy.foods);else e.snapshot=e.snapshot.map(s=>({...s,atoms:s.atoms||atoms(copy.foods.find(f=>f.id===s.id),copy.foods)}))}return copy}
