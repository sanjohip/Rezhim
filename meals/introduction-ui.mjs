import {localDate, isDate, shiftDate, blocked} from './model.mjs';

// The names of the steps belong to the family's diary, not a dosing schedule.
// All state changes are delegated to the owning application; no storage or network.
const stepLabels=['Микро','Чуть больше','Обычная порция'];
const reactionLabels={none:'Нет замеченных реакций',unsure:'Не уверены',observed:'Замечена реакция'};
const statusLabels={active:'В процессе',paused:'Пауза',cancelled:'Прекращён',completed:'Завершён'};
const activeStatus=r=>r.status==='active'||r.status==='paused';
const shortDate=d=>isDate(d)?new Date(d+'T12:00:00').toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'}):'Дата не указана';

export function mountIntroductionUI(host, props={}) {
  if(!host?.ownerDocument) return;
  const doc=host.ownerDocument, now=localDate(), foodList=Array.isArray(props.foods)?props.foods:[], records=Array.isArray(props.records)?props.records:[];
  let pending=false;
  const el=(tag,cls,text)=>{const x=doc.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=String(text);return x;};
  const append=(parent,...children)=>{parent.append(...children);return parent;};
  function button(label,action,fn,cls='intro-primary') {const b=el('button',cls,label);b.type='button';b.dataset.introductionAction=action;b.addEventListener('click',fn);return b;}
  function field(label,input){return append(el('label','intro-field'),el('span','intro-label',label),input);}
  function input(type,name,initial,maxLength){const i=el('input');i.type=type;i.name=name;if(initial!==undefined)i.value=initial;if(maxLength)i.maxLength=maxLength;return i;}
  function dateField(name,value=now,min){const i=input('date',name,value);i.required=true;i.max=now;if(min&&isDate(min))i.min=min;return i;}
  function subheading(title,description){return append(el('div','intro-section-heading'),el('h3','',title),description?el('p','intro-muted',description):el('span'));}
  const panel=el('section','intro-panel');panel.setAttribute('aria-label','Ввод нового продукта');
  const err=el('p','intro-alert');err.setAttribute('role','alert');err.hidden=true;
  const showError=message=>{err.textContent=String(message||'Не удалось сохранить. Проверьте записи.');err.hidden=false;err.scrollIntoView?.({block:'nearest'});};
  if(props.error)showError(props.error);
  async function act(name,args,control){
    if(pending)return;
    err.hidden=true;pending=true;if(control)control.disabled=true;
    try {
      if(typeof props[name]!=='function') throw Error('Действие пока недоступно.');
      const result=await props[name](...args);
      if(result===false||result?.ok===false)showError(result?.error||result?.reason||'Изменение не сохранено.');
      else if(typeof result==='string')showError(result);
    } catch(e){showError(e?.message||'Изменение не сохранено.');}
    finally{pending=false;if(control?.isConnected)control.disabled=false;}
  }
  const header=el('header','intro-head');
  const top=el('div','intro-top');
  append(top,el('span','intro-eyebrow','СЕМЕЙНЫЙ ДНЕВНИК'),button('‹ К продуктам','back',()=>props.onBack?.(),'intro-secondary intro-back'));
  append(header,top,el('h2','intro-title','Ввод нового продукта'),el('p','intro-lead','Записывайте пробы и наблюдения. Каждый следующий шаг выбираете только вы.'));
  append(panel,header,err);
  const explain=el('div','intro-note');
  append(explain,el('strong','','Три шага вашей семьи'),el('p','','«Микро», «Чуть больше» и «Обычная порция» — условные названия для ваших записей. Приложение не рассчитывает объём, интервалы и не рекомендует увеличивать порцию.'));
  append(panel,explain);
  const open=records.filter(activeStatus);
  const available=foodList.filter(f=>f?.status==='new'&&!blocked(f,foodList)&&!open.some(r=>r.foodId===f.id)).sort((a,b)=>a.name.localeCompare(b.name,'ru'));
  const start=el('section','intro-card');
  append(start,subheading('Новая запись','Выберите ещё не введённый продукт.'));
  if(available.length) {
    const form=el('form','intro-form');
    const select=el('select');select.name='foodId';select.required=true;const first=el('option','','Выберите продукт');first.value='';first.disabled=true;first.selected=true;select.append(first);
    for(const f of available){const option=el('option','',f.name);option.value=f.id;select.append(option);}
    const date=dateField('date');const submit=el('button','intro-primary','Начать записи');submit.type='submit';submit.dataset.introductionAction='start';
    form.addEventListener('submit',e=>{e.preventDefault();const f=available.find(x=>x.id===select.value);if(!f||!isDate(date.value)||date.value>now)return showError('Выберите продукт и дату.');void act('onStart',[{foodId:f.id,foodName:f.name,date:date.value}],submit);});
    append(form,field('Продукт',select),field('Дата начала',date),submit);append(start,form);
  }else append(start,el('p','intro-empty','Нет доступных новых продуктов. Добавьте продукт в каталог или откройте текущие записи.'));
  append(panel,start);

  function timeline(r) {
    const list=el('ol','intro-timeline');
    stepLabels.forEach((name,i)=>{
      const stage=i+1, attempts=(r.entries||[]).filter(a=>a.stage===stage),last=attempts.at(-1), item=el('li','intro-step');
      const status=r.status==='completed'||(stage<r.stage&&last?.reaction==='none')?'done':r.stage===stage&&activeStatus(r)?'current':'future';
      item.dataset.stepState=status;
      const title=el('div','intro-step-head');
      append(title,el('span','intro-step-number',stage),el('strong','intro-step-name',name),el('span','intro-step-tag',status==='done'?'Записан':status==='current'?(r.status==='paused'?'Пауза':'Текущий'):'Ожидает'));
      append(item,title);
      if(attempts.length){
        attempts.forEach(a=>{
          const row=el('div','intro-attempt');
          append(row,el('span','intro-attempt-date',shortDate(a.date)),el('span','intro-amount',a.quantity||'Объём не указан'));
          const reaction=el('span','intro-reaction',reactionLabels[a.reaction]||'Наблюдение не указано');reaction.dataset.reaction=a.reaction;append(row,reaction);
          if(a.notes)append(row,el('p','intro-observation',a.notes));
          append(item,row);
        });
      }else append(item,el('p','intro-muted intro-step-empty','Проб пока нет'));
      append(list,item);
    });
    return list;
  }
  function trialForm(r){
    const form=el('form','intro-form intro-trial');
    append(form,subheading('Записать пробу',stepLabels[r.stage-1]+' · фактические данные'));
    const previous=(r.entries||[]).at(-1)?.date;
    const earliest=previous?shiftDate(previous,1):r.startedOn;
    if(earliest>now){append(form,el('p','intro-note','На эту дату уже есть запись. Дневник хранит пробы с отдельными датами и не назначает следующую пробу.'));return form;}
    const date=dateField('date',now,earliest), quantity=input('text','quantity','',120);quantity.required=true;quantity.placeholder='Запишите фактическое количество';
    const observations=el('fieldset','intro-observation-field');
    append(observations,el('legend','intro-label','Наблюдение'));
    const radios=[];
    for(const [key,label] of Object.entries(reactionLabels)){
      const radio=input('radio','reaction',key);radio.required=true;radios.push(radio);
      append(observations,append(el('label','intro-choice'),radio,el('span','',label)));
    }
    const note=el('textarea');note.name='notes';note.maxLength=1000;note.rows=3;note.placeholder='Необязательная нейтральная заметка';
    const submit=el('button','intro-primary','Сохранить пробу');submit.type='submit';submit.dataset.introductionAction='trial';
    form.addEventListener('submit',e=>{e.preventDefault();const reaction=radios.find(x=>x.checked)?.value;if(!quantity.value.trim()||!reaction||!isDate(date.value)||date.value>now||date.value<earliest)return showError('Заполните дату, количество и наблюдение.');void act('onTrial',[r.id,{date:date.value,quantity:quantity.value.trim(),reaction,notes:note.value.trim()}],submit);});
    append(form,field('Дата пробы',date),field('Количество (вручную)',quantity),observations,field('Заметка (необязательно)',note),submit);
    return form;
  }
  function explicit(r,kind,heading,message,checkText,btnText,action) {
    const box=el('div','intro-decision');
    append(box,el('h4','',heading),el('p','intro-muted',message));
    const checkbox=input('checkbox',kind+'-confirm');
    checkbox.dataset.introductionConfirm=kind;
    const b=button(btnText,kind,()=>{if(checkbox.checked)void act(action,[r.id],b);});b.disabled=true;
    checkbox.addEventListener('change',()=>b.disabled=!checkbox.checked);
    append(box,append(el('label','intro-choice intro-confirm'),checkbox,el('span','',checkText)),b);
    return box;
  }
  if(open.length){
    const active=el('section','intro-section');append(active,subheading('Текущие записи', 'Каждая проба сохраняется в истории.'));
    for(const r of open) {
      const card=el('article','intro-card intro-record');
      card.dataset.introductionRecord=r.id;
      const title=el('div','intro-record-head');
      const badge=el('span','intro-badge',statusLabels[r.status]||r.status);badge.dataset.status=r.status;
      append(title,append(el('div'),el('h3','intro-food-name',r.foodName),el('p','intro-muted','Начат '+shortDate(r.startedOn))),badge);append(card,title,timeline(r));
      if(r.status==='paused'||r.phase==='paused'){
        const paused=el('div','intro-note intro-pause');
        append(paused,el('strong','','Записи приостановлены'),el('p','','Вы отметили реакцию или неуверенность. Следующая проба не назначена. Перед продолжением обсудите наблюдение с педиатром.'));
        append(card,paused,explicit(r,'resume','Решение о продолжении','Отметьте только после своего решения. Семейный дневник не даёт разрешения на новую пробу.','Мы приняли решение продолжить запись.','Продолжить текущий шаг','onResume'));
      }else if(r.phase==='entry')append(card,trialForm(r));
      else if(r.phase==='next') {
        const next=el('div','intro-decision');append(next,el('h4','','Наблюдение сохранено'),el('p','intro-muted','Следующий шаг будет открыт только по вашему решению. Это не назначение новой пробы.'));
        const b=button('Открыть следующий шаг','next',()=>void act('onNext',[r.id],b));append(next,b);append(card,next);
      }else if(r.phase==='final')append(card,explicit(r,'finish','Подтвердить завершение','Три шага с отметкой «Нет замеченных реакций» записаны. Это не означает отсутствия аллергии. Статус продукта изменится только после вашего подтверждения.','Мы решили отметить продукт введённым.','Подтвердить и отметить введённым','onFinish'));
      const stop=el('details','intro-stop');append(stop,el('summary','','Прекратить ввод'),el('p','intro-muted','История проб останется, продукт не будет отмечен введённым.'));
      const cancel=button('Подтвердить прекращение','cancel',()=>void act('onCancel',[r.id],cancel),'intro-secondary intro-danger');append(stop,cancel);append(card,stop);append(active,card);
    }
    append(panel,active);
  }
  const history=el('section','intro-section intro-history');append(history,subheading('История','Сохраняются даты, количество и ваши наблюдения.'));
  const closed=records.filter(r=>!activeStatus(r)).slice().sort((a,b)=>b.startedOn.localeCompare(a.startedOn));
  if(!closed.length)append(history,el('p','intro-empty','Завершённых или прекращённых записей пока нет.'));
  for(const r of closed){
    const details=el('details','intro-card intro-history-item'),summary=el('summary','intro-history-summary');
    const badge=el('span','intro-badge',statusLabels[r.status]||r.status);badge.dataset.status=r.status;
    append(summary,append(el('span','intro-history-name'),el('strong','',r.foodName),el('small','intro-muted',shortDate(r.startedOn))),badge);append(details,summary,timeline(r));append(history,details);
  }
  append(panel,history,el('p','intro-footer','Дневник описывает только ваши наблюдения и не заменяет консультацию врача. Данные не превращаются автоматически в приём пищи, план питания или медицинскую оценку.'));
  host.replaceChildren(panel);
}
