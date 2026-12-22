import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash,webcrypto} from 'node:crypto';
import {buildOwnerMailboxAdapters} from '../site/midas-owner-wiring.mjs';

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
  const defaultPair=(config={})=>adapters.pairOwner({endpoint:META,bearer:BEARER,deadline:NOW+180_000,...config});
  const deliver=async ({repeat=false}={})=>{
    const href=await ready, c=href.searchParams.get('c');
    const ch=channels.get('midas-crewward-pairing-v1:'+c);
    assert.ok(ch);
    ch.onmessage({data:{code:CODE,c}});
    if(repeat)ch.onmessage({data:{code:CODE,c}});
    return href;
  };
  return {adapters,calls,transitions,channels,ready,deliver,defaultPair,get popupClosed(){return popupClosed;},get opens(){return opens;}};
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
    const f=fixture({beginStatus});await assert.rejects(f.defaultPair(),/not confirmed/);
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
  const rejected=deny.adapters.connectMailbox(META,BEARER,PROOF);
  assert.deepEqual(await rejected.read(),{kind:'denied'});
  assert.deepEqual(await rejected.read(),{kind:'disabled'});
  assert.equal(deny.calls.length,1);
  const clock=fixture({mailbox:()=>json({},400)});
  const mail=clock.adapters.connectMailbox(META,BEARER,PROOF);
  const id='12345678-1234-4aaa-8aaa-123456789abc', requestedAt=NOW+5000;
  assert.deepEqual(await mail.ask('Synthetic future clock',id,requestedAt),{kind:'unavailable'});
  assert.equal(clock.calls.length,1);
  assert.deepEqual(JSON.parse(clock.calls[0].options.body),{action:'ask',question:'Synthetic future clock',idempotencyKey:id,requestedAt});
  mail.end();
});
