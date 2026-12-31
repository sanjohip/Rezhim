// Private bearer invitation; no local storage, telemetry or persistent UI view model contains the code.
// A code reveals only an opaque family ID plus 128-bit random secret. Firestore rules deny reads.
export const INVITE_TTL_MS=10*60*1000;
export const inviteSecretOk=s=>typeof s==='string'&&/^[a-f0-9]{32}$/.test(s);
export function parseInvitation(value){if(typeof value!=='string'||value.length>150)return null;const m=value.trim().match(/^V12:([A-Za-z0-9_-]{20,100}):([a-f0-9]{32})$/);return m?{familyId:m[1],secret:m[2]}:null}
export function formatInvitation(familyId,secret){const code='V12:'+familyId+':'+secret;if(!parseInvitation(code))throw Object.assign(Error('invalid-invite'),{code:'invalid-invite'});return code}
export function generateInvitationSecret(){if(typeof globalThis.crypto?.getRandomValues!=='function')throw Object.assign(Error('crypto-unavailable'),{code:'crypto-unavailable'});const bytes=new Uint8Array(16);globalThis.crypto.getRandomValues(bytes);return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')}

export const INVITATION_BASE='https://sanjohip.github.io/Rezhim/';
export function invitationURL(code){if(!parseAnyInvitation(code)||code!==code.trim())throw Object.assign(Error('invalid-invite'),{code:'invalid-invite'});return INVITATION_BASE+'#invite='+code}

// Accept a pasted complete private link; never navigate to it or expose it in history.
export function parseOwnerDeviceInvitation(value){if(typeof value!=='string'||value.length>150)return null;const m=value.trim().match(/^V15:([A-Za-z0-9_-]{20,100}):([a-f0-9]{32})$/);return m?{familyId:m[1],secret:m[2]}:null}
export function formatOwnerDeviceInvitation(familyId,secret){const code='V15:'+familyId+':'+secret;if(!parseOwnerDeviceInvitation(code))throw Object.assign(Error('invalid-invite'),{code:'invalid-invite'});return code}
export function parseAnyInvitation(value){return parseInvitation(value)||parseOwnerDeviceInvitation(value)}
export function parseInvitationURL(value){if(typeof value!=='string'||value.length>300)return null;const t=value.trim(),prefix=INVITATION_BASE+'#invite=';if(!t.startsWith(prefix))return null;const code=t.slice(prefix.length);return parseAnyInvitation(code)&&code===code.trim()?code:null}
