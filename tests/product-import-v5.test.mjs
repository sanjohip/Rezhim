import test from 'node:test';
import assert from 'node:assert/strict';
import {blank} from '../meals/model.mjs';
import {emptyRotation} from '../meals/rotation.mjs';
import {validateProductList,previewProductMerge} from '../meals/product-import.mjs';
const food=(id,name,group,status='introduced',extra={})=>({id,name,groups:[group],status,ingredients:[],date:'2026-01-01',note:'keep',...extra});
const item=(name,group,extra={})=>({name,group,status:'introduced',...extra});
const file=(items,recipeTemplates)=>({format:'rasporyadok-product-list',version:1,items,...(recipeTemplates?{recipeTemplates}:{})});
const recipe=(title,baseIngredients,variantIngredient)=>({title,baseIngredients,...(variantIngredient?{variantIngredient}:{})});
const fixture=()=>{const db=blank();db.foods=[food('v','Овощ А','vegetable'),food('q','Овощ Б','vegetable'),food('m','Мясо А','meat'),food('old','Продукт А','grain','introduced'),food('paused','Мясо Б','meat','paused')];const r=emptyRotation();r.allowedMealsByProduct={old:['lunch','dinner'],v:['lunch']};return {db,r}};
const gen=()=>{let n=0;return ()=>`generated-${++n}`};
test('v1 old import accepts items only; restrictions intersection, notes dates and IDs preserved, no mutation',()=>{
 const {db,r}=fixture(),before=JSON.stringify({db,r});const legacy=file([item('Продукт А','grain',{pools:['garnish']})]);assert.equal(validateProductList(legacy).items.length,1);
 const x=previewProductMerge(file([item('Продукт А','grain',{allowedMeals:['breakfast','lunch']}),item('Овощ А','vegetable',{allowedMeals:['dinner']}),item('Продукт Б','fruit',{allowedMeals:['lunch']})]),db,r,gen());
 assert.equal(JSON.stringify({db,r}),before);assert.deepEqual(x.rotation.allowedMealsByProduct.old,['lunch']);assert.deepEqual(x.rotation.allowedMealsByProduct.v,['lunch']);assert.equal(x.rows[1].status,'conflict');assert.equal(x.data.foods.find(f=>f.id==='old').note,'keep');assert.equal(x.data.foods.find(f=>f.id==='old').date,'2026-01-01');assert.deepEqual(x.rotation.allowedMealsByProduct['generated-1'],['lunch']);
});
test('unconfirmed recipes do not exist; selected named meat and confirmed exact composition create generic base and variant',()=>{
 const {db,r}=fixture(),before=JSON.stringify({db,r});const f=file([item('Мясо В','meat'),item('Овощ А','vegetable')],[recipe('Блюдо А',['Овощ А']),recipe('Блюдо Б',['Овощ А'],'Овощ Б')]);const preview=previewProductMerge(f,db,r,gen());assert.equal(preview.recipeOptions.length,2);assert.equal(preview.recipeOptions[0].status,'pending');assert.equal(preview.data.foods.some(x=>x.name==='Блюдо А'),false);assert.deepEqual(preview.recipeOptions[0].meatCandidates.map(x=>x.name),['Мясо А','Мясо В']);
 const choices={'Блюдо А':{meatName:'Мясо В',confirmed:true},'Блюдо Б':{meatName:'Мясо А',confirmed:true}};const merged=previewProductMerge(f,db,r,gen(),choices);assert.equal(JSON.stringify({db,r}),before);for(const n of ['Блюдо А','Блюдо Б']){const d=merged.data.foods.find(x=>x.name===n);assert.equal(d.status,'introduced');assert.ok(merged.rotation.pools.dishes.includes(d.id));assert.deepEqual(merged.rotation.allowedMealsByProduct[d.id],['lunch']);assert.equal(d.note,'');assert.equal(d.date,'')};assert.deepEqual(merged.recipeOptions[1].ingredientNames,['Овощ А','Овощ Б','Мясо А']);
});
test('missing or conflicting ingredient and paused meat skip recipe; old recipe status not altered by conflict',()=>{
 const {db,r}=fixture();db.foods.push(food('old-recipe','Блюдо А','vegetable','new',{groups:[],ingredients:['v','m']}));r.allowedMealsByProduct['old-recipe']=['dinner'];const f=file([item('Овощ А','vegetable')],[recipe('Блюдо А',['Овощ А']),recipe('Блюдо Б',['Неизвестный']),recipe('Блюдо В',['Овощ А'])]);const sel={'Блюдо А':{meatName:'Мясо А',confirmed:true},'Блюдо Б':{meatName:'Мясо А',confirmed:true},'Блюдо В':{meatName:'Мясо Б',confirmed:true}};const x=previewProductMerge(f,db,r,gen(),sel);assert.equal(x.recipeOptions.every(x=>x.status==='conflict'),true);assert.equal(x.data.foods.find(x=>x.id==='old-recipe').status,'new');assert.equal(x.data.foods.some(x=>x.name==='Блюдо Б'),false);
});
test('invalid malformed allowedMeals and templates fail before merge, private extra fields omitted',()=>{
 for(const a of [[],['lunch','lunch'],['wrong'],null])assert.throws(()=>validateProductList(file([item('Продукт','grain',{allowedMeals:a})])));
 assert.throws(()=>validateProductList(file([item('Продукт','grain')],[recipe('Блюдо',['Овощ А',' овощ а '])])));assert.throws(()=>validateProductList(file([item('Продукт','grain')],[recipe('Блюдо',['Овощ А'],'овощ а')])));const x=validateProductList({...file([item('Продукт','grain',{personalField:'MARKER'})],[{...recipe('Блюдо',['Овощ А']),confirmed:true,token:'MARKER'}]),token:'MARKER'});assert.equal(JSON.stringify(x).includes('MARKER'),false);assert.equal(x.recipeTemplates[0].confirmed,undefined);
});

test('meat recipe defaults to lunch/dinner; explicit template restriction intersects ingredients and prior settings',()=>{
 const {db,r}=fixture();const f=file([item('Овощ Б','vegetable')],[recipe('Блюдо А',['Овощ Б']),{...recipe('Блюдо Б',['Овощ Б']),allowedMeals:['lunch']},{...recipe('Блюдо В',['Овощ А']),allowedMeals:['dinner']}]);const sel=Object.fromEntries(f.recipeTemplates.map(t=>[t.title,{meatName:'Мясо А',confirmed:true}]));
 const x=previewProductMerge(f,db,r,gen(),sel);assert.deepEqual(x.recipeOptions[0].allowedMeals,['lunch','dinner']);assert.deepEqual(x.recipeOptions[1].allowedMeals,['lunch']);assert.equal(x.recipeOptions[2].status,'conflict');assert.equal(x.data.foods.some(x=>x.name==='Блюдо В'),false);const id=x.data.foods.find(f=>f.name==='Блюдо А').id;assert.deepEqual(x.rotation.allowedMealsByProduct[id],['lunch','dinner']);
 const prior={...x.rotation,allowedMealsByProduct:{...x.rotation.allowedMealsByProduct,[id]:['dinner']}};const reimport=previewProductMerge(f,x.data,prior,gen(),sel);assert.deepEqual(reimport.rotation.allowedMealsByProduct[id],['dinner']);assert.throws(()=>validateProductList(file([item('Овощ Б','vegetable')],[{...recipe('Блюдо А',['Овощ Б']),allowedMeals:[]}])));
});
