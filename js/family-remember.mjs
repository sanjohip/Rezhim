// Local consent marker only: no user identifier, token, email or credentials.
// Firebase itself manages authentication in its documented IndexedDB persistence.
const KEY='rezhim-family-remember-login-v1',DB='rezhim-family-consent-v1',STORE='preference',ROW='remember-login';
function localValue(storage){try{const v=storage?.getItem(KEY);return v==='yes'||v==='no'?v:null}catch{return null}}
function writeLocal(storage,value){try{if(value===null)storage?.removeItem(KEY);else storage?.setItem(KEY,value);return localValue(storage)===value}catch{return false}}
// Bound a consent request; abort an active transaction on deadline, and a
// late open never executes a write. No authentication data in this database.
function access(indexedDB,write,timeoutMs){
 if(typeof indexedDB?.open!=='function')return Promise.resolve({available:false,value:null});
 return new Promise(resolve=>{
  let db=null,tx=null,done=false,timer;
  const finish=result=>{if(done)return;done=true;clearTimeout(timer);try{db?.close()}catch{}resolve(result)};
  timer=setTimeout(()=>{if(done)return;try{tx?.abort()}catch{}finish({available:false,value:null})},timeoutMs);
  try{
   const req=indexedDB.open(DB,1);
   req.onupgradeneeded=()=>{if(done){try{req.transaction?.abort()}catch{}return}if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE)};
   req.onerror=req.onblocked=()=>finish({available:false,value:null});
   req.onsuccess=()=>{
    if(done){try{req.result.close()}catch{}return}
    db=req.result;try{tx=db.transaction(STORE,write===undefined?'readonly':'readwrite');const store=tx.objectStore(STORE);let value=null;
     tx.onabort=tx.onerror=()=>finish({available:false,value:null});
     tx.oncomplete=()=>finish({available:true,value});
     if(write===undefined){const get=store.get(ROW);get.onsuccess=()=>{value=get.result==='yes'||get.result==='no'?get.result:null}}
     else{if(write===null)store.delete(ROW);else store.put(write,ROW);value=write}
    }catch{finish({available:false,value:null})}
   }
  }catch{finish({available:false,value:null})}
 });
}
export function createRememberPreference(storage,{indexedDB=globalThis.indexedDB,timeoutMs=2500,accessConsent=access}={}){
 let known=localValue(storage),generation=0;
 const readIdb=()=>accessConsent(indexedDB,undefined,timeoutMs);
 const putIdb=v=>accessConsent(indexedDB,v,timeoutMs);
 return {
  enabled:()=>known==='yes',
  async load(){
   const seq=++generation,local=localValue(storage),other=await readIdb();
   if(seq!==generation)return known==='yes';
   // Explicit opt-out in either store wins over a surviving older opt-in.
   known=local==='no'||other.value==='no'?'no':local==='yes'||other.value==='yes'?'yes':null;
   return known==='yes';
  },
  async set(value,{explicit=true}={}){
   const seq=++generation,mark=value?'yes':explicit?'no':null;
   known=mark;const localOk=writeLocal(storage,mark),other=await putIdb(mark);
   if(seq!==generation)return false;
   // Read-back the persisted result. A previous explicit no may still remain
   // in the inaccessible store; do not claim new opt-in if either known no.
   const check=await readIdb(),local=localValue(storage);
   if(seq!==generation)return false;
   if(value){known=local==='no'||check.value==='no'?'no':local==='yes'||check.value==='yes'?'yes':null;return known==='yes'&&(localOk||other.available)}
   known='no';return localOk||other.available;
  }
 };
}
