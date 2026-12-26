import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash,webcrypto} from 'node:crypto';
import {adminContent} from '../site/admin.mjs';
import {mountAdminEntry} from '../site/admin-route.mjs';
import {checkAdminCode} from '../site/midas-admin.mjs';
import {buildOwnerMailboxAdapters} from '../site/midas-owner-wiring.mjs';
import {pairingRequestCode,prototypePairOwner,channelPrefix,PairingAccessError} from '../site/owner-pairing-prototype.mjs';

const NONCE='0123456789abcdef'.repeat(4);
const ORIGIN='https://www.midasapp.ai';
const META=ORIGIN+'/api/site-data/synthetic-request-code';
const NOW=1_800_000_000_000;
const BEARER='fictional-bearer';
const WIRE_CODE='q'.repeat(43);
const hex=(value)=>createHash('sha256').update(value).digest('hex');
const challenge=(nonce)=>hex('midas:crewward-pairing-nonce:v1:'+nonce);
const CHALLENGE=challenge(NONCE);
const tick=()=>new Promise(r=>setImmediate(r));
const wait=async(predicate)=>{for(let n=0;n<1000&&!predicate();n++)await new Promise(r=>setTimeout(r,2));assert.ok(predicate());};
const noop=()=>{};
const deferred=()=>{let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j;});return {resolve,reject,promise};};

test('known tag agrees with independent SHA-256 of UTF-8 canonical challenge, not decoded bytes or nonce',async()=>{
 assert.equal(CHALLENGE,'df2f0ab61e576132b3d674126b858f7526cf4c0aeb8e76f12b9f6fa34ec8e711');
 assert.equal(await pairingRequestCode(CHALLENGE),'59FFA9');
 assert.equal(await pairingRequestCode(NONCE),'A8AE6E');
 assert.notEqual(await pairingRequestCode(CHALLENGE),await pairingRequestCode(NONCE));
 assert.equal(hex(Buffer.from(CHALLENGE,'hex')).slice(0,6).toUpperCase(),'CE60CA');
 assert.notEqual(await pairingRequestCode(CHALLENGE),'CE60CA');
 const secondNonce='ab'.repeat(32),secondChallenge=challenge(secondNonce);
 assert.equal(secondChallenge,'4094e4a04d5e50a0fcdfc91a161697a050d210285d757263c8130e3f85706c07');
 assert.equal(await pairingRequestCode(secondChallenge),'ADAB0E');
 assert.equal(await pairingRequestCode(secondNonce),'271A41');
 for(const value of [undefined,null,'',CHALLENGE.toUpperCase(),CHALLENGE+'0',CHALLENGE+'\n',' '+CHALLENGE,CHALLENGE.slice(1),'g'.repeat(64)])
   await assert.rejects(pairingRequestCode(value),/Invalid local pairing challenge/);
});

function adapterFixture({beginStatus=204,tagDigest,redeem=async()=>Response.json({proof:'fictional-proof',expiresAt:NOW+60_000})}={}) {
 const events=[],network=[],channels=new Map(),popups=[];
 let nonceSeq=0;
 const crypto={subtle:{digest(alg,bytes){
   const value=new TextDecoder().decode(bytes);
   if(/^[a-f0-9]{64}$/.test(value)) {
     assert.equal(value,challenge(nonceSeq>1?'aa'.repeat(32):NONCE));
     if(tagDigest)return tagDigest(value);
   }
   return webcrypto.subtle.digest(alg,bytes);
 }},getRandomValues(array){array.set(Buffer.from(nonceSeq++?'aa'.repeat(32):NONCE,'hex'));return array;}};
 const view={open(){const p={location:{replace(url){p.url=new URL(url);}},close(){p.closed=true;}};popups.push(p);return p;},
   BroadcastChannel:class{constructor(name){channels.set(name,this);}close(){}}};
 const adapters=buildOwnerMailboxAdapters({enabled:'true',origin:ORIGIN,view,crypto,now:()=>NOW,
   send:async(url,opts)=>{
     network.push({url,body:opts.body&&JSON.parse(opts.body)});
     if(url===META+'/crewward-pairing')return new Response(null,{status:beginStatus});
     if(url===ORIGIN+'/api/crewward/redeem')return await redeem();
     assert.fail('unexpected request');
   }});
 const login=()=>checkAdminCode(META,'fictional-password',async()=>Response.json({role:'admin',token:BEARER,expiresInSeconds:300}),noop);
 const pair=(signal,extra={})=>adapters.pairOwner({endpoint:META,bearer:BEARER,deadline:NOW+180_000,signal,
    onRequestCode:(code,until)=>events.push([code,until]),...extra});
 const deliver=async(index=0)=>{
   await wait(()=>popups[index]?.url);
   const url=popups[index].url,c=url.searchParams.get('c'),channel=channels.get(channelPrefix+c);
   await channel.onmessage({data:{code:WIRE_CODE,c}});
 };
 return {login,pair,events,network,channels,popups,deliver};
}

test('real adapter exposes a tag only after begin and leaves the exact network/popup contract untouched',async()=>{
 const f=adapterFixture();await f.login();
 const req=f.pair();await wait(()=>f.popups[0]?.url&&f.events.length===1);
 assert.deepEqual(f.events,[['59FFA9',NOW+120_000]]);
 assert.ok(!f.events.flat().includes('A8AE6E'));
 assert.deepEqual(f.network,[{url:META+'/crewward-pairing',body:{nonce:NONCE}}]);
 const url=f.popups[0].url;
 assert.equal(url.origin,ORIGIN);assert.deepEqual([...url.searchParams.keys()],['c']);assert.equal(url.searchParams.get('c'),hex('midas:crewward-pairing-nonce:v1:'+NONCE));
 assert.ok(!url.href.includes('59FFA9'));
 // The displayed code cannot stand in for the full wire code.
 const ch=f.channels.get(channelPrefix+url.searchParams.get('c'));
 await ch.onmessage({data:{code:'59FFA9',c:url.searchParams.get('c')}});
 assert.equal(f.network.length,1);
 await f.deliver();await req;
 assert.deepEqual(f.events,[['59FFA9',NOW+120_000],[undefined,undefined]]);
 assert.deepEqual(f.network[1],{url:ORIGIN+'/api/crewward/redeem',body:{code:WIRE_CODE,nonce:NONCE,adminBearerSha256:hex(BEARER)}});
});

test('begin failure, abort during redeem and new attempt cannot expose an old code',async()=>{
 const refused=adapterFixture({beginStatus:403});await refused.login();
 await assert.rejects(refused.pair(),/not confirmed/);
 assert.deepEqual(refused.events,[[undefined,undefined]]);
 assert.equal(refused.popups[0].url,undefined);
 const late=deferred();const f=adapterFixture({redeem:()=>late.promise});await f.login();
 const signal=new AbortController();const first=f.pair(signal.signal);
 const aborted=assert.rejects(first,/cancelled/);
 await wait(()=>f.popups[0]?.url&&f.events.length===1);
 const delivery=f.deliver();
 await wait(()=>f.network.length===2);
 signal.abort();await aborted;
 assert.deepEqual(f.events,[['59FFA9',NOW+120_000],[undefined,undefined]]);
 const secondSignal=new AbortController();const second=f.pair(secondSignal.signal);
 const stopped=assert.rejects(second,/cancelled/);
 await wait(()=>f.popups[1]?.url&&f.events.length===3);
 const secondTag=hex(challenge('aa'.repeat(32))).slice(0,6).toUpperCase();
 assert.deepEqual(f.events.at(-1),[secondTag,NOW+120_000]);
 late.resolve(Response.json({proof:'fictional-proof',expiresAt:NOW+60_000}));
 await delivery;
 assert.deepEqual(f.events.at(-1),[secondTag,NOW+120_000]);
 secondSignal.abort();await stopped;
 assert.deepEqual(f.events.at(-1),[undefined,undefined]);
});

test('late hash after expiry never publishes a tag although begin and navigation already completed',async()=>{
 const pending=deferred();let clock=NOW,timer,beginCalls=0,navigations=0,hashStarted=false;
 const events=[];
 const crypto={getRandomValues(a){a.set(Buffer.from(NONCE,'hex'));return a;},subtle:{digest(alg,bytes){
   if(new TextDecoder().decode(bytes)===CHALLENGE){hashStarted=true;return pending.promise;}
   return webcrypto.subtle.digest(alg,bytes);
 }}};
 const view={open(){return {location:{replace(){navigations++;}},close(){}};},BroadcastChannel:class{close(){}}};
 const pair=prototypePairOwner({view,midasOrigin:ORIGIN,crypto,now:()=>clock,schedule:fn=>{timer=fn;},cancel:noop,begin:async()=>{beginCalls++;},redeem:noop});
 const result=pair({bearer:BEARER,onRequestCode:(...args)=>events.push(args)});
 const refusal=assert.rejects(result,/expired/);
 await wait(()=>hashStarted);assert.equal(beginCalls,1);assert.equal(navigations,1);
 clock=NOW+120_000;timer();await refusal;
 pending.resolve(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(CHALLENGE)));await tick();
 assert.equal(beginCalls,1);assert.equal(navigations,1);assert.deepEqual(events,[[undefined,undefined]]);
});

test('pending optional digest cannot delay begin, popup or redemption; valid proof returned before digest settles',async()=>{
 const optional=deferred(),f=adapterFixture({tagDigest:()=>optional.promise});await f.login();
 const req=f.pair();await wait(()=>f.popups[0]?.url);
 assert.deepEqual(f.network,[{url:META+'/crewward-pairing',body:{nonce:NONCE}}]);assert.deepEqual(f.events,[]);
 assert.equal(f.popups[0].url.searchParams.get('c'),hex('midas:crewward-pairing-nonce:v1:'+NONCE));
 await f.deliver();assert.deepEqual(await req,{proof:'fictional-proof',expiresAt:NOW+60_000});
 assert.deepEqual(f.network[1],{url:ORIGIN+'/api/crewward/redeem',body:{code:WIRE_CODE,nonce:NONCE,adminBearerSha256:hex(BEARER)}});
 optional.resolve(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(CHALLENGE)));await tick();
 assert.deepEqual(f.events,[[undefined,undefined]]);
});

test('slow digest still displays while actively waiting, but is not shown after redemption has started',async()=>{
 for(const alreadyRedeeming of [false,true]){
  const optional=deferred(),receipt=deferred(),f=adapterFixture({tagDigest:()=>optional.promise,redeem:()=>receipt.promise});await f.login();
  const req=f.pair();await wait(()=>f.popups[0]?.url);assert.deepEqual(f.events,[]);
  let delivery;
  if(alreadyRedeeming){delivery=f.deliver();await wait(()=>f.network.length===2);}
  optional.resolve(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(CHALLENGE)));await tick();
  assert.deepEqual(f.events,alreadyRedeeming?[]:[['59FFA9',NOW+120_000]]);
  if(!alreadyRedeeming){delivery=f.deliver();await wait(()=>f.network.length===2);}
  receipt.resolve(Response.json({proof:'fictional-proof',expiresAt:NOW+60_000}));await delivery;await req;
  assert.deepEqual(f.events,alreadyRedeeming?[[undefined,undefined]]:[['59FFA9',NOW+120_000],[undefined,undefined]]);
 }
});

test('rejected tag digest is harmless; cancelled slow digest cannot overwrite the next request code',async()=>{
 const declined=deferred(),one=adapterFixture({tagDigest:()=>declined.promise});await one.login();
 const first=one.pair();await wait(()=>one.popups[0]?.url);
 declined.reject(new Error('display digest unavailable'));await tick();
 assert.deepEqual(one.events,[]);await one.deliver();await first;
 assert.deepEqual(one.events,[[undefined,undefined]]);
 const slow=deferred(),f=adapterFixture({tagDigest:value=>value===CHALLENGE?slow.promise:webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(value))});
 await f.login();const abort=new AbortController(),a=f.pair(abort.signal),aRefusal=assert.rejects(a,/cancelled/);
 await wait(()=>f.popups[0]?.url);abort.abort();await aRefusal;
 const nextAbort=new AbortController(),b=f.pair(nextAbort.signal),bRefusal=assert.rejects(b,/cancelled/);
 await wait(()=>f.popups[1]?.url&&f.events.length===2);
 const secondTag=hex(challenge('aa'.repeat(32))).slice(0,6).toUpperCase();
 assert.deepEqual(f.events,[[undefined,undefined],[secondTag,NOW+120_000]]);
 slow.resolve(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(CHALLENGE)));await tick();
 assert.deepEqual(f.events,[[undefined,undefined],[secondTag,NOW+120_000]]);
 nextAbort.abort();await bRefusal;
 assert.deepEqual(f.events.at(-1),[undefined,undefined]);
});

test('required bearer digest failure still stops pairing before begin',async()=>{
 const events=[];let began=0,popupClosed=0;
 const crypto={getRandomValues(a){a.set(Buffer.from(NONCE,'hex'));return a;},subtle:{digest(alg,bytes){
   if(new TextDecoder().decode(bytes)===BEARER)return Promise.reject(Error('required digest unavailable'));
   return webcrypto.subtle.digest(alg,bytes);
 }}};
 const view={open(){return {location:{replace(){assert.fail('must not navigate');}},close(){popupClosed++;}};},BroadcastChannel:class{}};
 const pair=prototypePairOwner({view,midasOrigin:ORIGIN,crypto,begin:async()=>{began++;},redeem:noop});
 await assert.rejects(pair({bearer:BEARER,onRequestCode:(...args)=>events.push(args)}),/not confirmed/);
 assert.equal(began,0);assert.equal(popupClosed,1);assert.deepEqual(events,[[undefined,undefined]]);
});

function entryFixture(){
 const control=()=>({handlers:{},hidden:true,textContent:'',focus:noop,addEventListener(k,v){this.handlers[k]=v;}});
 const admin=Object.fromEntries(['back','form','code','submit','end','status','pair','pair-cancel','request-code','pair-status'].map(k=>[k,control()]));
 const ui=Object.fromEntries(['status','exchange','question','answer','sent','replied','refresh','form','input','send','clear','confirm','cancel'].map(k=>[k,control()]));
 const area={hidden:true,querySelector:s=>ui[s.slice(14,-1)]};
 const panel={querySelector:s=>s==='[data-mailbox]'?area:admin[s.slice(12,-1)]};
 const doc={hidden:true,handlers:{},defaultView:control(),getElementById:()=>null,querySelector:()=>panel,querySelectorAll:()=>[{getAttribute:()=>META}],addEventListener(k,v){this.handlers[k]=v;}};
 const attempts=[],inbox=deferred();
 mountAdminEntry(doc,new URL('https://fixture.invalid/admin'),async(_m,_p,_s,receive)=>{receive(BEARER);return {kind:'accepted',expiresInSeconds:300};},
   {pairOwner(config){const latch=deferred();attempts.push({...config,...latch});return latch.promise;},
    connectMailbox(){return {read:()=>inbox.promise,end:noop};}});
 return {doc,admin,attempts,inbox,area,async login(){admin.code.value='synthetic';await admin.form.handlers.submit({preventDefault(){}});},start(){return admin.pair.handlers.click();}};
}
const emptyTag=({admin})=>{assert.equal(admin['request-code'].hidden,true);assert.equal(admin['request-code'].textContent,'');};

test('entry lifecycle: hidden at sign-in, stale callback blocked by cancel/new/signout, success clears before inbox read',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:NOW});
 const f=entryFixture();emptyTag(f);await f.login();emptyTag(f);
 const p1=f.start();f.attempts[0].onRequestCode('59FFA9',NOW+120_000);
 assert.match(f.admin['request-code'].textContent,/Request code: 59FFA9/);assert.equal(f.admin['request-code'].hidden,false);
 f.admin['pair-cancel'].handlers.click();emptyTag(f);
 const p2=f.start();f.attempts[1].onRequestCode('AAAAAA',NOW+120_000);
 f.attempts[0].onRequestCode('BBBBBB',NOW+120_000);assert.match(f.admin['request-code'].textContent,/AAAAAA/);
 f.attempts[0].resolve({proof:'old.proof',expiresAt:NOW+10_000});await p1;
 assert.match(f.admin['request-code'].textContent,/AAAAAA/);
 f.attempts[1].resolve({proof:'new.proof',expiresAt:NOW+10_000});await tick();emptyTag(f);
 f.attempts[1].onRequestCode('CCCCCC',NOW+120_000);emptyTag(f);
 f.inbox.resolve({kind:'ready',data:{state:'empty'}});await p2;emptyTag(f);
 t.mock.timers.tick(10_000);
 const p3=f.start();f.attempts[2].onRequestCode('DDDDDD',Date.now()+120_000);
 assert.match(f.admin['request-code'].textContent,/DDDDDD/);
 f.admin.end.handlers.click();emptyTag(f);
 f.attempts[2].onRequestCode('EEEEEE',Date.now()+120_000);
 f.attempts[2].resolve({proof:'third.proof',expiresAt:Date.now()+10_000});await p3;emptyTag(f);
});

test('entry lifecycle: malformed callback and expired visibility are cleared, pagehide scrubs, no markup interpolation',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:NOW});
 const f=entryFixture();await f.login();
 const p=f.start(),cfg=f.attempts[0];
 cfg.onRequestCode('<script>',NOW+100);emptyTag(f);
 cfg.onRequestCode('59FFA9',NOW+120_001);emptyTag(f);
 cfg.onRequestCode('59FFA9',NOW+100);assert.equal(f.admin['request-code'].hidden,false);
 t.mock.timers.tick(100);f.doc.hidden=false;f.doc.handlers.visibilitychange();emptyTag(f);
 cfg.onRequestCode('59FFA9',NOW+100);emptyTag(f);
 cfg.onRequestCode('AAAAAA',NOW+120_000);assert.equal(f.admin['request-code'].hidden,false);
 f.doc.defaultView.handlers.pagehide();emptyTag(f);
 cfg.resolve({proof:'late.proof',expiresAt:NOW+10_000});await p;emptyTag(f);
 assert.match(adminContent('/'),/<p data-admin-request-code role="status" aria-live="polite" hidden><\/p>/);
});

test('failed popup connection leaves a visible adjacent receipt, and reset clears it',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:NOW});
 const f=entryFixture();await f.login();
 assert.equal(f.admin['pair-status'].hidden,true);
 const p=f.start();
 assert.match(f.admin['pair-status'].textContent,/Confirm workspace owner access/);
 assert.equal(f.admin['pair-status'].hidden,false);
 f.attempts[0].reject(new PairingAccessError('disabled'));
 await p;
 assert.equal(f.admin['pair-status'].hidden,false);
 assert.match(f.admin['pair-status'].textContent,/not configured yet/);
 assert.match(f.admin['pair-status'].textContent,/No question was sent/);
 assert.equal(f.area.hidden,true);
 f.admin.end.handlers.click();
 assert.equal(f.admin['pair-status'].hidden,true);
 assert.equal(f.admin['pair-status'].textContent,'');
 assert.match(adminContent('/'),/<p data-admin-pair-status hidden><\/p>/);
});
