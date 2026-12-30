import {groups,meals,uid,known,foodGroups,atoms,validate as validateMealData} from './model.mjs';
import {validateRotation} from './rotation.mjs';
const roleNames=['porridge','garnish','meat','fish','vegetable','fruit','dairy','additions'];
const mealNames=Object.keys(meals);
const norm=s=>s.trim().replace(/\s+/g,' ').toLocaleLowerCase('ru').replace(/ё/g,'е');
const cleanName=s=>typeof s==='string'&&s.trim()&&s.length<=100?s.trim().replace(/\s+/g,' '):null;
const roleGroups={porridge:['grain'],garnish:['grain','vegetable','legume'],meat:['meat'],fish:['fish'],vegetable:['vegetable'],fruit:['fruit'],dairy:['dairy'],additions:Object.keys(groups)};
function mealsList(a){if(!Array.isArray(a)||!a.length||a.length>mealNames.length||new Set(a).size!==a.length||a.some(m=>!mealNames.includes(m)))throw Error('Некорректное ограничение по приёмам пищи.');return mealNames.filter(m=>a.includes(m))}
export function validateProductList(input){
 if(!input||input.format!=='rasporyadok-product-list'||input.version!==1||!Array.isArray(input.items)||!input.items.length||input.items.length>700)throw Error('Неверный формат списка продуктов.');
 const seen=new Set(),items=input.items.map(x=>{
  if(!x||!cleanName(x.name)||!Object.hasOwn(groups,x.group)||x.status!=='introduced'||(x.seasonExcluded!==undefined&&typeof x.seasonExcluded!=='boolean')||(x.pools!==undefined&&(!Array.isArray(x.pools)||x.pools.some(p=>!roleNames.includes(p)||!roleGroups[p].includes(x.group))||new Set(x.pools).size!==x.pools.length)))throw Error('Некорректная запись продукта или группа.');
  const name=cleanName(x.name),key=norm(name);if(seen.has(key))throw Error('Повторяющееся имя: '+name);seen.add(key);return {name,group:x.group,status:'introduced',...(x.seasonExcluded===true?{seasonExcluded:true}:{}),pools:x.pools||[],...(x.allowedMeals!==undefined?{allowedMeals:mealsList(x.allowedMeals)}:{})};
 });
 const recipes=input.recipeTemplates;if(recipes!==undefined&&(!Array.isArray(recipes)||recipes.length>100))throw Error('Некорректный список шаблонов блюд.');
 const titles=new Set(),recipeTemplates=(recipes||[]).map(r=>{
  const title=cleanName(r?.title),variantIngredient=r?.variantIngredient===undefined?undefined:cleanName(r.variantIngredient);
  if(!title||titles.has(norm(title))||seen.has(norm(title))||!Array.isArray(r.baseIngredients)||!r.baseIngredients.length||r.baseIngredients.length>20||r.baseIngredients.some(x=>!cleanName(x))||variantIngredient===null)throw Error('Некорректный шаблон блюда.');
  const baseIngredients=r.baseIngredients.map(cleanName),names=[...baseIngredients,...(variantIngredient?[variantIngredient]:[])];if(new Set(names.map(norm)).size!==names.length)throw Error('Повторяющийся ингредиент шаблона.');
  titles.add(norm(title));return {title,baseIngredients,...(variantIngredient?{variantIngredient}:{}),allowedMeals:r.allowedMeals===undefined?['lunch','dinner']:mealsList(r.allowedMeals)};
 });
 return {format:'rasporyadok-product-list',version:1,items,...(recipes!==undefined?{recipeTemplates}:{})};
}
const intersect=(a,b)=>a.filter(m=>b.includes(m));
function findOne(data,name){const matches=data.foods.filter(f=>norm(f.name)===norm(name));return matches.length===1?matches[0]:null}
const limits=(config,id)=>Object.hasOwn(config.allowedMealsByProduct||{},id)?config.allowedMealsByProduct[id]:undefined;
function putLimit(config,id,value){Object.defineProperty(config.allowedMealsByProduct,id,{value:[...value],enumerable:true,configurable:true,writable:true})}
function intersectsExisting(config,id,incoming){const prior=limits(config,id);return incoming===undefined?prior:prior===undefined?incoming:intersect(prior,incoming)}
function freshId(data,makeId){for(let i=0;i<1000;i++){const id=makeId();if(typeof id==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(id)&&!data.foods.some(x=>x.id===id))return id}throw Error('Не удалось создать идентификатор продукта.')}
function isExcluded(food,by,config,seen=new Set()){if(!food||seen.has(food.id))return true;if(config.excluded.includes(food.id))return true;const next=new Set([...seen,food.id]);return food.ingredients.some(id=>isExcluded(by.get(id),by,config,next))}
function inheritedMeals(food,by,config,seen=new Set()){if(!food||seen.has(food.id))return [];const next=new Set([...seen,food.id]);return food.ingredients.reduce((acc,id)=>intersect(acc,inheritedMeals(by.get(id),by,config,next)),limits(config,food.id)||mealNames)}
function equalIngredients(a,b){return a.length===b.length&&a.every(id=>b.includes(id))}
export function previewProductMerge(input,db,rotation,makeId=uid,recipeSelections={}){
 const list=validateProductList(input),data=validateMealData(db),config=validateRotation(rotation),rows=[],conflicts=new Set();
 config.allowedMealsByProduct??={};
 function conflict(name,reason){rows.push({name,status:'conflict',reason});conflicts.add(norm(name))}
 for(const item of list.items){const matches=data.foods.filter(f=>norm(f.name)===norm(item.name));
  if(matches.length>1){conflict(item.name,'Несколько совпадений; проверьте каталог вручную.');continue}
  let f=matches[0],status,allowed;
  if(f){
   if(f.ingredients.length||f.groups.length!==1||f.groups[0]!==item.group){conflict(item.name,'Группа или состав существующего продукта отличается.');continue}
   if(['paused','restricted'].includes(f.status)){conflict(item.name,'Существующая пауза или ограничение сохранены.');continue}
   allowed=intersectsExisting(config,f.id,item.allowedMeals);if(allowed&&allowed.length===0){conflict(item.name,'Ограничения по приёмам пищи несовместимы; прежние настройки сохранены.');continue}
   status=f.status==='introduced'?'existing':'introduced';if(status==='introduced')f.status='introduced';
  } else {const id=freshId(data,makeId);f={id,name:item.name,groups:[item.group],ingredients:[],status:'introduced',date:'',note:''};data.foods.push(f);status='new';allowed=item.allowedMeals}
  if(allowed!==undefined)putLimit(config,f.id,allowed);
  for(const p of item.pools)if(!config.pools[p].includes(f.id))config.pools[p].push(f.id);
  if(item.seasonExcluded&&!config.excluded.includes(f.id))config.excluded.push(f.id);
  rows.push({name:item.name,status,group:item.group,pools:item.pools,excluded:config.excluded.includes(f.id),...(allowed!==undefined?{allowedMeals:[...allowed]}:{})});
 }
 const recipeOptions=[];
 for(const recipe of list.recipeTemplates||[]){
  const by=new Map(data.foods.map(f=>[f.id,f]));
  const candidateFoods=data.foods.filter(f=>f.groups.length===1&&f.groups[0]==='meat'&&!f.ingredients.length&&known(f,data.foods)&&!conflicts.has(norm(f.name))&&!isExcluded(f,by,config)&&data.foods.filter(x=>norm(x.name)===norm(f.name)).length===1);
  const option={...recipe,meatCandidates:candidateFoods.map(f=>({id:f.id,name:f.name})),status:'pending'};recipeOptions.push(option);
  const choice=recipeSelections&&Object.hasOwn(recipeSelections,recipe.title)?recipeSelections[recipe.title]:null;
  if(!choice||choice.confirmed!==true)continue;
  const selected=typeof choice.meatName==='string'?candidateFoods.find(f=>f.name===choice.meatName):candidateFoods.find(f=>f.id===choice.meatId);
  const bad=reason=>{option.status='conflict';option.reason=reason;conflict(recipe.title,reason)};
  if(!selected){bad('Выбранное мясо не найдено среди однозначно введённых продуктов.');continue}
  const names=[...recipe.baseIngredients,...(recipe.variantIngredient?[recipe.variantIngredient]:[])],base=names.map(name=>findOne(data,name));
  if(base.some((f,i)=>!f||conflicts.has(norm(names[i]))||!known(f,data.foods)||isExcluded(f,by,config))){bad('Не все ингредиенты однозначно введены или доступны.');continue}
  const ingredients=[...base.map(f=>f.id),selected.id];if(new Set(ingredients).size!==ingredients.length){bad('Выбранное мясо повторяется среди ингредиентов.');continue}
  if(base.some(f=>foodGroups(f,data.foods).some(g=>['meat','fish'].includes(g)))){bad('В базовом составе уже есть мясо или рыба; проверьте точную рецептуру.');continue}
  const flatAtoms=[...base,selected].flatMap(f=>atoms(f,data.foods).map(a=>a.id));if(new Set(flatAtoms).size!==flatAtoms.length){bad('Ингредиенты блюда пересекаются; уточните состав.');continue}
  const common=[...base,selected].reduce((acc,f)=>intersect(acc,inheritedMeals(f,by,config)),recipe.allowedMeals);
  if(!common.length){bad('У ингредиентов нет общего разрешённого приёма пищи.');continue}
  const matches=data.foods.filter(f=>norm(f.name)===norm(recipe.title));let f=matches[0],status;
  if(matches.length>1||f&&(!equalIngredients(f.ingredients,ingredients)||['paused','restricted'].includes(f.status))){bad('Существующее блюдо имеет другой состав или ограничение; оно сохранено.');continue}
  const effective=intersect(common,(f&&limits(config,f.id))||mealNames);if(!effective.length||f&&config.excluded.includes(f.id)){bad('Прежние ограничения блюда не допускают его в новый план.');continue}
  if(f){status=f.status==='introduced'?'existing':'introduced';if(status==='introduced')f.status='introduced'}
  else{f={id:freshId(data,makeId),name:recipe.title,groups:[],ingredients,status:'introduced',date:'',note:''};data.foods.push(f);status='new'}
  // Recipe inherits restrictions dynamically; snapshot of limits also cannot widen existing restrictions.
  if(effective.length<mealNames.length)putLimit(config,f.id,effective);
  config.pools.dishes??=[];if(!config.pools.dishes.includes(f.id))config.pools.dishes.push(f.id);
  option.status=status;option.selectedMeat=selected.name;option.ingredientNames=[...base.map(x=>x.name),selected.name];option.allowedMeals=effective;
  rows.push({name:recipe.title,status,recipe:true,ingredients:option.ingredientNames,allowedMeals:effective,pools:['dishes'],excluded:false});
 }
 return {rows,recipeOptions,data:validateMealData(data),rotation:validateRotation(config),source:list}
}
