import {FAMILY_BASE_KEY,FAMILY_PENDING_KEY} from './family-sync-controller.mjs?v=19';
import {personalStorage,FAMILY_EPOCH_KEY,withEditorWriteLock} from './personal-write-guard.mjs';
import {createActivityController} from './next-activity.mjs?v=19';
import {mountWeeklyAnalytics} from './weekly-analytics.mjs';
import {mountFamilySync} from './family-sync-ui.mjs?v=19';
import {emptySchedule,validateSchedule,validateTemplate,calculateInstances,combineTimeline,setManualInstance,localDate,wallTime} from './meal-schedule.mjs';
import {validate as validateMeals,meals} from '../meals/model.mjs';
const editorStorage=personalStorage();
const SKEY='rezhim-meal-schedule-v1',MKEY='rezhim-meals-v1';
const $=id=>document.getElementById(id);
let storageProblem=false,schedule,activeSection='routine',frameLoaded=false,pendingOpen=null,lastTimeline=null,editingTemplate=null,foodAdmin=false;
const origin=location.origin;
function readSchedule(){try{editorStorage.accept(SKEY);const raw=editorStorage.getItem(SKEY);return raw?validateSchedule(JSON.parse(raw)):emptySchedule()}catch{storageProblem=true;return emptySchedule()}}
schedule=readSchedule();
function persistSchedule(next){const previous=JSON.stringify(schedule);schedule=validateSchedule(next);const serialized=JSON.stringify(schedule);if(serialized===previous&&!storageProblem)return Promise.resolve(true);return withEditorWriteLock(()=>{try{editorStorage.setItem(SKEY,serialized);storageProblem=false;return true}catch{storageProblem=true;return false}}).catch(()=>{storageProblem=true;return false})}
function foodData(){try{const raw=localStorage.getItem(MKEY);return raw?validateMeals(JSON.parse(raw)):{entries:[],foods:[]}}catch{return {entries:[],foods:[]}}}
function foodEntries(){return foodData().entries}
const escapeText=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hm=ts=>Number.isFinite(ts)?new Date(ts).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}):'';
const whenFor=ts=>Number.isFinite(ts)?{date:localDate(ts),time:hm(ts)}:{date:lastTimeline?.date||localDate(),time:hm(Date.now())};
function showFamilySettings(){switchSection('settings');$('familyQuickStatus').scrollIntoView({block:'start',behavior:'smooth'})}
let familyUi=null;
function renderFoodFamilyStatus(){familyUi?.renderStatus?.()}
function sendFoodPage(type){const frame=$('mealsFrame');if(frameLoaded&&origin!=='null')frame.contentWindow?.postMessage({channel:'rezhim-meals-v1',type},origin)}
function applySection(section,admin=false){if(!['routine','food','settings'].includes(section))return;activeSection=section;foodAdmin=admin;$('app-shell').dataset.section=section;$('app-shell').dataset.foodAdmin=String(admin);$('routineSection').hidden=section==='food'||admin;$('foodSection').hidden=section!=='food'&&!admin;for(const name of ['routine','food','settings'])$('app-tab-'+name).setAttribute('aria-selected',String(name===section));$('routine-day-tabs').hidden=section==='settings';$('familyQuickCompact').hidden=section==='settings';if(section==='food'||admin){renderFoodFamilyStatus();const frame=$('mealsFrame');if(!frame.getAttribute('src'))frame.src='meals/index.html?v=19';else{dispatchOpen();sendFoodPage(admin?'settings':'food-view');sendFoodPage('visible')}}window.scrollTo(0,0)}
window.rezhimRoutineViewChanged=v=>applySection(v==='set'?'settings':'routine');
function switchSection(section){if(section==='settings'){$('tab-set').click();return}if(section==='routine'){$('tab-today').click();return}if(section==='food')applySection('food')}
function showFoodSettings(){applySection('settings',true)}
const FOOD_RETURN='rezhim-v16-food-return',ROUTINE_RETURN='rezhim-v19-routine-return';
window.rezhimRoutineAutoReady=()=>{try{if(storageProblem||editingTemplate!==null||document.querySelector('#mealTimeDialog[open],#nextActivityHost details[open]'))return false;const frame=$('mealsFrame');if(foodAdmin)return false;if(activeSection==='food'){if(!frameLoaded||frame.contentWindow?.rezhimFoodAutoReady?.()!==true||!frame.contentWindow?.rezhimFoodView?.())return false;sessionStorage.setItem(FOOD_RETURN+'-check','1');sessionStorage.removeItem(FOOD_RETURN+'-check');return true}return !frame?.getAttribute('src')||frameLoaded&&frame.contentWindow?.rezhimFoodAutoReady?.({hidden:true})===true}catch{return false}};
function reloadFamilyView(){if(activeSection==='food'){try{const state=$('mealsFrame').contentWindow?.rezhimFoodView?.();if(state)sessionStorage.setItem(FOOD_RETURN,JSON.stringify(state))}catch{}}else{try{sessionStorage.setItem(ROUTINE_RETURN,activeSection==='settings'?'set':$('tab-arc').getAttribute('aria-selected')==='true'?'arc':'today')}catch{}}location.reload()}
function dispatchOpen(){if(frameLoaded&&pendingOpen&&origin!=='null'){const frame=$('mealsFrame');frame.contentWindow?.postMessage({channel:'rezhim-meals-v1',type:'open',...pendingOpen},origin);pendingOpen=null}}
window.addEventListener('message',e=>{
 if(e.origin!==origin||origin==='null'||e.source!==$('mealsFrame').contentWindow)return;
 const m=e.data;if(!m||m.channel!=='rezhim-meals-v1')return;
 if(m.type==='ready'){frameLoaded=true;dispatchOpen();if(foodAdmin)sendFoodPage('settings');renderFoodFamilyStatus()}
 if(m.type==='changed'){window.rezhimMealRefresh?.();renderFoodFamilyStatus()}
 if(m.type==='family-settings')showFamilySettings();
 if(m.type==='food-settings')showFoodSettings();
 if(m.type==='food-return')applySection('food');
 if(m.type==='backup-restored'){schedule=readSchedule();activity.reload();window.rezhimMealRefresh?.();settings();if(m.sleepChanged===true&&!(JSON.parse(localStorage.getItem('rezhim-malysha-sync-v1')||'{}')?.url))location.reload()}
 if(m.type==='saved'&&typeof m.id==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(m.id)&&['actual','plan'].includes(m.kind)&&foodEntries().some(x=>x.id===m.id&&x.kind===m.kind)){switchSection('routine');window.rezhimMealToday?.();window.rezhimMealRefresh?.()}
});
window.addEventListener('storage',e=>{if(activeSection==='food'&&(e.key===FAMILY_BASE_KEY||e.key===FAMILY_PENDING_KEY||e.key===FAMILY_EPOCH_KEY||e.key?.startsWith('rezhim-')))renderFoodFamilyStatus();if(e.key===FAMILY_EPOCH_KEY){storageProblem=true;const n=$('jointJournalNotice');if(n&&!$('familyEpochWarning')){const p=document.createElement('p');p.id='familyEpochWarning';p.className='meal-storage-warning';p.textContent='Дневник изменён в другом окне. Обновите страницу перед продолжением.';n.after(p)}return}if(e.key===MKEY)window.rezhimMealRefresh?.();if(e.key===SKEY){schedule=readSchedule();window.rezhimMealRefresh?.();settings()}});
function button(label,act,id='',cls='btn'){const b=document.createElement('button');b.type='button';b.className=cls;b.dataset.routineAction=act;if(id)b.dataset.id=id;b.textContent=label;return b}
function timeline(el,ctx){
 const basis=ctx.events[0]??ctx.rows[0]?.start??ctx.now,date=localDate(basis),entries=foodEntries();
 lastTimeline={date,...ctx};
 try{persistSchedule(calculateInstances({date,events:ctx.events,rows:ctx.rows,state:schedule,now:ctx.now,entries}))}catch{storageProblem=true}
 const mealsRows=combineTimeline({date,instances:schedule.instances,entries});lastTimeline.mealsRows=mealsRows;
 if($('nextActivityHost'))activity.render({date,events:ctx.events,rows:ctx.rows,mealRows:mealsRows,now:ctx.now},$('nextActivityHost'));
 let list=el.querySelector('ul.rows');if(!list&&mealsRows.length){list=document.createElement('ul');list.className='rows';el.append(list)}
 if(list){
  const old=Array.from(list.children).filter(x=>!x.classList.contains('meal-row'));const merged=old.map((node,i)=>({node,ts:ctx.rows[i]?.start??Infinity,order:0}));
  for(const m of mealsRows){const row=document.createElement('li');row.className='row meal-row '+(m.kind==='actual'?'done':'planned');const marker=document.createElement('span');marker.className='mark meal-marker';marker.setAttribute('aria-hidden','true');marker.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11h18c0 5-4 8-9 8s-9-3-9-8Z"/><path d="M9 5c3-2-2-2 0-4m6 4c3-2-2-2 0-4"/></svg>';row.append(marker);
  const info=document.createElement('div');info.className='meal-meta';const title=document.createElement('div');title.className='rtitle';title.textContent=m.label;const pill=document.createElement('span');pill.className='meal-row-status';pill.textContent=m.kind==='actual'?'Факт':'План';title.append(' ',pill);const timing=document.createElement('div');timing.className='rtime';timing.textContent=m.ts==null?'Время пока неизвестно':(m.status==='predicted'?'≈ ':'')+hm(m.ts)+(localDate(m.ts)!==date?' · следующий день':'');if(m.source==='instance')timing.textContent+=' · '+({predicted:'по плану сна',actual:'по фактическому подъёму',fixed:'фиксированное',manual:'изменено вручную',unknown:'ожидается подъём'}[m.status]||'');info.append(title,timing);row.append(info);
  const actions=document.createElement('div');actions.className='meal-entry-action';if(m.kind==='actual')actions.append(button('Изменить','meal-edit',m.id,'meal-action-btn'));else {actions.append(button(m.source==='instance'?'Выбрать продукты':'Изменить план','meal-plan',m.id,'meal-action-btn'));const alreadyFact=mealsRows.some(x=>x.kind==='actual'&&(x.planId===m.id||m.instanceId&&x.instanceId===m.instanceId));if(!alreadyFact)actions.append(button('Записать факт','meal-fact',m.id,'meal-action-btn meal-fact-btn'));if(m.source==='instance')actions.append(button('Время','meal-time',m.id,'meal-action-btn meal-time-btn'))}row.append(actions);merged.push({node:row,ts:m.ts??Infinity,order:1})}
  merged.sort((a,b)=>a.ts-b.ts||a.order-b.order);list.replaceChildren(...merged.map(x=>x.node))
 }
 const foot=document.createElement('div');foot.className='meal-timeline-foot';foot.append(button('＋ Приём пищи','meal-new','','meal-entry-btn'));foot.append(button('Записать факт','meal-new-fact','','meal-entry-btn'));foot.append(button('Настроить время питания','meal-settings','','meal-entry-btn'));if(storageProblem){const p=document.createElement('p');p.className='meal-storage-warning';p.textContent='Не удалось сохранить расписание питания. Изменения могут пропасть при закрытии страницы.';foot.append(p)}el.append(foot)
}
function openMeal(id,mode){const m=lastTimeline?.mealsRows?.find(x=>x.id===id);if(!m){if(id)return;pendingOpen={meal:'breakfast',...whenFor(Date.now()),kind:mode,planId:null,entryId:null}}
 else {const time=whenFor(m.ts);pendingOpen={meal:m.meal,...time,kind:mode,planId:m.source==='instance'?m.id:(mode==='actual'&&m.kind==='plan'?m.id:m.planId||m.instanceId||null),entryId:m.source==='entry'&&m.kind===mode?m.id:(mode==='actual'&&m.kind==='plan'&&m.source==='entry'?m.id:null)}}
 switchSection('food');dispatchOpen()
}
function labelAnchor(t){if(t.anchor==='fixed')return 'В '+t.clock;const base=t.anchor==='morningWake'?'Утреннего подъёма':'Пробуждения после сна '+t.napIndex;return (t.offsetMinutes===0?'В момент ': 'Через '+Math.floor(t.offsetMinutes/60)+' ч '+t.offsetMinutes%60+' мин после ')+base.toLowerCase()}
function settings(){const el=$('mealScheduleBody');if(!el)return;const t=editingTemplate?schedule.templates.find(x=>x.id===editingTemplate):null;
 if(el.querySelector('.meal-template-form')&&el.contains(document.activeElement)&&!el.querySelector('[data-routine-action="template-cancel"]')?.matches(':focus'))return;
 el.innerHTML='<p class="meal-local-note">Семейные настройки, не рекомендации. Привяжите приём пищи к пробуждению или времени. План пересчитывается после изменений сна. Факты и прошедшие события сохраняются.</p><div class="meal-template-list"></div><form class="meal-template-form" id="mealTemplateForm"><h3>'+ (t?'Изменить шаблон':'Добавить шаблон')+'</h3><label>Приём пищи<select name="meal">'+Object.entries(meals).map(([m,n])=>'<option value="'+m+'" '+(t?.meal===m?'selected':'')+'>'+n+'</option>').join('')+'</select></label><label>Название (необязательно)<input name="label" maxlength="100" value="'+escapeText(t?.label||'')+'" placeholder="Например, второй перекус"></label><label>Опора времени<select name="anchor"><option value="morningWake" '+(t?.anchor==='morningWake'?'selected':'')+'>После утреннего подъёма</option><option value="napWake" '+(t?.anchor==='napWake'?'selected':'')+'>После дневного сна</option><option value="fixed" '+(t?.anchor==='fixed'?'selected':'')+'>Фиксированное время</option></select></label><label id="mealNapField">Номер дневного сна<select name="napIndex">'+[1,2,3,4].map(n=>'<option '+(t?.napIndex===n?'selected':'')+' value="'+n+'">'+n+'</option>').join('')+'</select></label><div id="mealOffsetField" class="meal-offset-fields"><label>Часы после<input name="hours" type="number" min="0" max="24" value="'+Math.floor((t?.offsetMinutes??30)/60)+'"></label><label>Минуты после<input name="minutes" type="number" min="0" max="59" value="'+(t?.offsetMinutes??30)%60+'"></label></div><label id="mealClockField">Время<input name="clock" type="time" value="'+(t?.clock||'08:30')+'"></label><div class="meal-actions"><button class="btn" type="submit">'+(t?'Сохранить шаблон':'Добавить в распорядок')+'</button>'+(t?'<button class="btn" type="button" data-routine-action="template-cancel">Отмена</button>':'')+'</div><p id="mealTemplateError" role="status" class="meal-local-note"></p></form>';
 const list=el.querySelector('.meal-template-list');if(!schedule.templates.length){const p=document.createElement('p');p.className='meal-local-note';p.textContent='Шаблонов пока нет. Добавьте семейный распорядок питания.';list.append(p)}
 for(const t of schedule.templates){const row=document.createElement('article');row.className='meal-template-row';const info=document.createElement('div');const h=document.createElement('strong');h.textContent=t.label;const p=document.createElement('p');p.textContent=labelAnchor(t)+(t.enabled?'':' · приостановлен');info.append(h,p);const acts=document.createElement('div');acts.className='meal-actions';acts.append(button(t.enabled?'Пауза':'Включить','template-toggle',t.id),button('Изменить','template-edit',t.id),button('Удалить','template-delete',t.id));row.append(info,acts);list.append(row)}
 anchorFields();
}
function anchorFields(){const f=$('mealTemplateForm');if(!f)return;const a=f.elements.anchor.value;$('mealNapField').hidden=a!=='napWake';$('mealOffsetField').hidden=a==='fixed';$('mealClockField').hidden=a!=='fixed'}
document.addEventListener('change',e=>{if(e.target.closest('#mealTemplateForm')&&e.target.name==='anchor')anchorFields()});
document.addEventListener('submit',async e=>{if(e.target.id!=='mealTemplateForm')return;e.preventDefault();const f=e.target.elements,meal=f.meal.value,anchor=f.anchor.value,existing=editingTemplate?schedule.templates.find(x=>x.id===editingTemplate):null;
 try{const t=validateTemplate({id:existing?.id||crypto.randomUUID(),meal,label:f.label.value.trim()||meals[meal],anchor,enabled:existing?.enabled??true,...(anchor==='fixed'?{clock:f.clock.value}:{offsetMinutes:Number(f.hours.value)*60+Number(f.minutes.value),...(anchor==='napWake'?{napIndex:Number(f.napIndex.value)}:{})})});const next={...schedule,templates:existing?schedule.templates.map(x=>x.id===t.id?t:x):[...schedule.templates,t]};editingTemplate=null;await persistSchedule(next);e.target.querySelector('button').blur();settings();window.rezhimMealRefresh?.();if(storageProblem)$('mealTemplateError').textContent='Не удалось сохранить изменения.'}catch(err){$('mealTemplateError').textContent=err.message}});
function timeDialog(m){const existing=$('mealTimeDialog');if(existing)existing.remove();const d=document.createElement('dialog');d.id='mealTimeDialog';d.className='meal-time-dialog';const w=whenFor(m.ts);d.innerHTML='<form class="meal-template-form"><h3>Изменить время</h3><label>Дата<input type="date" name="date" value="'+w.date+'" required></label><label>Время<input type="time" name="clock" value="'+w.time+'" required></label><p class="meal-local-note">Время будет зафиксировано вручную.</p><div class="meal-actions"><button type="submit" class="btn">Сохранить</button><button type="button" class="btn" data-routine-action="close-time">Отмена</button></div><p role="status" id="mealTimeError"></p></form>';document.body.append(d);d.showModal();d.querySelector('form').addEventListener('submit',async e=>{e.preventDefault();const f=e.target.elements,ts=wallTime(f.date.value,f.clock.value);try{const ok=await persistSchedule(setManualInstance(schedule,m.id,ts));d.close();d.remove();window.rezhimMealRefresh?.();if(!ok)alert('Время изменено в памяти, но сохранить не удалось.')}catch(err){$('mealTimeError').textContent=err.message}});d.addEventListener('close',()=>d.remove(),{once:true})}
document.addEventListener('click',e=>{const b=e.target.closest('[data-routine-action]');if(!b)return;const a=b.dataset.routineAction,id=b.dataset.id;
 if(a==='section')switchSection(b.dataset.v);
 else if(a==='family-settings')showFamilySettings();
 else if(a==='food-settings')showFoodSettings();
 else if(a==='meal-new')openMeal('', 'plan');
 else if(a==='meal-new-fact')openMeal('', 'actual');
 else if(a==='meal-plan')openMeal(id,'plan');
 else if(a==='meal-fact'||a==='meal-edit')openMeal(id,'actual');
 else if(a==='meal-settings'){$('tab-set').click();$('mealScheduleCard').scrollIntoView({block:'start',behavior:'smooth'})}
 else if(a==='meal-time'){const m=lastTimeline?.mealsRows?.find(x=>x.id===id);if(m)timeDialog(m)}
 else if(a==='close-time')$('mealTimeDialog')?.close();
 else if(a==='template-edit'||a==='template-cancel'){editingTemplate=a==='template-edit'?id:null;document.activeElement?.blur();settings()}
 else if(a==='template-toggle'){persistSchedule({...schedule,templates:schedule.templates.map(t=>t.id===id?{...t,enabled:!t.enabled}:t)});document.activeElement?.blur();settings();window.rezhimMealRefresh?.()}
 else if(a==='template-delete'&&confirm('Удалить шаблон? Прошедшие события и записи сохранятся.')){persistSchedule({...schedule,templates:schedule.templates.filter(t=>t.id!==id)});if(editingTemplate===id)editingTemplate=null;document.activeElement?.blur();settings();window.rezhimMealRefresh?.()}
});
const activity=createActivityController({settingsHost:$('activitySettingsHost'),storage:editorStorage,onChange:()=>window.rezhimMealRefresh?.(),onMeal:row=>openMeal(row.id,row.kind==='actual'?'actual':'plan')});
function analytics(context){const host=$('weeklyAnalytics');if(!host)return;const d=foodData();mountWeeklyAnalytics(host,{...context,entries:d.entries,foods:d.foods})}
const notice=$('jointJournalNotice');if(notice){const family=familyUi=mountFamilySync(notice,{onDataApplied:reloadFamilyView});if(family.emailCallback||family.invitationCallback)showFamilySettings()}
window.rezhimMealHooks={timeline,settings,analytics};window.rezhimMealRefresh?.();settings();try{if(sessionStorage.getItem(FOOD_RETURN))switchSection('food');else{const v=sessionStorage.getItem(ROUTINE_RETURN);sessionStorage.removeItem(ROUTINE_RETURN);if(v==='arc'||v==='set')$('tab-'+v).click()}}catch{}
