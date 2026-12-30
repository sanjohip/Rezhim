import {INTRO_KEYS,validateIntroductions,confirmIntroductionFinal,emptyIntroductions} from './introduction.mjs';
import {validate as validateCatalog} from './model.mjs';
const catalogKey=mode=>mode==='demo'?'rezhim-meals-demo-v1':'rezhim-meals-v1';
export function commitIntroductionFinal(storage,mode,current,foodData,id){
 if(!Object.hasOwn(INTRO_KEYS,mode))throw Error('Неизвестный режим дневника.');
 const next=confirmIntroductionFinal(validateIntroductions(current),id),r=next.records.find(r=>r.id===id);
 const catalog=validateCatalog(foodData),f=catalog.foods.find(f=>f.id===r.foodId);
 if(!f||f.name!==r.foodName||f.status!=='new'||f.ingredients.length)throw Error('Продукт изменился, удалён, ограничен или уже отмечен. Статус не изменён.');
 const key=catalogKey(mode),ik=INTRO_KEYS[mode],oldFood=storage.getItem(key),oldIntro=storage.getItem(ik);
 const storedIntro=oldIntro===null?emptyIntroductions():validateIntroductions(JSON.parse(oldIntro));if(JSON.stringify(storedIntro)!==JSON.stringify(validateIntroductions(current)))throw Error('Записи ввода изменились в другом окне. Обновите страницу.');
 // Final writes are whole-document writes. Require a matching persisted catalog,
 // including unrelated meals/products, so a newer browser window is never overwritten.
 if(oldFood===null)throw Error('Каталог отсутствует или удалён в другом окне. Обновите дневник.');
 const stored=validateCatalog(JSON.parse(oldFood)),other=stored.foods.find(x=>x.id===f.id);
 if(!other||other.status!=='new'||other.name!==f.name||other.ingredients.length)throw Error('Статус продукта изменился или продукт удалён в другом окне. Обновите дневник.');
 if(JSON.stringify(stored)!==JSON.stringify(catalog))throw Error('Каталог или приёмы пищи изменились в другом окне. Обновите дневник перед подтверждением.');
 f.status='introduced';if(!f.date)f.date=r.entries.at(-1)?.date||'';
 let foodWritten=false,introWritten=false;
 try{storage.setItem(key,JSON.stringify(catalog));foodWritten=true;storage.setItem(ik,JSON.stringify(next));introWritten=true}
 catch(err){let incomplete=false;for(const [k,value,written] of [[ik,oldIntro,introWritten],[key,oldFood,foodWritten]]){if(!written)continue;try{if(value===null)storage.removeItem(k);else storage.setItem(k,value)}catch{incomplete=true}}
  throw Error(incomplete?'Не удалось полностью отменить сохранение. Не закрывайте страницу, сохраните копию.':'Не удалось сохранить оба раздела. Предыдущие записи сохранены; продукт не отмечен введённым.')
 }
 return {catalog,introductions:next};
}
