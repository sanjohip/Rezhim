import test from 'node:test';
import assert from 'node:assert/strict';
import {formatInvitation,invitationURL,parseInvitationURL} from '../js/family-invite.mjs';
const code=formatInvitation('synthetic-family-123456789','0123456789abcdef0123456789abcdef');
const url=invitationURL(code);
test('exact standalone pasted URL accepted without navigation or alternate token path',()=>{assert.equal(parseInvitationURL(url),code);assert.equal(parseInvitationURL('  '+url+'\n'),code);for(const wrong of [code,url.replace('https:','http:'),url.replace('sanjohip.github.io','sanjohip.github.io.evil.test'),url.replace('/Rezhim/','/Other/'),url.replace('#invite=','?x=1#invite='),url+'#x',url+'?x=1',url.replace('V12:','V16:'),url.replace(':0123',':x123'),url+'\nfoo'])assert.equal(parseInvitationURL(wrong),null)});
