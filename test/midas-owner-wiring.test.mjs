import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash,webcrypto} from 'node:crypto';
import {mountAdminEntry} from '../site/admin-route.mjs';
import {checkAdminCode} from '../site/midas-admin.mjs';
import {buildOwnerMailboxAdapters,buildAdminMailboxAdapters} from '../site/midas-owner-wiring.mjs';
import {forgetMidasStaff,hasMidasStaff,rememberMidasStaff} from '../site/midas-build-policy.mjs';
import {adminContent} from '../site/admin.mjs';

const ORIGIN='https://www.midasapp.ai';
const META=ORIGIN+'/api/site-data/synthetic-key-24';
const NOW=1_800_000_000_000;
const CODE='w'.repeat(43);
const BEARER='synthetic-bearer';
const PROOF='synthetic-server-proof';
const H=v=>createHash('sha256').update(v).digest('hex');
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
const J=(expiresAt=NOW+120_000)=>json({proof:PROOF,expiresAt});

function fixture({beginStatus=204,redeem=()=>J(),mailbox=()=>json({enabled:true,state:'empty'})}={}) {
  const calls=[], channels=new Map(), transitions=[];
  let popupClosed=false, opens=0;
  let navigated;
  const ready=new Promise(r=>{navigated=r;});
  const view={
    BroadcastChannel:class {
      constructor(name){this.name=name;channels.set(name,this);}
      close(){channels.delete(this.name);}
    },
    open(...args){
      opens++;
      assert.deepEqual(args,['about:blank','_blank','popup']);
      return {location:{replace(next){transitions.push(next);navigated(new URL(next));}},close(){popupClosed=true;},get closed(){return popupClosed;}};
    },
  };
  const send=async(url,options)=>{
    calls.push({url,options});
    if(url===META+'/crewward-pairing')return new Response(null,{status:beginStatus});
    if(url===ORIGIN+'/api/crewward/redeem')return redeem();
    if(url===META+'/crewward-mailbox')return mailbox();
    assert.fail('Unexpected endpoint');
  };
  const adapters=buildOwnerMailboxAdapters({enabled:'true',origin:ORIGIN,view,send,crypto:webcrypto,now:()=>NOW});
  const login=(receive=()=>{})=>checkAdminCode(META,'synthetic-password',async(url)=>{assert.equal(url,META+'/session');return json({role:'admin',token:BEARER,expiresInSeconds:300});},receive);
  const defaultPair=async(config={})=>{assert.equal((await login()).kind,'accepted');return adapters.pairOwner({endpoint:META,bearer:BEARER,deadline:NOW+180_000,...config});};
  const deliver=async ({repeat=false}={})=>{
    const href=await ready, c=href.searchParams.get('c');
    const ch=channels.get('midas-crewward-pairing-v1:'+c);
    assert.ok(ch);
    ch.onmessage({data:{code:CODE,c}});
    if(repeat)ch.onmessage({data:{code:CODE,c}});
    return href;
  };
  return {adapters,calls,transitions,channels,ready,deliver,defaultPair,login,get popupClosed(){return popupClosed;},get opens(){return opens;}};
}
function postOptions(o) {
  const {method,credentials,cache,redirect,referrerPolicy,headers,signal}=o;
  assert.deepEqual({method,credentials,cache,redirect,referrerPolicy},{
    method:'POST',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
  });
  assert.ok(signal instanceof AbortSignal);assert.equal(headers['content-type'],'application/json');
}

test('production adapter remains absent with defaults, truly explicit opt-in and exact issuer only',()=>{
  for(const x of [undefined,false,true,'TRUE','false','1'])assert.equal(buildOwnerMailboxAdapters({enabled:x,origin:ORIGIN}),undefined);
  for(const origin of [undefined,'https://midasapp.ai',ORIGIN+'/',ORIGIN+':443',ORIGIN+'/x',ORIGIN+'?x=1','http://www.midasapp.ai','https://www.midasapp.ai.evil.test','https://www.midasapp.ai@evil.test']){
    assert.equal(buildOwnerMailboxAdapters({enabled:'true',origin}),undefined);
  }
});

test('real production seam sends exact begin, first-party confirmation, redeem and protected read wire shapes',async()=>{
  const f=fixture(), pairing=f.defaultPair();
  const confirm=await f.deliver({repeat:true});
  const receipt=await pairing;
  assert.deepEqual(receipt,{proof:PROOF,expiresAt:NOW+120_000});
  assert.equal(confirm.origin,ORIGIN);assert.equal(confirm.pathname,'/crewward/pair');
  assert.deepEqual([...confirm.searchParams.keys()],['c']);assert.equal(confirm.hash,'');
  assert.match(confirm.searchParams.get('c'),/^[a-f0-9]{64}$/);
  assert.equal(f.calls.length,2);assert.equal(f.popupClosed,true);
  assert.equal(f.channels.size,0);
  const [begin,redeem]=f.calls;
  postOptions(begin.options);postOptions(redeem.options);
  assert.equal(begin.options.headers.authorization,'Bearer '+BEARER);
  const {nonce,...extra}=JSON.parse(begin.options.body);
  assert.deepEqual(extra,{});assert.match(nonce,/^[a-f0-9]{64}$/);
  assert.equal(confirm.searchParams.get('c'),H('midas:crewward-pairing-nonce:v1:'+nonce));
  assert.deepEqual(redeem.options.headers,{'content-type':'application/json'});
  assert.deepEqual(JSON.parse(redeem.options.body),{code:CODE,nonce,adminBearerSha256:H(BEARER)});
  const mail=f.adapters.connectMailbox(META,BEARER,receipt.proof);
  assert.deepEqual(await mail.read(),{kind:'ready',data:{state:'empty'}});
  const {url,options}=f.calls.at(-1);
  assert.equal(url,META+'/crewward-mailbox');assert.equal(options.method,'GET');assert.equal(options.credentials,'omit');
  assert.deepEqual(options.headers,{authorization:'Bearer '+BEARER,'X-CrewWard-Owner-Proof':PROOF});
  mail.end();assert.deepEqual(await mail.read(),{kind:'disabled'});assert.equal(f.calls.length,3);
});

test('bad endpoints do not open browser; denied, invalid or unavailable begin cannot go to confirm',async()=>{
  for(const endpoint of [ORIGIN,ORIGIN+'/api/site-data/synthetic-key?x=1','https://other.invalid/api/site-data/synthetic-key']){
    const f=fixture();await assert.rejects(f.defaultPair({endpoint}),/unavailable/);assert.equal(f.opens,0);assert.equal(f.calls.length,0);
  }
  for(const beginStatus of [200,400,401,403,404,429,503]){
    const f=fixture({beginStatus});await assert.rejects(f.defaultPair(),e=>{
      assert.match(e.message,/not confirmed/);
      assert.equal(e.kind,beginStatus===404?'disabled':[401,403].includes(beginStatus)?'denied':undefined);
      return true;
    });
    assert.equal(f.calls.length,1);assert.deepEqual(f.transitions,[]);assert.equal(f.popupClosed,true);
  }
});

test('proof-only, expired, malformed, oversize and invalid eligibility replies all fail closed',async()=>{
  const variants=[
    ()=>json({proof:PROOF}),()=>J(NOW),()=>J(NOW+300_001),()=>J(NOW+0.5),()=>json({proof:'bad text',expiresAt:NOW+5000}),
    ()=>json({proof:PROOF,expiresAt:NOW+5000,padding:'x'.repeat(9000)}),()=>json({proof:PROOF,expiresAt:NOW+5000,extra:true}),
    ()=>new Response('plain text',{status:200}),()=>json({},400),()=>json({},403),()=>json({},404),
  ];
  for(const redeem of variants){
    const f=fixture({redeem});const rejected=assert.rejects(f.defaultPair(),/not confirmed/);await f.deliver();await rejected;
    assert.equal(f.calls.length,2);assert.equal(f.popupClosed,true);assert.equal(f.channels.size,0);
  }
});

test('presentation only is bounded to 120s even when the browser clock is behind; stale admin session does not pair',async()=>{
  const f=fixture({redeem:()=>J(NOW+299_000)});
  const started=f.defaultPair();await f.deliver();
  assert.deepEqual(await started,{proof:PROOF,expiresAt:NOW+120_000});
  const stale=fixture();await assert.rejects(stale.defaultPair({deadline:NOW}),/expired/);assert.equal(stale.opens,0);
});

test('cancelled pairing ignores an in-flight late response without mailbox calls',async()=>{
  let finish;
  const late=new Promise(r=>{finish=r;});
  const f=fixture({redeem:()=>late}), signal=new AbortController();
  const rejection=assert.rejects(f.defaultPair({signal:signal.signal}),/cancelled/);
  await f.deliver();signal.abort();finish(J());await rejection;
  assert.equal(f.calls.length,2);assert.equal(f.popupClosed,true);assert.equal(f.channels.size,0);
});

test('protected server can deny a locally accepted receipt; 400 ask returns no success and never resends on its own',async()=>{
  const deny=fixture({mailbox:()=>json({},403)});
  const begun=deny.defaultPair();await deny.deliver();await begun;
  const rejected=deny.adapters.connectMailbox(META,BEARER,PROOF);
  assert.deepEqual(await rejected.read(),{kind:'denied'});
  assert.deepEqual(await rejected.read(),{kind:'disabled'});
  assert.equal(deny.calls.length,3);
  const clock=fixture({mailbox:()=>json({},400)});
  const obtained=clock.defaultPair();await clock.deliver();await obtained;
  const mail=clock.adapters.connectMailbox(META,BEARER,PROOF);
  const id='12345678-1234-4aaa-8aaa-123456789abc', requestedAt=NOW+5000;
  assert.deepEqual(await mail.ask('Synthetic future clock',id,requestedAt),{kind:'unavailable',httpStatus:400});
  assert.equal(clock.calls.length,3);
  assert.deepEqual(JSON.parse(clock.calls[2].options.body),{action:'ask',question:'Synthetic future clock',idempotencyKey:id,requestedAt});
  mail.end();
});


function passwordController(status=200) {
  const control=()=>({handlers:{},focus(){},addEventListener(k,v){this.handlers[k]=v;}});
  const admin=Object.fromEntries(['back','form','code','submit','end','status'].map(k=>[k,control()]));
  const ui=Object.fromEntries(['status','exchange','question','answer','sent','replied','refresh','form','input','send','clear','confirm','cancel'].map(k=>[k,control()]));
  const area={hidden:true,querySelector:s=>ui[s.slice(14,-1)]};
  const panel={querySelector:s=>s==='[data-mailbox]'?area:admin[s.slice(12,-1)]};
  const doc={hidden:true,getElementById:()=>null,querySelector:()=>panel,querySelectorAll:()=>[{getAttribute:()=>META}]};
  const calls=[];
  const send=async(url,opts)=>{
    calls.push({url,opts});
    if(url===META+'/session')return json({role:'admin',token:BEARER,expiresInSeconds:300});
    assert.equal(url,META+'/crewward-mailbox');
    assert.equal(opts.method,'GET');
    assert.deepEqual(opts.headers,{authorization:'Bearer '+BEARER});
    assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');
    return json(status===200?{enabled:true,state:'empty'}:{untrusted:'fixture body must not render'},status);
  };
  const adapters=buildAdminMailboxAdapters({enabled:'true',origin:ORIGIN,send});
  mountAdminEntry(doc,new URL('https://crewward-c4ba92.midaslab.app/admin'),
    (m,p,_s,receive)=>checkAdminCode(m,p,send,receive),adapters);
  return {admin,ui,area,calls,adapters,signIn:async()=>{admin.code.value='synthetic-password';await admin.form.handlers.submit({preventDefault(){}});}};
}
test('actual protected page uses accepted password then GET only; no pairing controls, popup or owner proof',async()=>{
  const x=passwordController();
  assert.equal(x.calls.length,0);
  await x.signIn();assert.deepEqual(x.calls.map(c=>c.url),[META+'/session',META+'/crewward-mailbox']);
  assert.equal(x.area.hidden,false);assert.equal(x.ui.form.hidden,false);assert.equal(x.admin.code.value,'');
  assert.doesNotMatch(adminContent('/'),/data-admin-pair|Connect Codex Manager|Re-confirm owner access|Cancel owner confirmation/);
  assert.match(adminContent('/'),/Anyone with this site's administrator password/);
  x.admin.end.handlers.click();assert.equal(x.area.hidden,true);
  assert.deepEqual(await x.adapters.connectMailbox(META,BEARER).read(),{kind:'denied'});
  assert.equal(x.calls.length,2);
});
test('actual password adapter rejects 401/403 and disables 404 without replay or leaking response',async()=>{
  for(const status of [401,403,404]){
    const x=passwordController(status);await x.signIn();
    assert.equal(x.calls.length,2);assert.equal(x.admin.form.hidden,status===404);
    assert.equal(x.ui.form.hidden,true);assert.equal(x.ui.exchange.hidden,true);
    assert.doesNotMatch(x.admin.status.textContent,/untrusted|fixture body/);
    assert.doesNotMatch(x.ui.status.textContent,/untrusted|fixture body/);
    const before=x.calls.length;x.ui.refresh.handlers.click();await new Promise(r=>setImmediate(r));
    assert.equal(x.calls.length,before);
    if(status===404)x.admin.end.handlers.click();
  }
});
test('password adapter requires exact issuer and verified matching site/bearer, no popup fallback',async()=>{
  assert.equal(buildAdminMailboxAdapters({enabled:'true',origin:'https://wrong.test'}),undefined);
  assert.equal(buildAdminMailboxAdapters({enabled:'false',origin:ORIGIN}),undefined);
  const x=passwordController();await x.signIn();
  for(const [meta,bearer] of [[META,'foreign-bearer'],[ORIGIN+'/api/site-data/different-key',BEARER]])
    assert.deepEqual(await x.adapters.connectMailbox(meta,bearer).read(),{kind:'denied'});
  assert.equal(x.calls.length,2);x.admin.end.handlers.click();
});
test('forget during asynchronous digest prevents resurrecting staff provenance',async t=>{
  let complete;
  const mocked=t.mock.method(globalThis.crypto.subtle,'digest',()=>new Promise(resolve=>{complete=resolve;}));
  const pending=rememberMidasStaff(META,BEARER,300);
  forgetMidasStaff();complete(new Uint8Array(32).buffer);
  assert.equal(await pending,false);mocked.mock.restore();
  assert.equal(await hasMidasStaff(META,BEARER),false);
});
test('late password response after reset cannot register staff or invoke receiver',async()=>{
  let resolve,received=0;
  const pending=checkAdminCode(META,'synthetic-password',()=>new Promise(r=>resolve=r),()=>received++);
  forgetMidasStaff();resolve(json({role:'admin',token:BEARER,expiresInSeconds:300}));
  assert.deepEqual(await pending,{kind:'unavailable'});
  assert.equal(received,0);assert.equal(await hasMidasStaff(META,BEARER),false);
});
test('production adapter refuses three transplanted bearer/proof combinations before mailbox transport',async()=>{
  const f=fixture(), started=f.defaultPair();
  await f.deliver();await started;
  for(const [bearer,proof] of [['foreign-stage-bearer',PROOF],[BEARER,'foreign-stage-proof'],['foreign-stage-bearer','foreign-stage-proof']]){
    assert.deepEqual(await f.adapters.connectMailbox(META,bearer,proof).read(),{kind:'denied'});
  }
  assert.equal(f.calls.length,2);
  assert.deepEqual(await f.adapters.connectMailbox(META,BEARER,PROOF).read(),{kind:'ready',data:{state:'empty'}});
  assert.equal(f.calls.length,3);
});
