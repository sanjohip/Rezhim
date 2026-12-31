// Firebase ID token claims are re-fetched by callers; this helper does not grant family membership.
export const EMAIL_PROVIDER='password'; // Firebase Email Link sign-in is represented as password provider.
export const GOOGLE_PROVIDER='google.com';
export const ANONYMOUS_PROVIDER='anonymous';
export const validFamilyUid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
export const validEmail=x=>typeof x==='string'&&x.length<=254&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(x);
export function verifiedFamilyProvider(claims,uid,projectId){
 if(!validFamilyUid(uid)||claims?.sub!==uid||claims?.aud!==projectId||claims?.iss!=='https://securetoken.google.com/'+projectId)return null;
 const provider=claims?.firebase?.sign_in_provider;
 if(provider===ANONYMOUS_PROVIDER)return provider;
 if(claims?.email_verified!==true)return null;
 if(provider===GOOGLE_PROVIDER)return provider;
 if(provider===EMAIL_PROVIDER&&validEmail(claims.email))return provider;
 return null;
}
