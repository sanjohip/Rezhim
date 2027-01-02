import {waitStage} from './family-network.mjs?v=22';
import {hasPersonalWriteLock} from './personal-write-guard.mjs';
// Separate data activation gate. Keep off until administrator confirms the two members and rules.
import {createProductionFirestoreAdapter,productionFamilyAdapterStatus} from './family-firestore-adapter.mjs?v=22';
export const DATA_GATE=Object.freeze({enabled:true,origin:'https://sanjohip.github.io',path:'/Rezhim/',projectId:'rezhim-fb679'});
const fail=code=>Object.assign(Error(code),{code});
function matches(g,location){return g?.enabled===true&&location?.origin===g.origin&&(location.pathname===g.path||location.pathname===g.path+'index.html')}
export function familyActivationAvailable(location=globalThis.location){return hasPersonalWriteLock()&&matches(DATA_GATE,location)&&productionFamilyAdapterStatus().enabled===true}
async function loadOfficialFirestore(){return import('https://www.gstatic.com/firebasejs/13.0.0/firebase-firestore.js')}
export function productionFamilyActivation({auth,app,authSdk,projectId}={}){if(!familyActivationAvailable()||projectId!==DATA_GATE.projectId)throw fail('production-unverified');return make({auth,app,authSdk,projectId,loadFirestore:loadOfficialFirestore,createAdapter:createProductionFirestoreAdapter})}
export function familyActivationFixture({syntheticOnly=false,gate,location,...options}={}){if(!syntheticOnly||!matches(gate,location)||gate.projectId!==options.projectId)throw fail('synthetic-only');return make(options)}
function make({auth,app,authSdk,projectId,loadFirestore,createAdapter}){let db=null,adapter=null;return async function connect({inviteCode=null}={}){const uid=auth.currentUser?.uid;if(!uid)throw fail('sign-in-required');if(!adapter){const sdk=await waitStage(loadFirestore,'sdk-load',12000);if(auth.currentUser?.uid!==uid)throw fail('account-changed');if(!db)db=sdk.initializeFirestore(app,{localCache:sdk.memoryLocalCache()});adapter=createAdapter({sdk:{...sdk,...authSdk},auth,db,projectId})}if(inviteCode!==null){if(typeof adapter.redeemInvite!=='function')throw fail('invite-unverified');await adapter.redeemInvite(inviteCode)}const identity=await adapter.verifiedIdentity();if(auth.currentUser?.uid!==uid||identity.uid!==uid)throw fail('account-changed');return adapter}}
