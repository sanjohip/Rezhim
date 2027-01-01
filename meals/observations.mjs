import {personalStorage,withEditorWriteLock} from '../js/personal-write-guard.mjs';
import {uid,localDate,isDate,shiftDate,meals as mealNames} from './model.mjs';
export const OBS_VERSION=1;
export const OBS_KEYS=Object.freeze({personal:'rezhim-observations-v1',demo:'rezhim-observations-demo-v1'});
export const APPETITE=Object.freeze({'':'Не указано',all:'Съел всё',some:'Съел часть',taste:'Попробовал',none:'Не ел'});
const modes=['personal','demo'];
const safeId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
const text=(x,n)=>typeof x==='string'&&x.length<=n;
const clock=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x);
export function emptyObservations(){return {version:OBS_VERSION,records:[]}}
function checkMode(mode){if(!modes.includes(mode))throw Error('Неизвестный режим дневника.');return mode}
function record(r){
 if(!r||!safeId(r.id)||!isDate(r.date)||!clock(r.time)||!Object.hasOwn(APPETITE,r.appetite)||!text(r.note,2000)||!text(r.reaction,2000)||!(r.mealId===null||safeId(r.mealId))||!text(r.mealLabel,300)||(!r.mealId&&r.mealLabel)||!(r.foodId==null||safeId(r.foodId))||!text(r.foodLabel??'',100)||(!r.foodId&&r.foodLabel)||(!r.note.trim()&&!r.reaction.trim()&&!r.appetite&&!r.mealId&&!r.foodId))throw Error('Некорректная запись наблюдения.');
 return {id:r.id,date:r.date,time:r.time,appetite:r.appetite,note:r.note,reaction:r.reaction,mealId:r.mealId,mealLabel:r.mealLabel,foodId:r.foodId??null,foodLabel:r.foodLabel??''}
}
export function validateObservations(data){
 if(!data||typeof data!=='object'||data.version!==OBS_VERSION||!Array.isArray(data.records)||data.records.length>10000)throw Error('Некорректный файл наблюдений.');
 const seen=new Set();const records=data.records.map(r=>{const out=record(r);if(seen.has(out.id))throw Error('Дублирующийся идентификатор.');seen.add(out.id);return out});
 return {version:OBS_VERSION,records}
}
export function backupObservations(data,mode){return {format:'rasporyadok-observations',mode:checkMode(mode),data:validateObservations(data)}}
export function importObservations(payload,mode){checkMode(mode);if(!payload||payload.format!=='rasporyadok-observations'||payload.mode!==mode)throw Error('Файл относится к другому режиму или формату.');return validateObservations(payload.data)}
export function filterObservations(data,{from='',to='',query='',appetite='',reactionOnly=false}={}){
 if((from&&!isDate(from))||(to&&!isDate(to))||(from&&to&&from>to))throw Error('Проверьте диапазон дат.');
 const s=String(query).trim().toLocaleLowerCase('ru');
 return validateObservations(data).records.filter(r=>(!from||r.date>=from)&&(!to||r.date<=to)&&(!appetite||r.appetite===appetite)&&(!reactionOnly||r.reaction.trim())&&(!s||[r.note,r.reaction,r.mealLabel,r.foodLabel,APPETITE[r.appetite]].some(v=>v.toLocaleLowerCase('ru').includes(s)))).sort((a,b)=>(b.date+'T'+b.time).localeCompare(a.date+'T'+a.time)||a.id.localeCompare(b.id))
}
export function observationReport(data,{from,to,includeObservations=true,includeAppetite=true,includeReaction=true,includeNotes=false,includeMeal=false,includeSleep=false,includeActualMeals=false,includeIngredients=false}={},sources={}){
 if(!from||!to)throw Error('Выберите начало и конец периода.');
 const rows=filterObservations(data,{from,to}),heading=['Наблюдения семьи','Период: '+from+' — '+to,'Это записи родителей, а не диагноз или заключение. Связь с приёмом пищи не означает причинность.'];
 const sections=[heading.join('\n')];
 const inRange=r=>isDate(r.date)&&r.date>=from&&r.date<=to;
 if(includeSleep){const raw=sources.sleepRows;const sleeps=Array.isArray(raw)?raw.filter(r=>r&&inRange(r)&&clock(r.time)&&clock(r.end)&&Number.isInteger(r.durationMinutes)&&r.durationMinutes>0&&r.durationMinutes<=1440&&['Дневной сон','Ночной сон'].includes(r.type)).sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time)):null;
 sections.push('Сон\n'+(sleeps===null?'Источник сна недоступен.':sleeps.length?sleeps.map(r=>`${r.date} · ${r.type} ${r.time}–${r.end}, ${r.durationMinutes} мин`).join('\n'):'Нет завершённых записей сна в выбранном периоде.'))}
 if(includeActualMeals||includeIngredients){const actual=(sources.meals||[]).filter(r=>r&&r.kind==='actual'&&inRange(r)&&clock(r.time)&&Object.hasOwn(mealNames,r.meal)).sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time));
 sections.push((includeActualMeals?'Фактические приёмы пищи':'Состав фактических приёмов пищи')+'\n'+(actual.length?actual.map(r=>[r.date+' · '+r.time+' · '+mealNames[r.meal],includeIngredients?'Состав: '+(r.snapshot||[]).map(x=>x.name+(x.ingredients?.length?' ('+x.ingredients.join(', ')+')':'')).join(', '):'',includeActualMeals&&includeAppetite&&r.intake&&Object.hasOwn(APPETITE,r.intake)?'Аппетит: '+APPETITE[r.intake]:'',includeActualMeals&&includeNotes&&r.note?'Заметка: '+r.note:''].filter(Boolean).join('\n')).join('\n\n'):'Нет фактических записей еды в выбранном периоде.'))}
 if(includeObservations){const selected=rows.slice().reverse().map(r=>[r.date+' · '+r.time,includeAppetite&&r.appetite?'Аппетит: '+APPETITE[r.appetite]:'',includeReaction&&r.reaction?'Наблюдаемая реакция: '+r.reaction:'',includeNotes&&r.note?'Заметка: '+r.note:'',includeMeal&&r.mealId?'Связанный приём: '+(r.mealLabel||'Запись питания'):'',includeMeal&&r.foodId?'Связанный продукт: '+(r.foodLabel||'Продукт'):''].filter(Boolean).join('\n'));
 sections.push('Наблюдения\n'+(selected.length?selected.join('\n\n'):'Нет наблюдений в выбранном периоде.'))}
 return sections.join('\n\n')
}
export function loadObservations(storage,mode){
 const key=OBS_KEYS[checkMode(mode)];try{const raw=storage.getItem(key);return {data:raw==null?emptyObservations():validateObservations(JSON.parse(raw)),error:''}}catch{return {data:emptyObservations(),error:'Не удалось прочитать наблюдения. Исходные данные не изменены.'}}
}
export function persistObservations(storage,mode,data){const valid=validateObservations(data);try{storage.setItem(OBS_KEYS[checkMode(mode)],JSON.stringify(valid));return {ok:true,data:valid}}catch{return {ok:false,data:valid,error:'Не удалось сохранить наблюдения. Изменения пока в памяти; скачайте резервную копию.'}}}
const memory=new Map();
const reportRefreshers=new WeakMap();
export function refreshObservationsReport(container){return reportRefreshers.get(container)?.()??false}
const el=(tag,attrs={},...children)=>{const node=document.createElement(tag);for(const [k,v] of Object.entries(attrs)){if(k==='class')node.className=v;else if(k==='text')node.textContent=v;else if(k==='on')node.addEventListener(v[0],v[1]);else if(k==='checked')node.checked=v;else if(k==='value')node.value=v;else if(k==='required')node.required=v;else node.setAttribute(k,v)}for(const c of children){if(c!==null&&c!==undefined)node.append(c)}return node};
const button=(label,fn,cls='obs-secondary')=>el('button',{type:'button',class:cls,on:['click',fn]},label);
const label=(name,input)=>el('label',{},el('span',{},name),input);
const dateInput=v=>el('input',{type:'date',value:v});
const mealTitle=m=>[m.date,m.time,mealNames[m.meal]||m.meal].filter(Boolean).join(' · ').slice(0,300);
function select(options,value){const s=el('select');for(const [v,t] of options)s.append(el('option',{value:v},t));s.value=value;return s}
function saveFile(filename,body,type){const url=URL.createObjectURL(new Blob([body],{type})),a=el('a',{href:url,download:filename});document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)}
export const observationsStorageFailed=mode=>!!memory.get(mode)?.error;
export function renderObservations(container,{mode='personal',meals=[],foods=[],getSleepRows=()=>null,preselectEntryId='',onBack=()=>{}}={}){
 checkMode(mode);let storage;try{storage=personalStorage()}catch{}const remembered=memory.get(mode),useMem=!!remembered?.error;let loaded=useMem?remembered:loadObservations(storage,mode),data=loaded.data,readProblem=!!loaded.error&&!useMem,notice=loaded.error,editing=null,filters={from:'',to:'',query:'',appetite:'',reactionOnly:false},range={from:shiftDate(localDate(),-6),to:localDate(),includeObservations:true,includeAppetite:true,includeReaction:true,includeNotes:false,includeMeal:false,includeSleep:false,includeActualMeals:false,includeIngredients:false},preview='';
 const root=el('section',{class:'obs-page','aria-label':'Наблюдения'});container.replaceChildren(root);
 const mealEntries=meals.filter(m=>m.kind==='actual'&&safeId(m.id));let preselection=mealEntries.find(m=>m.id===preselectEntryId);
 const status=el('div',{class:'obs-message',role:'status','aria-live':'polite'});
 function inform(message){status.textContent=message}
 function commit(next,{replace=false}={}){return withEditorWriteLock(()=>{
  if(readProblem&&!replace){inform('Исходное хранилище не прочитано. Восстановите резервную копию, прежде чем сохранять новые записи.');return false}
  const out=persistObservations(storage,mode,next);data=out.data;notice=out.error||'';memory.set(mode,{data,error:notice});if(out.ok)readProblem=false;render();inform(out.ok?'Сохранено.':notice);return out.ok
 }).catch(e=>{inform(e.message);return false})}
 function form(){
  const item=data.records.find(r=>r.id===editing);const now=new Date(),hm=String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0');
  const date=dateInput(item?.date||preselection?.date||localDate()),time=el('input',{type:'time',value:item?.time||preselection?.time||hm,required:true});date.required=true;
  const appetite=select(Object.entries(APPETITE),item?.appetite||'');
  const options=[['','Без привязки'],...mealEntries.slice().sort((a,b)=>(b.date+'T'+b.time).localeCompare(a.date+'T'+a.time)).map(m=>[m.id,mealTitle(m)])];
  if(item?.mealId&&!options.some(o=>o[0]===item.mealId))options.push([item.mealId,(item.mealLabel||'Удалённая запись')+' (нет в дневнике)']);
  const foodOptions=[['','Без привязки'],...foods.filter(f=>safeId(f.id)&&text(f.name,100)).map(f=>[f.id,f.name])];if(item?.foodId&&!foodOptions.some(o=>o[0]===item.foodId))foodOptions.push([item.foodId,(item.foodLabel||'Удалённый продукт')+' (нет в дневнике)']);const food=select(foodOptions,item?.foodId||'');const meal=select(options,item?.mealId||preselection?.id||''),reaction=el('textarea',{maxlength:2000,rows:3,placeholder:'Что именно заметили, без предположений о причине',value:item?.reaction||''}),note=el('textarea',{maxlength:2000,rows:4,placeholder:'Свободная заметка',value:item?.note||''});
  const f=el('form',{class:'obs-card'},el('h2',{},item?'Редактировать наблюдение':'Записать наблюдение'),el('div',{class:'obs-two'},label('Дата наблюдения',date),label('Время наблюдения',time)),label('Аппетит (необязательно)',appetite),label('Приём пищи (необязательно)',meal),label('Продукт (необязательно)',food),label('Замеченная реакция',reaction),label('Заметка',note),el('p',{class:'obs-muted'},'Записывайте только то, что заметили. Дневник не определяет причину реакции.'),el('div',{class:'obs-actions'},el('button',{type:'submit',class:'obs-primary'},'Сохранить'),item?button('Отмена',()=>{editing=null;render()}):null));
  if(item||preselection)f.dataset.syncEditor='active';
  // textarea.value assigned explicitly since element's value is a live property.
  f.addEventListener('submit',e=>{e.preventDefault();try{const match=mealEntries.find(m=>m.id===meal.value);const r=record({id:item?.id||uid(),date:date.value,time:time.value,appetite:appetite.value,note:note.value.trim(),reaction:reaction.value.trim(),mealId:meal.value||null,mealLabel:meal.value?(match?mealTitle(match):item?.mealLabel||''):'',foodId:food.value||null,foodLabel:food.value?(foods.find(f=>f.id===food.value)?.name||item?.foodLabel||''):''});const next={version:OBS_VERSION,records:[...data.records.filter(s=>s.id!==r.id),r]};if(!readProblem){editing=null;preselection=null}commit(next)}catch(e){inform(e.message)}});
  return f
 }
 function list(){
  const box=el('div',{class:'obs-card'},el('h2',{},'История наблюдений')),from=dateInput(filters.from),to=dateInput(filters.to),query=el('input',{type:'search',placeholder:'Поиск',value:filters.query}),app=select([['','Любой аппетит'],...Object.entries(APPETITE).filter(([k])=>k)],filters.appetite);
  const reaction=el('input',{type:'checkbox',checked:filters.reactionOnly});const results=el('div',{class:'obs-results','aria-live':'polite'});
  const draw=()=>{filters={from:from.value,to:to.value,query:query.value,appetite:app.value,reactionOnly:reaction.checked};results.replaceChildren();let filtered;try{filtered=filterObservations(data,filters)}catch(e){results.append(el('p',{},e.message));return}if(!filtered.length){results.append(el('p',{class:'obs-muted'},'Нет наблюдений в выбранном диапазоне.'));return}for(const r of filtered){results.append(el('article',{class:'obs-entry'},el('h3',{},r.date+' · '+r.time),r.appetite?el('p',{},'Аппетит: '+APPETITE[r.appetite]):null,r.mealId?el('p',{class:'obs-muted'},r.mealLabel||'Связанный приём пищи'):null,r.foodId?el('p',{class:'obs-muted'},r.foodLabel||'Связанный продукт'):null,r.reaction?el('p',{},'Замечено: '+r.reaction):null,r.note?el('p',{},r.note):null,el('div',{class:'obs-actions'},button('Изменить',()=>{editing=r.id;render();root.querySelector('form')?.scrollIntoView({block:'start'})}),button('Удалить',()=>{if(window.confirm('Удалить это наблюдение?')){if(editing===r.id)editing=null;commit({version:OBS_VERSION,records:data.records.filter(x=>x.id!==r.id)})}},'obs-danger'))))}};
  [from,to,query,app,reaction].forEach(i=>i.addEventListener('input',draw));box.append(el('div',{class:'obs-two'},label('С даты',from),label('По дату',to)),label('Найти запись',query),label('Аппетит',app),el('label',{class:'obs-check'},reaction,'Только замеченные реакции'),results);draw();return box
 }
 function report(){
  const box=el('div',{class:'obs-card'},el('h2',{},'Отчёт для семьи или специалиста'),el('p',{class:'obs-muted'},'Выберите сведения. Ничего не отправляется автоматически.')),from=dateInput(range.from),to=dateInput(range.to),controls={};
  box.append(el('div',{class:'obs-two'},label('С даты',from),label('По дату',to)));
  for(const [k,t] of [['includeSleep','Завершённый сон'],['includeActualMeals','Фактические приёмы пищи'],['includeIngredients','Состав приёмов пищи'],['includeObservations','Наблюдения'],['includeAppetite','Аппетит'],['includeReaction','Замеченные реакции'],['includeNotes','Личные заметки'],['includeMeal','Связь наблюдений с едой']]){controls[k]=el('input',{type:'checkbox',checked:range[k]});box.append(el('label',{class:'obs-check'},controls[k],t))}
  const reportText=el('pre',{class:'obs-report','aria-live':'polite'});reportText.textContent=preview;
  const download=button('Скачать TXT',()=>{if(draw())saveFile('наблюдения.txt',preview,'text/plain;charset=utf-8')}),print=button('Печать / PDF',()=>{if(!draw())return;document.body.classList.add('obs-printing');try{window.print()}finally{document.body.classList.remove('obs-printing')}}),refresh=button('Обновить отчёт',()=>{if(draw())inform('Отчёт обновлён.')});
  function draw(){range={from:from.value,to:to.value,...Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,v.checked]))};try{preview=(mode==='demo'?'ДЕМО • вымышленные записи\n':'')+observationReport(data,range,{meals:mealEntries,sleepRows:range.includeSleep?getSleepRows():null})}catch(e){preview='';reportText.textContent=e.message;download.disabled=print.disabled=true;return false}reportText.textContent=preview;download.disabled=print.disabled=false;return true}
  [from,to,...Object.values(controls)].forEach(c=>c.addEventListener('input',draw));box.append(reportText,el('div',{class:'obs-actions'},refresh,download,print));reportRefreshers.set(container,draw);draw();return box
 }
 function backup(){
  const input=el('input',{type:'file',accept:'application/json,.json','aria-label':'Файл наблюдений'});input.addEventListener('change',async()=>{const f=input.files?.[0];if(!f)return;try{if(f.size>20e6)throw Error('Файл слишком большой.');const next=importObservations(JSON.parse(await f.text()),mode);if(window.confirm('Заменить текущие наблюдения на '+next.records.length+' записей из файла?')){editing=null;commit(next,{replace:true})}}catch(e){inform(e.message)}finally{input.value=''}});
  return el('div',{class:'obs-card'},el('h2',{},'Резервная копия наблюдений'),el('p',{class:'obs-muted'},'Локальный файл содержит личные сведения. Храните его в безопасном месте.'),button('Скачать JSON',()=>{if(readProblem){inform('Хранилище не прочитано. Скачивание недоступно.');return}saveFile('наблюдения-'+mode+'.json',JSON.stringify(backupObservations(data,mode),null,2),'application/json')}),label('Восстановить из JSON',input))
 }
 function render(){status.textContent=notice;root.dataset.syncEditor=readProblem?'active':'';root.replaceChildren(el('div',{class:'obs-top'},button('Назад',onBack),el('div',{},el('h1',{},'Наблюдения'),el('p',{class:'obs-muted'},mode==='demo'?'Демо • только вымышленные записи':'Локальный дневник • только этот браузер'))),status,form(),list(),report(),backup())}
 render();return root;
}
