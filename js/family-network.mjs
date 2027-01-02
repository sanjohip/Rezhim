// Bound only operations without application-state side effects, or a separately
// tracked idempotent CAS. Late promises are observed; no unhandled rejection.
export const stageError=(code,stage)=>Object.assign(Error(code),{code,stage});
export const errorCode=e=>String(e?.code||'').replace(/^firestore\//,'');
const transientCodes=new Set(['unavailable','deadline-exceeded','network-request-failed','auth/network-request-failed','resource-exhausted','auth/too-many-requests','aborted','cancelled','internal','unknown','sync-timeout','lock-timeout','commit-pending','local-storage-quota','server-unconfirmed']);
export const isTransientSyncError=e=>transientCodes.has(errorCode(e))||e?.name==='QuotaExceededError';
export const isOfflineSyncError=e=>['unavailable','network-request-failed','auth/network-request-failed'].includes(errorCode(e));
export const retryDelay=(attempt=1)=>Math.min(60000,1000*2**Math.min(6,Math.max(0,attempt-1)));
export function waitStage(operation,stage,ms=12000){
 let timer;
 const task=Promise.resolve().then(operation).catch(e=>{if(stage==='sdk-load'&&e?.name==='TypeError')throw stageError('network-request-failed',stage);throw e});
 return Promise.race([task,new Promise((_,reject)=>{timer=setTimeout(()=>reject(stageError('sync-timeout',stage)),ms)})]).finally(()=>clearTimeout(timer));
}
export async function acquirePersonalLock(name,fn,{timeoutMs=8000,locks=globalThis.navigator?.locks}={}){
 if(typeof locks?.request!=='function')throw stageError('lock-unavailable','lock');
 if(typeof AbortController!=='function')throw stageError('lock-unavailable','lock');
 const ac=new AbortController();let acquired=false;const timer=setTimeout(()=>ac.abort(),timeoutMs);
 try{return await locks.request(name,{mode:'exclusive',signal:ac.signal},()=>{acquired=true;clearTimeout(timer);return fn()})}
 catch(e){if(!acquired&&ac.signal.aborted)throw stageError('lock-timeout','lock');throw e}
 finally{clearTimeout(timer)}
}
