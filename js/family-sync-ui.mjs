import {hasPersonalWriteLock} from './personal-write-guard.mjs';
import {productionFamilyAdapterStatus} from './family-firestore-adapter.mjs';
import {authOnboardingStatus,createProductionAuthOnboarding} from './family-auth-onboarding.mjs';
import {createFamilySyncController,FAMILY_AUTO_KEY} from './family-sync-controller.mjs';
import {ANONYMOUS_PROVIDER} from './family-auth-claims.mjs';
import {parseInvitation,invitationURL} from './family-invite.mjs';
const PHASES={'blocked':'Пока отключено','signed-out':'Вход требуется','checking':'Проверяем доступ','signed-in':'Вход подтверждён','preview':'Предпросмотр объединения','synced':'Синхронизировано','pending':'Ожидает отправки','pending-other-family':'Отправка другой учётной записи','conflict':'Нужна сверка','error':'Не удалось завершить'};
const labels={foods:'Продукты',introduced:'Введено продуктов',meals:'Приёмы пищи',observations:'Наблюдения',introductions:'Ввод продуктов',favorites:'Избранное',shoppingWeeks:'Недели покупок',schedule:'Шаблоны питания',activities:'Семейные дела',sleepDays:'Сон: дни и текущий день'};
function download(payload,filename){const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
export function mountFamilySync(host,{controller=null,status=productionFamilyAdapterStatus(),onboarding=null,storage=globalThis.localStorage,invitationHandoff=globalThis.rezhimTakeInvitation?.(),onDataApplied=()=>globalThis.location?.reload()}={}){
 if(!host)return {render(){}};
 const doc=host.ownerDocument,el=(tag,cls,text)=>{const x=doc.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=String(text);return x};
 const button=(label,fn,cls='btn')=>{const b=el('button',cls,label);b.type='button';b.addEventListener('click',fn);return b};
 const actions=()=>el('div','family-sync-actions');
 if(!controller&&!onboarding&&authOnboardingStatus().enabled)onboarding=createProductionAuthOnboarding({onChange:v=>{if(!v.profile){if(controller)controller=null;ownCode=null;ownerInviteCode=null;inviteConfirmed=false;targetUid='';grantConfirmed=false;revokeConfirmed=false}render()}});
 const arrivedByEmail=!!onboarding?.view()?.emailCallback;
 const arrivedByInvite=!!invitationHandoff;
 let invitationCode=invitationHandoff?.kind==='valid'&&parseInvitation(invitationHandoff.code)?invitationHandoff.code:null,inviteLanding=arrivedByInvite;invitationHandoff=null;
 let ownCode=null,ownerInviteCode=null,inviteConfirmed=false,targetUid='',grantConfirmed=false,revokeConfirmed=false,rememberLogin=!!onboarding?.view()?.rememberPreferred,attaching=false,backupConfirmed=false,tabsConfirmed=false,discardConfirmed=false,retryConfirmed=false,retryBackup=false,localError='',emailDraft='',otherEmail=false,pairingDraft='',pairingInput=null,autoConsent=false,autoAttachAttempted=false;
 // Keep pasted bearer code only in this mounted form's transient memory. No localStorage, URL or logs.
 function clearPairingDraft(){pairingDraft='';if(pairingInput)pairingInput.value=''}
 function clearInvitation(){invitationCode=null;inviteLanding=false}
 const run=fn=>async()=>{localError='';try{await fn()}catch(err){localError=err?.code==='not-a-member'||err?.code==='permission-denied'?'Семейный доступ ещё не предоставлен. Вход подтверждён, записи не отправлены.':'Не удалось выполнить действие. Проверьте резервные копии и состояние доступа.'}render()};
 function autoPreferred(){try{return !!storage?.getItem(FAMILY_AUTO_KEY)}catch{return false}}
 function autoEditorReady(){try{const active=doc.activeElement;return globalThis.rezhimSleepAutoReady?.()===true&&globalThis.rezhimRoutineAutoReady?.()===true&&!['INPUT','SELECT','TEXTAREA'].includes(active?.tagName)&&doc.visibilityState!=='hidden'}catch{return false}}
 function maybeAutoAttach(){if(arrivedByInvite||arrivedByEmail||inviteLanding||autoAttachAttempted||controller||attaching||!autoPreferred()||!onboarding?.view()?.profile||onboarding.view().busy)return;autoAttachAttempted=true;void attachController().then(()=>{if(controller?.view().autoEnabled)void controller.autoSync()}).catch(()=>{})}
 async function attachController({freshInvite=false}={}){if(attaching)return;attaching=true;try{const a=await onboarding.connectFamily(),candidate=createFamilySyncController({adapter:a,storage,onChange:()=>render(),onDataApplied,sleepEnabled:true,sleepReady:()=>globalThis.rezhimSleepReady?.()===true,autoReady:autoEditorReady});controller=candidate;await candidate.connect();if(freshInvite&&candidate.view().autoEnabled)await candidate.setAuto(false);if(controller===candidate&&!candidate.view().role)controller=null;}finally{attaching=false;render()}}
 function details(title,value){const d=el('details','family-sync-version'),s=el('summary','',title),p=el('pre','family-sync-record');p.textContent=value===undefined?'Запись отсутствует':JSON.stringify(value,null,2);d.append(s,p);return d}
 function render(){
  // Safari may insert via Paste/autofill without an input event; capture the actual field before any rerender.
  if(pairingInput){pairingDraft=pairingInput.value;pairingInput=null}
  const av=onboarding?.view(),view=controller?controller.view():{phase:av?'signed-out':'blocked',reason:av?(av.reason||'Войдите своей учётной записью, затем проверьте доступ.'):status.reason,busy:!!av?.busy};
  const anonymousSession=av?.profile?.method===ANONYMOUS_PROVIDER;
  if(controller||av?.emailCallbackReady||av?.profile&&!anonymousSession)clearPairingDraft();
  if(controller||av?.emailCallbackReady)clearInvitation();
  const confirmExit=()=>!anonymousSession||(typeof globalThis.confirm==='function'&&globalThis.confirm('Если выйти, одноразовый код не сработает снова. Для нового входа потребуется новый код владельца. Локальные записи сохранятся. Выйти?'));
  if(controller&&!view.role){ownCode=null;ownerInviteCode=null;inviteConfirmed=false;targetUid='';grantConfirmed=false;revokeConfirmed=false;backupConfirmed=false;tabsConfirmed=false;discardConfirmed=false;retryConfirmed=false;retryBackup=false}
  if(!view.management||view.management.occupied||view.management.invite?.status!=='open'||view.management.invite?.expiresAt<=Date.now())ownerInviteCode=null;
  const card=el('section','family-sync-card'),head=el('div','family-sync-title');head.append(el('div','family-sync-kicker','ЛИЧНЫЙ ДОСТУП'),el('h2','', 'Совместный дневник'),el('span','family-sync-status',controller?PHASES[view.phase]||'Проверка':av?({setup:'Вход доступен',loading:'Подготовка входа',ready:'Готово к входу',checking:'Проверяем вход','awaiting-membership':'Ожидает доступа','retry-auth':'Проверка входа нужна','email-sent':'Ссылка отправлена','email-confirm':'Подтвердите вход'}[av.phase]||'Проверка'):PHASES[view.phase]||'Проверка'));card.append(head);
  card.append(el('p','family-sync-note',view.reason||'Локальные записи сохраняются. Общая версия обновляется после подтверждённой сверки.'),el('p','family-sync-note','Питание, введение продуктов, наблюдения, меню и семейные дела. Сон и питание объединяются с защитой архива. Старая синхронизация сна остаётся приостановленной.'));
  if(localError){const e=el('p','family-sync-warning',localError);e.setAttribute('role','alert');card.append(e)}
  if(!controller&&inviteLanding){
   const invite=el('div','family-sync-preview');invite.append(el('h3','','Вас пригласили в семейный дневник'));
   if(!invitationCode)invite.append(el('p','family-sync-warning','Ссылка неполная или недействительна. Попросите владельца отправить новую ссылку.'));
   else if(!av?.dataEnabled)invite.append(el('p','family-sync-warning','Безопасное подключение в этом браузере сейчас недоступно. Записи не перенесены.'));
   else if(av.profile&&!anonymousSession)invite.append(el('p','family-sync-warning','Здесь уже выполнен другой вход. Чтобы не менять его автоматически, закройте приглашение. При необходимости явно выйдите из учётной записи и откройте ссылку снова.'));
   else {
    invite.append(el('p','family-sync-note','Если это ваш личный телефон, нажмите кнопку: вы подтверждаете доступ к общему дневнику и запоминание входа на этом устройстве. Почта и пароль не нужны. Записи не будут объединены автоматически.'),el('p','family-sync-note','Открывайте дневник впоследствии в том же браузере. Safari и иконка на экране «Домой» могут хранить разные сеансы; если нужна иконка, вход может потребоваться отдельно. Ссылка действует около 10 минут и может быть использована только один раз.'));
    const accept=button('Подключить и запомнить этот телефон',run(async()=>{if(!invitationCode||onboarding.view().busy||attaching)return;const code=invitationCode;clearInvitation();clearPairingDraft();const current=onboarding.view();if(current.phase==='setup')await onboarding.prepare({remember:true});else if(!current.remembered)await onboarding.setRemember(true);const prepared=onboarding.view();if(!prepared.remembered||prepared.profile&&prepared.profile.method!==ANONYMOUS_PROVIDER){localError='Не удалось подтвердить отдельный постоянный вход. Приглашение не использовано. Откройте ссылку снова в нужном браузере.';return}const result=await onboarding.redeemInvitation(code);if(result.pairingConfirmed)await attachController({freshInvite:true})}),'btn primary');accept.disabled=!!av.busy||attaching||!['setup','ready','email-sent','awaiting-membership'].includes(av.phase);invite.append(accept);
   }
   const cancel=button('Закрыть приглашение',()=>{clearInvitation();render()});cancel.disabled=!!av?.busy||attaching;invite.append(cancel);card.append(invite);host.replaceChildren(card);return;
  }
  if(!controller){
   const block=el('div','family-sync-preview');
   block.append(el('h3','','Вход в личный дневник'),el('p','family-sync-note','Второй родитель может подключиться по коду без почты. Владелец входит через Google. Дневник переносится только после отдельного подтверждения.'));
   if(!av)block.append(el('p','family-sync-warning','Сейчас вход и приглашения недоступны: серверные настройки ещё проверяются. Данные не отправляются.'));
   else {
    block.append(el('p','family-sync-warning',av.dataEnabled?'Доступ и перенос записей — отдельные действия.':!hasPersonalWriteLock()?'Этот браузер не поддерживает безопасную блокировку синхронизации. Локальный дневник доступен; для совместного пользования откройте современный Safari или Chrome.':'Доступен только вход: записи не отправляются и не загружаются. Для доступа к семейному дневнику дождитесь подтверждения владельца.'));
    const a=actions();let updatePairingButton=()=>{};
    const rememberCheck=(on,checked)=>{const label=el('label','family-sync-check'),c=el('input');c.type='checkbox';c.checked=checked;c.disabled=av.busy;c.addEventListener('change',()=>on(c.checked));label.append(c,el('span','','Запомнить вход на этом личном устройстве'));block.append(label)};
    const emailField=caption=>{const label=el('label','family-sync-code-field'),input=el('input');input.type='email';input.className='family-sync-code-input';input.autocomplete='email';input.setAttribute('autocapitalize','none');input.spellcheck=false;input.maxLength=254;input.value=emailDraft;input.disabled=av.busy;input.setAttribute('aria-label',caption);input.addEventListener('input',()=>emailDraft=input.value);label.append(el('span','',caption),input);block.append(label);return input};
    if(av.phase==='setup'){
     rememberCheck(value=>{rememberLogin=value;updatePairingButton()},rememberLogin);
     if(av.emailCallbackReady)block.append(el('p','family-sync-note','Вы открыли ссылку для входа. На следующем шаге подтвердите свою почту.'));
     a.append(button('Подготовить вход',run(()=>onboarding.prepare({remember:rememberLogin})),'btn primary'));
    }
    if(av.persistenceNote){
     block.append(el('p','family-sync-note',av.persistenceNote),el('p','family-sync-note','Открывайте приложение в том же браузере, в котором вошли. Safari и приложение на экране «Домой» могут хранить разные сеансы; приватный режим, очистка данных и окончание сессии потребуют нового входа.'));
     if(['ready','email-sent','email-confirm','awaiting-membership'].includes(av.phase)&&(!anonymousSession||!av.remembered))rememberCheck(value=>{updatePairingButton();void run(()=>onboarding.setRemember(value))()},av.remembered);
    }
    if(av.phase==='retry-auth')a.append(button('Проверить вход снова',run(()=>onboarding.retryAuth()),'btn primary'),button('Выйти',run(()=>{if(confirmExit()){clearPairingDraft();return onboarding.signOut()}})));
    if(av.dataEnabled&&typeof onboarding.redeemInvitation==='function'&&((!av.emailCallbackReady&&['setup','ready','email-sent'].includes(av.phase)&&!av.profile)||anonymousSession&&av.phase==='awaiting-membership')){
     const pairing=el('div','family-sync-pairing'),field=el('label','family-sync-code-field'),input=el('input');pairing.append(el('h3','','Подключение без почты'),el('p','family-sync-note','Вставьте код владельца целиком в этом приложении, открытом с нужной иконки. Отметьте запоминание входа на личном телефоне. Код одноразовый.'));
     input.type='password';input.className='family-sync-code-input';input.autocomplete='off';input.setAttribute('autocapitalize','none');input.spellcheck=false;input.maxLength=300;input.setAttribute('aria-label','Одноразовый код подключения');input.disabled=av.busy;input.value=pairingDraft;pairingInput=input;
     const hint=el('p','family-sync-note','');hint.id='family-pairing-hint';hint.setAttribute('role','status');hint.setAttribute('aria-live','polite');input.setAttribute('aria-describedby',hint.id);
     field.append(el('span','','Одноразовый код подключения'),input);pairing.append(field);
     const connect=button('Подключить этот телефон по коду',async()=>{if(pairingInput!==input)return;const current=onboarding.view(),code=input.value.trim();updatePairingButton();if(current.busy||attaching)return;if(!parseInvitation(code)||!(current.phase==='setup'?rememberLogin:current.remembered)){if(!parseInvitation(code))input.focus();return}await run(async()=>{clearPairingDraft();if(current.phase==='setup')await onboarding.prepare({remember:true});if(!onboarding.view().remembered){localError='Постоянное хранение входа не подтверждено. Код не использован.';return}const result=await onboarding.redeemInvitation(code);if(result.pairingConfirmed)await attachController({freshInvite:true})})()},'btn primary');
     updatePairingButton=()=>{if(pairingInput!==input)return;pairingDraft=input.value;const code=pairingDraft.trim(),valid=!!parseInvitation(code),remember=av.phase==='setup'?rememberLogin:av.remembered;connect.disabled=av.busy||attaching;const message=av.busy?'Проверяем вход…':!code?'Вставьте одноразовый код целиком. Он начинается с V12:':!valid?(!code.startsWith('V12:')?'Нужен новый одноразовый код, начинающийся с V12:, а не старый ID. Попросите владельца скопировать приглашение.':'Код неполный или содержит лишние символы. Скопируйте его целиком у владельца.'):!remember?'Код принят. Отметьте «Запомнить вход на этом личном устройстве» — иначе код не используется.':'Код принят. Можно подключить этот телефон.';if(hint.textContent!==message)hint.textContent=message};
     updatePairingButton();for(const event of ['input','change','keyup','compositionend','blur','animationstart'])input.addEventListener(event,updatePairingButton);for(const event of ['paste','focus'])input.addEventListener(event,()=>{updatePairingButton();setTimeout(updatePairingButton,0)});
     // Keep validation below the button: a native change/blur before pointerup must not shift the click target.
     pairing.append(connect,hint);block.append(pairing);
    }
    if(['ready','email-sent'].includes(av.phase)){
     a.append(button('Войти через Google',run(()=>{clearPairingDraft();return onboarding.signIn()}),'btn'));
     const input=emailField('Ваша электронная почта');
     block.append(el('p','family-sync-note','Подойдёт любая доступная почта, не только Gmail. Ссылка одноразовая; проверьте папку «Спам». Повторная отправка возможна через минуту.'));
     const send=button('Отправить ссылку на почту',run(async()=>{if(!input.checkValidity()||!input.value.trim()){input.reportValidity();return}const value=input.value;emailDraft='';clearPairingDraft();await onboarding.sendEmailLink(value)}),'btn primary');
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
     block.append(el('p','family-sync-note',anonymousSession?'Подключение: этот телефон.':'Учётная запись: '+av.profile.email+' · ID: '+av.profile.uid));
     if(!anonymousSession)a.append(button(ownCode?'Скрыть код подключения':'Показать мой код подключения',run(async()=>{ownCode=ownCode?null:await onboarding.ownConnectionCode()})));
     if(ownCode&&!anonymousSession){const box=el('div','family-sync-preview'),code=el('input');code.type='text';code.className='family-sync-code-input';code.readOnly=true;code.value=ownCode;code.setAttribute('aria-label','Ваш код подключения');box.append(el('p','family-sync-note','Передайте этот код лично владельцу дневника. Сам код не предоставляет доступ.'),code,button('Копировать код',()=>{code.select();if(navigator.clipboard?.writeText)void navigator.clipboard.writeText(code.value).catch(()=>{})}));block.append(box)}
     if(av.dataEnabled)a.append(button('Проверить семейный доступ',run(attachController),'btn primary'));
     if(anonymousSession)block.append(el('p','family-sync-note','Этот вход связан с сохранённой сессией телефона. После выхода или очистки данных попросите владельца выдать новый код.'));
     a.append(button('Выйти',run(()=>{if(confirmExit()){clearPairingDraft();return onboarding.signOut()}})));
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
   mainActions.append(button('Выйти',run(async()=>{if(!confirmExit())return;clearPairingDraft();await controller.signOut();controller=null;ownCode=null;targetUid='';grantConfirmed=false;revokeConfirmed=false;retryConfirmed=false;retryBackup=false})))
  }
  if(view.role&&typeof controller.setAuto==='function'){const note=el('p','family-sync-note',view.autoEnabled?'Автоматическая сверка включена. Пока приложение открыто, проверка примерно раз в минуту; при конфликте или открытом редакторе потребуется ручная проверка.':'Автоматическая сверка выключена до первого подтверждённого объединения.');card.append(note);if(view.autoEnabled)card.append(button('Выключить автоматическую сверку',run(()=>controller.setAuto(false))));else if(view.syncedRevision!==null)card.append(button('Включить автоматическую сверку',run(()=>controller.setAuto(true,{confirmed:true}))));}
  if(view.role)card.append(el('p','family-sync-note',view.role==='owner'?'Семейный доступ подтверждён: владелец.':'Семейный доступ подтверждён: второй родитель.'));
  if(view.role==='member'&&anonymousSession)card.append(el('p','family-sync-note',av?.remembered?'Вход сохранён на этом телефоне.':'Вход действует до закрытия страницы; постоянное хранение не подтверждено.'),el('p','family-sync-note','После выхода или очистки данных потребуется новый код владельца.'));
  if(view.syncedRevision!==null)card.append(el('p','family-sync-note','Последняя подтверждённая версия: '+view.syncedRevision+'.'));
  card.append(mainActions);
  if(view.management){
   const m=view.management,sec=el('section','family-sync-preview');
   sec.append(el('h3','','Управление доступом'),el('p','family-sync-note','Только владелец может предоставить или отозвать доступ одного второго родителя. Одноразовый код передавайте лично; посторонним дневник недоступен.'));
   if(m.error)sec.append(el('p','family-sync-warning',m.error));
   const refresh=button(m.loaded?'Обновить статус':'Проверить текущий доступ',run(()=>{grantConfirmed=false;revokeConfirmed=false;inviteConfirmed=false;ownerInviteCode=null;return controller.refreshManagement()}));sec.append(refresh);
   if(m.loaded&&!m.occupied){
    sec.append(el('p','family-sync-note','Сейчас доступ только у владельца.'));
    if(m.invitesEnabled&&m.invite){
     const inviteSection=el('div','family-sync-preview'),live=m.invite.status==='open'&&m.invite.expiresAt>Date.now();
     inviteSection.append(el('h4','','Пригласить по личной ссылке'),el('p','family-sync-note','Ссылка действует около 10 минут и может подключить только один телефон. Новое приглашение отменяет предыдущее.'));
     if(live)inviteSection.append(el('p','family-sync-note','Приглашение действует до '+new Date(m.invite.expiresAt).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})+'. Если код уже создан, но не виден, можно создать новый.'));
     else if(m.invite.status!=='none')inviteSection.append(el('p','family-sync-note','Старое приглашение больше не действует.'));
     const label=el('label','family-sync-check'),check=el('input');check.type='checkbox';check.checked=inviteConfirmed;label.append(check,el('span','','Подтверждаю передачу личной ссылки только второму родителю; этот телефон получит доступ к записям ребёнка.'));inviteSection.append(label);
     const create=button(live?'Создать новую ссылку':'Пригласить жену',run(async()=>{ownerInviteCode=null;const result=await controller.issueInvite({confirmed:inviteConfirmed});inviteConfirmed=false;ownerInviteCode=result.code||null}),'btn primary');create.disabled=!inviteConfirmed;check.addEventListener('change',()=>{inviteConfirmed=check.checked;create.disabled=!inviteConfirmed});inviteSection.append(create);
     if(live)inviteSection.append(button('Отменить код',run(async()=>{ownerInviteCode=null;inviteConfirmed=false;await controller.cancelInvite({confirmed:true})})));
     if(live&&ownerInviteCode){const shareNote=el('p','family-sync-note','');shareNote.setAttribute('role','status');const shareLink=()=>ownerInviteCode&&m.invite.expiresAt>Date.now()?invitationURL(ownerInviteCode):null;const linkField=el('input');linkField.type='text';linkField.className='family-sync-code-input';linkField.readOnly=true;linkField.autocomplete='off';linkField.value=invitationURL(ownerInviteCode);linkField.setAttribute('aria-label','Личная ссылка приглашения');const copyLink=button('Скопировать ссылку',async()=>{const url=shareLink();if(!url){ownerInviteCode=null;render();return}linkField.select();try{await navigator.clipboard.writeText(url);shareNote.textContent='Ссылка скопирована. Отправьте её жене лично.'}catch{shareNote.textContent='Не удалось скопировать автоматически. Удерживайте поле ссылки и выберите «Копировать».'}});const share=button('Поделиться ссылкой',async()=>{const url=shareLink();if(!url){ownerInviteCode=null;render();return}try{if(typeof navigator.share!=='function')return await copyLink.click();await navigator.share({title:'Семейный дневник',url});shareNote.textContent='Приглашение готово к отправке. Проверьте получателя.'}catch(e){if(e?.name!=='AbortError')shareNote.textContent='Не удалось открыть меню отправки. Скопируйте ссылку.'}},'btn primary');inviteSection.append(el('p','family-sync-note','Отправьте личную ссылку жене. Ей достаточно открыть её и подтвердить вход на своём телефоне.'),share,linkField,copyLink,shareNote);const field=el('input');field.type='text';field.className='family-sync-code-input';field.readOnly=true;field.autocomplete='off';field.value=ownerInviteCode;field.setAttribute('aria-label','Ваш одноразовый код приглашения');const copyNote=el('p','family-sync-note','');copyNote.setAttribute('role','status');const copy=button('Копировать код',async()=>{if(m.invite.expiresAt<=Date.now()){ownerInviteCode=null;render();return}field.select();try{if(!navigator.clipboard?.writeText)throw Error('clipboard');await navigator.clipboard.writeText(field.value);copy.textContent='Код скопирован';copyNote.textContent='Передайте код лично второму родителю.'}catch{copyNote.textContent='Не удалось скопировать автоматически. Нажмите и удерживайте код, затем выберите «Копировать».'}});inviteSection.append(el('p','family-sync-note','Скопируйте этот код и отправьте жене лично. Он не сохраняется в браузере после закрытия или обновления.'),field,copy,copyNote)}
     sec.append(inviteSection);
    }
    if(!m.invitesEnabled||m.invite&&!(m.invite.status==='open'&&m.invite.expiresAt>Date.now())){
     const legacy=el('details','family-sync-version'),summary=el('summary','','Другой способ: Google или почта');legacy.open=!m.invitesEnabled;legacy.append(summary,el('p','family-sync-note','Второй родитель входит своей подтверждённой учётной записью, затем лично передаёт вам свой код подключения.'));
     const field=el('label','family-sync-code-field'),input=el('input');input.type='text';input.className='family-sync-code-input';input.autocomplete='off';input.spellcheck=false;input.maxLength=128;input.value=targetUid;input.setAttribute('aria-label','Точный код второго родителя');field.append(el('span','','Точный код второго родителя'),input);legacy.append(field);
     const label=el('label','family-sync-check'),check=el('input');check.type='checkbox';check.checked=grantConfirmed;label.append(check,el('span','','Проверил код и подтверждаю, что именно этот человек получит доступ к семейному дневнику, включая записи ребёнка.'));legacy.append(label);
     const valid=()=>/^[A-Za-z0-9_-]{1,128}$/.test(targetUid)&&grantConfirmed,add=button('Предоставить доступ',run(async()=>{const code=targetUid;await controller.attachParent({targetUid:code,confirmed:grantConfirmed});grantConfirmed=false;targetUid=''}),'btn primary');input.addEventListener('input',()=>{targetUid=input.value;grantConfirmed=false;check.checked=false;add.disabled=!valid()});check.addEventListener('change',()=>{grantConfirmed=check.checked;add.disabled=!valid()});add.disabled=!valid();legacy.append(add);sec.append(legacy)
    }
   }else if(m.loaded&&m.occupied){
    sec.append(el('p','family-sync-note','Второй родитель подключён · '+m.maskedMember),el('p','family-sync-note','Если старый телефон потерял вход или нужно подключить другой, сначала явно отзовите прежний доступ, затем создайте новый код.'));
    const l=el('label','family-sync-check'),c=el('input');c.type='checkbox';c.checked=revokeConfirmed;l.append(c,el('span','','Подтверждаю отключение доступа второго родителя. Уже скачанные или локальные копии на его устройстве не будут удалены.'));const revoke=button('Отозвать доступ',run(async()=>{ownerInviteCode=null;await controller.revokeParent({confirmed:revokeConfirmed});revokeConfirmed=false}));c.addEventListener('change',()=>{revokeConfirmed=c.checked;revoke.disabled=!revokeConfirmed});revoke.disabled=!revokeConfirmed;sec.append(l,revoke)
   }
   card.append(sec)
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
   for(const c of p.conflicts){const box=el('article','family-sync-conflict');box.append(el('h4','','Различие: '+c.path.split('/')[0]),details('На этом устройстве',c.local),details('В общей версии',c.remote));if(c.unresolvedSleep)box.append(el('p','family-sync-warning',c.reason+' Скачайте обе резервные копии; автоматическая замена не предлагается.'));const a=actions();if(!c.unresolvedSleep)a.append(button('Оставить локальную',()=>{controller.choose(c.path,'local');render()}),button('Оставить общую',()=>{controller.choose(c.path,'remote');render()}));box.append(a);sec.append(box)}
   if(p.reason)sec.append(el('p','family-sync-warning',p.reason));
   const a=actions();a.append(button('Скачать локальную копию',run(()=>download(controller.localBackup(),'резервная-локальная-v6.json'))));if(p.remote)a.append(button('Скачать общую копию',run(()=>download(controller.remoteBackup(),'резервная-общая-v6.json'))));sec.append(a);
   const tabs=el('label','family-sync-check'),tc=el('input');tc.type='checkbox';tc.checked=tabsConfirmed;tc.addEventListener('change',()=>{tabsConfirmed=tc.checked;confirm.disabled=!tabsConfirmed||!backupConfirmed||p.status!=='ready'||!p.backupGenerated||!!p.remote&&!p.remoteBackupGenerated||view.busy});tabs.append(tc,el('span','','Закрыл остальные вкладки приложения, включая открытые до обновления. На другом устройстве сохранили свои записи и копию.'));sec.append(tabs);
   const l=el('label','family-sync-check'),c=el('input');c.type='checkbox';c.checked=backupConfirmed;c.addEventListener('change',()=>{backupConfirmed=c.checked;confirm.disabled=!tabsConfirmed||!backupConfirmed||p.status!=='ready'||!p.backupGenerated||!!p.remote&&!p.remoteBackupGenerated||view.busy});l.append(c,el('span','','Файлы резервных копий сохранены; подтверждаю выбранное объединение.'));sec.append(l);
   const autoLabel=el('label','family-sync-check'),ac=el('input');ac.type='checkbox';ac.checked=autoConsent;ac.addEventListener('change',()=>autoConsent=ac.checked);autoLabel.append(ac,el('span','','Включить автоматическую синхронизацию после объединения: последующие сохранённые записи сна и питания будут сверяться автоматически. При конфликте запись не перезаписывается.'));sec.append(autoLabel);
   const confirm=button('Применить и синхронизировать',run(()=>controller.confirm({backupConfirmed:backupConfirmed&&tabsConfirmed,enableAuto:autoConsent})),'btn primary');confirm.disabled=!tabsConfirmed||!backupConfirmed||p.status!=='ready'||!p.backupGenerated||!!p.remote&&!p.remoteBackupGenerated;sec.append(confirm);card.append(sec)
  }
  if(view.busy)for(const b of card.querySelectorAll('button'))b.disabled=true;
  host.replaceChildren(card);
 }
 render();
 if(typeof window!=='undefined'&&window===globalThis){let lastAuto=0;const kick=()=>{const v=controller?.view();if(doc.visibilityState==='hidden'||!v?.autoEnabled||v.busy||!['signed-in','synced'].includes(v.phase)||Date.now()-lastAuto<15000)return;lastAuto=Date.now();void controller.autoSync()};setInterval(kick,60000);window.addEventListener('focus',kick);doc.addEventListener('visibilitychange',kick);window.addEventListener('storage',e=>{if(e.key?.startsWith('rezhim-')&&e.key!==FAMILY_AUTO_KEY)kick()});maybeAutoAttach()}
 // A previously opted-in session can recheck membership metadata once after reload.
 // Controller.connect() verifies only identity/membership; compare/merge remains explicit.
 if(onboarding?.view()?.autoRestore)void onboarding.restore().then(()=>{const v=onboarding.view();if(!arrivedByEmail&&!arrivedByInvite&&v.profile&&v.phase==='awaiting-membership'&&v.remembered&&v.dataEnabled)return run(async()=>{await attachController();if(controller?.view().autoEnabled)await controller.autoSync()})()}).catch(()=>{});
 return {render,emailCallback:arrivedByEmail,invitationCallback:arrivedByInvite}
}
