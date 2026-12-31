import {authOnboardingStatus,createProductionAuthOnboarding} from './family-auth-onboarding.mjs';
const phases={setup:'Вход доступен',loading:'Подготовка входа',ready:'Готово к входу',checking:'Проверяем вход','awaiting-membership':'Ожидает доступа'};
export function mountFamilyAuth(host,{onboarding=null}={}){
 if(!host)return {render(){}};
 const doc=host.ownerDocument,el=(tag,cls,text)=>{const x=doc.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=String(text);return x};
 const button=(label,fn)=>{const b=el('button','btn primary',label);b.type='button';b.addEventListener('click',fn);return b};
 if(!onboarding&&authOnboardingStatus().enabled)onboarding=createProductionAuthOnboarding({onChange:()=>render()});
 const run=fn=>async()=>{try{await fn()}finally{render()}};
 function render(){const av=onboarding?.view(),card=el('section','family-sync-card'),head=el('div','family-sync-title');head.append(el('div','family-sync-kicker','ДЛЯ ДВУХ РОДИТЕЛЕЙ'),el('h2','','Совместный дневник'),el('span','family-sync-status',av?phases[av.phase]||'Проверка':'Пока отключено'));card.append(head);
  card.append(el('p','family-sync-note',av?.reason||'Питание, введение продуктов, наблюдения, меню и семейные дела. Прежняя синхронизация сна остаётся отдельной.'));
  const block=el('div','family-sync-preview'),steps=el('ol','family-sync-steps');block.append(el('h3','','Как добавить второго родителя'),steps);for(const t of ['Каждый родитель входит отдельно своей подтверждённой учётной записью Google.','Владелец проекта проверит доступ именно двух родителей. Публичных приглашений и самостоятельной выдачи прав нет.','После подтверждения доступа понадобится сравнить дневники и сохранить резервные копии.'])steps.append(el('li','',t));
  block.append(el('p','family-sync-warning',av?'Сейчас доступен только вход: записи не отправляются и не загружаются. Для подключения дождитесь подтверждения владельца.':'Вход доступен только на проверенном адресе приложения. Записи не отправляются.'));
  if(av){const a=el('div','family-sync-actions');if(av.phase==='setup')a.append(button('Подготовить вход Google',run(()=>onboarding.prepare())));if(av.phase==='ready')a.append(button('Войти через Google',run(()=>onboarding.signIn())));if(av.profile){block.append(el('p','family-sync-note','Учётная запись: '+av.profile.email+' · ID: '+av.profile.uid));a.append(button('Выйти',run(()=>onboarding.signOut())))}block.append(a);if(av.busy)for(const b of block.querySelectorAll('button'))b.disabled=true}card.append(block);host.replaceChildren(card)
 }
 render();return {render}
}
