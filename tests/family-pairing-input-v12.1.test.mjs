import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mountFamilySync} from '../js/family-sync-ui.mjs';
const CODE='V12:synthetic_family_000000000001:0123456789abcdef0123456789abcdef';
const LABEL='Одноразовый код подключения',BUTTON='Подключить этот телефон по коду';
class Node {
 constructor(tag,doc){this.tagName=tag.toUpperCase();this.ownerDocument=doc;this.children=[];this.events=new Map();this.attributes=new Map();this.textContent='';this.value='';this.checked=false;this.disabled=false;this.focused=false}
 append(...nodes){this.children.push(...nodes)}
 replaceChildren(...nodes){this.children=[...nodes]}
 get lastChild(){return this.children.at(-1)}
 setAttribute(k,v){this.attributes.set(k,String(v))}
 getAttribute(k){return this.attributes.get(k)||null}
 addEventListener(name,fn){const xs=this.events.get(name)||[];xs.push(fn);this.events.set(name,xs)}
 querySelectorAll(selector){const tag=selector.toUpperCase();return this.children.flatMap(n=>n instanceof Node?[...(n.tagName===tag?[n]:[]),...n.querySelectorAll(selector)]:[])}
 focus(){this.focused=true}
 async dispatch(name){if(name==='click'&&this.disabled)return;for(const fn of this.events.get(name)||[])await fn({target:this})}
}
function make({ready=false,remembered=false}={}){const doc={createElement(tag){return new Node(tag,this)}};const host=doc.createElement('main');let mounted;const state={phase:ready?'ready':'setup',reason:'',busy:false,dataEnabled:true,profile:null,remembered,persistenceNote:ready?'Вход доступен.':'',autoRestore:false,rememberPreferred:false,emailCallback:false,emailCallbackReady:false};const calls=[],m=new Map([['rezhim-malysha-v1','synthetic sleep archive raw']]);
 const onboarding={view:()=>({...state}),prepare:async({remember})=>{calls.push(['prepare',remember]);state.busy=true;state.phase='loading';mounted.render();state.busy=false;state.phase='ready';state.remembered=remember;state.persistenceNote='Вход доступен.';mounted.render()},setRemember:async value=>{calls.push(['remember',value]);state.busy=true;mounted.render();await Promise.resolve();state.remembered=value;state.busy=false;mounted.render()},redeemInvitation:async code=>{calls.push(['redeem',code]);state.busy=true;state.phase='checking';mounted.render();state.busy=false;state.phase='ready';mounted.render();return {pairingConfirmed:false}},signIn:async()=>{calls.push(['google']);mounted.render()},signOut:async()=>{calls.push(['logout']);mounted.render()}};
 mounted=mountFamilySync(host,{onboarding,status:{enabled:true,reason:''},storage:{getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}});
 function find(pred,n=host){if(pred(n))return n;for(const c of n.children||[]){if(c instanceof Node){const hit=find(pred,c);if(hit)return hit}}return undefined}
 const input=()=>find(n=>n.getAttribute('aria-label')===LABEL),button=()=>find(n=>n.tagName==='BUTTON'&&n.textContent===BUTTON),checkbox=()=>find(n=>n.tagName==='INPUT'&&n.type==='checkbox'),hint=()=>find(n=>n.id==='family-pairing-hint');
 const check=async(value=true)=>{const box=checkbox();box.checked=value;await box.dispatch('change')};
 return {host,state,mounted,calls,m,input,button,checkbox,hint,check,find};
}
const redeemed=f=>f.calls.filter(x=>x[0]==='redeem');
const assertPrivate=f=>{assert.equal(f.m.get('rezhim-malysha-v1'),'synthetic sleep archive raw');assert(!JSON.stringify([...f.m.entries()]).includes(CODE))};
test('setup paste then remember, or remember then silent paste, always reads actual field and redeems once',async()=>{for(const pasteFirst of [true,false]){const f=make();if(pasteFirst)f.input().value=CODE;await f.check();if(!pasteFirst)f.input().value=CODE;assert.equal(f.button().disabled,false);await f.button().dispatch('click');assert.deepEqual(f.calls,[['prepare',true],['redeem',CODE]]);assert.equal(f.input().value,'');assertPrivate(f)}});
test('prepared login paste survives ready-phase remember async rerenders, even without insertion event',async()=>{const f=make({ready:true});f.input().value=CODE;await f.check();assert.equal(f.input().value,CODE);assert.equal(f.button().disabled,false);await f.button().dispatch('click');assert.deepEqual(f.calls,[['remember',true],['redeem',CODE]]);assert.equal(f.input().value,'');assertPrivate(f)});
test('invalid/legacy code and unchecked remember clickable with specific hint but never prepare or redeem',async()=>{const f=make();f.input().value='syntheticOldUID';assert.equal(f.button().disabled,false);await f.button().dispatch('click');assert.match(f.hint().textContent,/старый ID/);assert.equal(f.calls.length,0);f.input().value='V12:not-valid';await f.button().dispatch('click');assert.match(f.hint().textContent,/неполный/);assert.equal(f.calls.length,0);f.input().value=CODE;await f.button().dispatch('click');assert.match(f.hint().textContent,/Отметьте/);assert.equal(f.input().value,CODE);assert.equal(f.calls.length,0);assertPrivate(f)});
test('change-only event updates validation below stable click target; paste default-action value read on later timer; trim surrounding whitespace only',async()=>{const f=make({ready:true,remembered:true});const pairing=f.find(n=>n.className==='family-sync-pairing');assert(pairing.children.indexOf(f.button())<pairing.children.indexOf(f.hint()),'hint must stay below physical button target');f.input().value=CODE;await f.input().dispatch('change');assert.match(f.hint().textContent,/Можно подключить/);f.input().value='';await f.input().dispatch('input');await f.input().dispatch('paste');f.input().value='\u00a0'+CODE+'\n ';await new Promise(r=>setTimeout(r,10));assert.match(f.hint().textContent,/Можно подключить/);await f.button().dispatch('click');assert.deepEqual(redeemed(f),[['redeem',CODE]]);assertPrivate(f)});
test('alternate Google entry clears volatile code draft; busy disables submit',async()=>{const f=make({ready:true,remembered:true});f.input().value=CODE;await f.input().dispatch('input');const google=f.find(n=>n.tagName==='BUTTON'&&n.textContent==='Войти через Google');await google.dispatch('click');assert.equal(f.input().value,'');assert.deepEqual(f.calls,[['google']]);f.state.busy=true;f.mounted.render();assert.equal(f.button().disabled,true);await f.button().dispatch('click');assert.equal(redeemed(f).length,0);assertPrivate(f)});
