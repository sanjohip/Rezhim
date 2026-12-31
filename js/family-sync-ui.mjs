import {hasPersonalWriteLock} from './personal-write-guard.mjs';
import {productionFamilyAdapterStatus} from './family-firestore-adapter.mjs';
import {authOnboardingStatus,createProductionAuthOnboarding} from './family-auth-onboarding.mjs';
import {createFamilySyncController} from './family-sync-controller.mjs';
const PHASES={'blocked':'Пока отключено','signed-out':'Вход требуется','checking':'Проверяем доступ','signed-in':'Вход подтверждён','preview':'Предпросмотр объединения','synced':'Синхронизировано','pending':'Ожидает отправки','pending-other-family':'Отправка другой учётной записи','conflict':'Нужна сверка','error':'Не удалось завершить'};
const labels={foods:'Продукты',introduced:'Введено продуктов',meals:'Приёмы пищи',observations:'Наблюдения',introductions:'Ввод продуктов',favorites:'Избранное',shoppingWeeks:'Недели покупок',schedule:'Шаблоны питания',activities:'Семейные дела'};
function download(payload,filename){const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
export function mountFamilySync(host,{controller=null,status=productionFamilyAdapterStatus(),onboarding=null,storage=globalThis.localStorage,onDataApplied=()=>globalThis.location?.reload()}={}){
 if(!host)return {render(){}};
 const doc=host.ownerDocument,el=(tag,cls,text)=>{const x=doc.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=String(text);return x};
 const button=(label,fn,cls='btn')=>{const b=el('button',cls,label);b.type='button';b.addEventListener('click',fn);return b};
 const actions=()=>el('div','family-sync-actions');
 if(!controller&&!onboarding&&authOnboardingStatus().enabled)onboarding=createProductionAuthOnboarding({onChange:v=>{if(!v.profile){if(controller)controller=null;ownCode=null;targetUid='';grantConfirmed=false;revokeConfirmed=false}render()}});
 const arrivedByEmail=!!onboarding?.view()?.emailCallback;
 let ownCode=null,targetUid='',grantConfirmed=false,revokeConfirmed=false,rememberLogin=!!onboarding?.view()?.rememberPreferred,attaching=false,backupConfirmed=false,tabsConfirmed=false,discardConfirmed=false,retryConfirmed=false,retryBackup=false,localError='',emailDraft='',otherEmail=false;
 const run=fn=>async()=>{localError='';try{await fn()}catch(err){localError=err?.code==='not-a-member'||err?.code==='permission-denied'?'Семейный доступ ещё не предоставлен. Вход подтверждён, записи не отправлены.':'Не удалось выполнить действие. Проверьте резервные копии и состояние доступа.'}render()};
 async function attachController(){if(attaching)return;attaching=true;try{const a=await onboarding.connectFamily(),candidate=createFamilySyncController({adapter:a,storage,onChange:()=>render(),onDataApplied});controller=candidate;await candidate.connect();if(controller===candidate&&!candidate.view().role)controller=null;}finally{attaching=false;render()}}
 function details(title,value){const d=el('details','family-sync-version'),s=el('summary','',title),p=el('pre','family-sync-record');p.textContent=value===undefined?'Запись отсутствует':JSON.stringify(value,null,2);d.append(s,p);return d}
 function render(){
  const av=onboarding?.view(),view=controller?controller.view():{phase:av?'signed-out':'blocked',reason:av?(av.reason||'Войдите своей учётной записью, затем проверьте доступ.'):status.reason,busy:!!av?.busy};
  if(controller&&!view.role){ownCode=null;targetUid='';grantConfirmed=false;revokeConfirmed=false;backupConfirmed=false;tabsConfirmed=false;discardConfirmed=false;retryConfirmed=false;retryBackup=false}
  const card=el('section','family-sync-card'),head=el('div','family-sync-title');head.append(el('div','family-sync-kicker','ЛИЧНЫЙ ДОСТУП'),el('h2','', 'Совместный дневник'),el('span','family-sync-status',controller?PHASES[view.phase]||'Проверка':av?({setup:'Вход доступен',loading:'Подготовка входа',ready:'Готово к входу',checking:'Проверяем вход','awaiting-membership':'Ожидает доступа','retry-auth':'Проверка входа нужна','email-sent':'Ссылка отправлена','email-confirm':'Подтвердите вход'}[av.phase]||'Проверка'):PHASES[view.phase]||'Проверка'));card.append(head);
  card.append(el('p','family-sync-note',view.reason||'Локальные записи сохраняются. Общая версия обновляется после подтверждённой сверки.'),el('p','family-sync-note','Питание, введение продуктов, наблюдения, меню и семейные дела. Прежняя синхронизация сна работает отдельно и не входит в семейный дневник питания.'));
  if(localError){const e=el('p','family-sync-warning',localError);e.setAttribute('role','alert');card.append(e)}
  if(!controller){
   const block=el('div','family-sync-preview');
   block.append(el('h3','','Вход в личный дневник'),el('ol','family-sync-steps'));
   for(const t of ['Владелец входит через Google. Второй родитель может войти через Google или по ссылке на свою почту.','Второй родитель лично передаёт свой код подключения владельцу. Только владелец подтверждает доступ.','После проверки доступа можно сравнить локальный и общий дневники, скачать резервные копии и подтвердить объединение.'])block.lastChild.append(el('li','',t));
   if(!av)block.append(el('p','family-sync-warning','Сейчас вход и приглашения недоступны: серверные настройки ещё проверяются. Данные не отправляются.'));
   else {
    block.append(el('p','family-sync-warning',av.dataEnabled?'Проверьте семейный доступ. Дневник не загружается до подтверждения членства и отдельного нажатия «Сравнить записи».':!hasPersonalWriteLock()?'Этот браузер не поддерживает безопасную блокировку синхронизации. Локальный дневник доступен; для совместного пользования откройте современный Safari или Chrome.':'Доступен только вход: записи не отправляются и не загружаются. Для доступа к семейному дневнику дождитесь подтверждения владельца.'));
    const a=actions();
    const rememberCheck=(on,checked)=>{const label=el('label','family-sync-check'),c=el('input');c.type='checkbox';c.checked=checked;c.disabled=av.busy;c.addEventListener('change',()=>on(c.checked));label.append(c,el('span','','Запомнить вход на этом личном устройстве'));block.append(label)};
    const emailField=caption=>{const label=el('label','family-sync-code-field'),input=el('input');input.type='email';input.className='family-sync-code-input';input.autocomplete='email';input.setAttribute('autocapitalize','none');input.spellcheck=false;input.maxLength=254;input.value=emailDraft;input.disabled=av.busy;input.setAttribute('aria-label',caption);input.addEventListener('input',()=>emailDraft=input.value);label.append(el('span','',caption),input);block.append(label);return input};
    if(av.phase==='setup'){
     rememberCheck(value=>rememberLogin=value,rememberLogin);
     if(av.emailCallbackReady)block.append(el('p','family-sync-note','Вы открыли ссылку для входа. На следующем шаге подтвердите свою почту.'));
     a.append(button('Подготовить вход',run(()=>onboarding.prepare({remember:rememberLogin})),'btn primary'));
    }
    if(av.persistenceNote){
     block.append(el('p','family-sync-note',av.persistenceNote),el('p','family-sync-note','Открывайте приложение в том же браузере, в котором вошли. Safari и приложение на экране «Домой» могут хранить разные сеансы; приватный режим, очистка данных и окончание сессии потребуют нового входа.'));
     if(['ready','email-sent','email-confirm','awaiting-membership'].includes(av.phase))rememberCheck(value=>{void run(()=>onboarding.setRemember(value))()},av.remembered);
    }
    if(av.phase==='retry-auth')a.append(button('Проверить вход снова',run(()=>onboarding.retryAuth()),'btn primary'),button('Выйти',run(()=>onboarding.signOut())));
    if(['ready','email-sent'].includes(av.phase)){
     a.append(button('Войти через Google',run(()=>onboarding.signIn()),'btn'));
     const input=emailField('Ваша электронная почта');
     block.append(el('p','family-sync-note','Подойдёт любая доступная почта, не только Gmail. Ссылка одноразовая; проверьте папку «Спам». Повторная отправка возможна через минуту.'));
     const send=button('Отправить ссылку на почту',run(async()=>{if(!input.checkValidity()||!input.value.trim()){input.reportValidity();return}const value=input.value;emailDraft='';await onboarding.sendEmailLink(value)}),'btn primary');
     send.disabled=!input.value.trim()||!input.checkValidity();input.addEventListener('input',()=>{send.disabled=!input.value.trim()||!input.checkValidity()});a.append(send);
    }
    if(av.phase==='email-confirm'){
     if(av.pendingEmailMasked&&!otherEmail){
      block.append(el('p','family-sync-note','Адрес для этой попытки: '+av.pendingEmailMasked));
      a.append(button('Подтвердить вход по ссылке',run(()=>onboarding.confirmEmailLink(null,{usePending:true})),'btn primary'),button('Ввести другой адрес',()=>{otherEmail=true;emailDraft='';render()}));
     }else{
      const input=emailField('Почта, на которую пришла ссылка');
      const confirmLink=button('Подтвердить вход по ссылке',run(async()=>{if(!input.checkValidity()||!input.value.trim()){input.reportValidity();return}const value=input.value;emailDraft='';await onboarding.confirmEmailLink(value)}),'btn primary');
      confirmLink.disabled=!input.value.trim()||!input.checkValidity();input.addEventListener('input',()=>confirmLink.disabled=!input.value.trim()||!input.checkValidity());a.append(confirmLink);
     }
     a.append(button('Отменить и запросить новую ссылку',()=>{emailDraft='';otherEmail=false;onboarding.cancelEmail();render()}));
    }
    if(av.profile){
     block.append(el('p','family-sync-note','Учётная запись: '+av.profile.email+' · ID: '+av.profile.uid));
     a.append(button(ownCode?'Скрыть код подключения':'Показать мой код подключения',run(async()=>{ownCode=ownCode?null:await onboarding.ownConnectionCode()})));
     if(ownCode){const box=el('div','family-sync-preview'),code=el('input');code.type='text';code.className='family-sync-code-input';code.readOnly=true;code.value=ownCode;code.setAttribute('aria-label','Ваш код подключения');box.append(el('p','family-sync-note','Передайте этот код лично владельцу дневника. Сам код не предоставляет доступ.'),code,button('Копировать код',()=>{code.select();if(navigator.clipboard?.writeText)void navigator.clipboard.writeText(code.value).catch(()=>{})}));block.append(box)}
     if(av.dataEnabled)a.append(button('Проверить семейный доступ',run(attachController),'btn primary'));
     a.append(button('Выйти',run(()=>onboarding.signOut())));
    }
    block.append(a);if(av.busy||attaching)for(const b of block.querySelectorAll('button'))b.disabled=true;
   }
   card.append(block);host.replaceChildren(card);return;
  }
  const mainActions=actions();
  if(view.phase==='signed-out'||view.phase==='error'&&!view.role)mainActions.append(onboarding?(av?.profile?button('Проверить семейный доступ снова',run(async()=>{controller=null;await attachController()}),'btn primary'):button('Выбрать способ входа',()=>{controller=null;render()})):button('Войти через Google',run(()=>controller.connect({interactive:true}))));
  else if(view.role){
   if(!view.pending){
    mainActions.append(button('Сравнить записи',run(()=>{backupConfirmed=false;tabsConfirmed=false;return controller.prepare()}),'btn primary'))}
   mainActions.append(button('Выйти',run(async()=>{await controller.signOut();controller=null;ownCode=null;targetUid='';grantConfirmed=false;revokeConfirmed=false;retryConfirmed=false;retryBackup=false})))
  }
  if(view.role)card.append(el('p','family-sync-note',view.role==='owner'?'Семейный доступ подтверждён: владелец.':'Семейный доступ подтверждён: второй родитель.'));
  if(view.syncedRevision!==null)card.append(el('p','family-sync-note','Последняя подтверждённая версия: '+view.syncedRevision+'.'));
  card.append(mainActions);
  if(view.management){const m=view.management,sec=el('section','family-sync-preview');sec.append(el('h3','','Управление доступом'),el('p','family-sync-note','Только владелец может предоставить или отозвать доступ одного второго родителя. Получатель должен сам войти через Google или по ссылке на свою подтверждённую почту и лично передать вам свой код подключения. Нет публичного доступа к дневнику и поиска людей.'));if(m.error)sec.append(el('p','family-sync-warning',m.error));const refresh=button(m.loaded?'Обновить статус':'Проверить текущий доступ',run(()=>{grantConfirmed=false;revokeConfirmed=false;return controller.refreshManagement()}));sec.append(refresh);
   if(m.loaded&&!m.occupied){sec.append(el('p','family-sync-note','Сейчас доступ только у владельца.'));const field=el('label','family-sync-code-field'),input=el('input');input.type='text';input.className='family-sync-code-input';input.autocomplete='off';input.spellcheck=false;input.maxLength=128;input.value=targetUid;input.setAttribute('aria-label','Точный код второго родителя');field.append(el('span','','Точный код второго родителя'),input);sec.append(field);const l=el('label','family-sync-check'),c=el('input');c.type='checkbox';c.checked=grantConfirmed;l.append(c,el('span','','Проверил код и подтверждаю, что именно этот человек получит доступ к семейному дневнику, включая записи ребёнка.'));sec.append(l);const valid=()=>/^[A-Za-z0-9_-]{1,128}$/.test(targetUid)&&grantConfirmed,add=button('Предоставить доступ',run(async()=>{const code=targetUid;await controller.attachParent({targetUid:code,confirmed:grantConfirmed});grantConfirmed=false;targetUid=''}),'btn primary');input.addEventListener('input',()=>{targetUid=input.value;grantConfirmed=false;c.checked=false;add.disabled=!valid()});c.addEventListener('change',()=>{grantConfirmed=c.checked;add.disabled=!valid()});add.disabled=!valid();sec.append(add)
   }else if(m.loaded&&m.occupied){sec.append(el('p','family-sync-note','Второй родитель подключён · '+m.maskedMember));const l=el('label','family-sync-check'),c=el('input');c.type='checkbox';c.checked=revokeConfirmed;l.append(c,el('span','','Подтверждаю отключение доступа второго родителя. Уже скачанные или локальные копии на его устройстве не будут удалены.'));const revoke=button('Отозвать доступ',run(async()=>{await controller.revokeParent({confirmed:revokeConfirmed});revokeConfirmed=false}));c.addEventListener('change',()=>{revokeConfirmed=c.checked;revoke.disabled=!revokeConfirmed});revoke.disabled=!revokeConfirmed;sec.append(l,revoke)}card.append(sec)
  }
  if(view.pending){const section=el('div','family-sync-preview');section.append(el('h3','','Ожидающая отправка'));
   if(!view.pending.sameFamily)section.append(el('p','family-sync-warning','Доступ к этой ожидающей отправке не подтверждён. Она сохранена на устройстве, но не будет показана или повторена.'));
   else {section.append(el('p','family-sync-note','Повтор не создаёт дубликатов, а устаревшие локальные данные не отправляются.'));
    const a=actions(),retry=button('Повторить отправку',run(()=>controller.resumePending({tabsConfirmed:retryConfirmed,backupConfirmed:retryBackup})),'btn primary');retry.disabled=!retryConfirmed||!retryBackup;const check=el('label','family-sync-check'),rc=el('input');rc.type='checkbox';rc.checked=retryConfirmed;rc.addEventListener('change',()=>{retryConfirmed=rc.checked;retry.disabled=!retryConfirmed||!retryBackup});check.append(rc,el('span','','Закрыл остальные вкладки, включая старые версии, и сохранил актуальную резервную копию перед повтором.'));section.append(check);a.append(retry,button('Скачать ожидающую копию',run(async()=>{download(await controller.pendingBackup(),'ожидающая-семейная-копия.json');retryBackup=true})));section.append(a);
    const l=el('label','family-sync-check'),i=el('input');i.type='checkbox';i.checked=discardConfirmed;i.addEventListener('change',()=>{discardConfirmed=i.checked;cancel.disabled=!i.checked||view.busy});l.append(i,el('span','','Сохранил копию и хочу снять ожидающую отправку только с этого устройства.'));const cancel=button('Снять отправку',run(()=>controller.discardPending({confirmed:discardConfirmed,backupConfirmed:discardConfirmed})));cancel.disabled=!discardConfirmed;section.append(l,cancel)}
   card.append(section)
  }
  if(view.preview&&!view.pending){const p=view.preview,sec=el('div','family-sync-preview');sec.append(el('h3','','Что будет объединено'),el('p','family-sync-note','Закройте другие вкладки приложения до подтверждения. После переноса страница обновится, чтобы редакторы использовали новые записи; вход сохранится на личном устройстве, если браузер разрешает. При обнаружении изменений предварительный просмотр нужно обновить.'));
   const summary=el('div','family-sync-summary');for(const [k,v] of Object.entries(labels)){const row=el('div','family-sync-summary-row');row.append(el('strong','',v),el('span','','На этом устройстве: '+p.local[k]),el('span','','Общая версия: '+(p.remote?p.remote[k]:'ещё нет')));summary.append(row)}sec.append(summary);
   for(const c of p.conflicts){const box=el('article','family-sync-conflict');box.append(el('h4','','Различие: '+c.path.split('/')[0]),details('На этом устройстве',c.local),details('В общей версии',c.remote));const a=actions();a.append(button('Оставить локальную',()=>{controller.choose(c.path,'local');render()}),button('Оставить общую',()=>{controller.choose(c.path,'remote');render()}));box.append(a);sec.append(box)}
   if(p.reason)sec.append(el('p','family-sync-warning',p.reason));
   const a=actions();a.append(button('Скачать локальную копию',run(()=>download(controller.localBackup(),'резервная-локальная-v6.json'))));if(p.remote)a.append(button('Скачать общую копию',run(()=>download(controller.remoteBackup(),'резервная-общая-v6.json'))));sec.append(a);
   const tabs=el('label','family-sync-check'),tc=el('input');tc.type='checkbox';tc.checked=tabsConfirmed;tc.addEventListener('change',()=>{tabsConfirmed=tc.checked;confirm.disabled=!tabsConfirmed||!backupConfirmed||p.status!=='ready'||!p.backupGenerated||!!p.remote&&!p.remoteBackupGenerated||view.busy});tabs.append(tc,el('span','','Закрыл остальные вкладки приложения, включая открытые до обновления. На другом устройстве сохранили свои записи и копию.'));sec.append(tabs);
   const l=el('label','family-sync-check'),c=el('input');c.type='checkbox';c.checked=backupConfirmed;c.addEventListener('change',()=>{backupConfirmed=c.checked;confirm.disabled=!tabsConfirmed||!backupConfirmed||p.status!=='ready'||!p.backupGenerated||!!p.remote&&!p.remoteBackupGenerated||view.busy});l.append(c,el('span','','Файлы резервных копий сохранены; подтверждаю выбранное объединение.'));sec.append(l);
   const confirm=button('Применить и синхронизировать',run(()=>controller.confirm({backupConfirmed:backupConfirmed&&tabsConfirmed})),'btn primary');confirm.disabled=!tabsConfirmed||!backupConfirmed||p.status!=='ready'||!p.backupGenerated||!!p.remote&&!p.remoteBackupGenerated;sec.append(confirm);card.append(sec)
  }
  if(view.busy)for(const b of card.querySelectorAll('button'))b.disabled=true;
  host.replaceChildren(card);
 }
 render();
 // A previously opted-in session can recheck membership metadata once after reload.
 // Controller.connect() verifies only identity/membership; compare/merge remains explicit.
 if(onboarding?.view()?.autoRestore)void onboarding.restore().then(()=>{const v=onboarding.view();if(!arrivedByEmail&&v.profile&&v.phase==='awaiting-membership'&&v.remembered&&v.dataEnabled)return run(attachController)()}).catch(()=>{});
 return {render,emailCallback:arrivedByEmail}
}
