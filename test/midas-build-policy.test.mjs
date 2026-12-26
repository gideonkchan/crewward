import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {registerHooks} from 'node:module';

const STAGE='https://staging.midasapp.ai', PROD='https://www.midasapp.ai';
const pageOrigin='https://synthetic-qa-fixture.midaslab-staging.app', stageKey='synthetic_stage_key';
const meta=STAGE+'/api/site-data/'+stageKey;
const fakeBearer='synthetic-stage-staff', fakeProof='synthetic-stage-proof', foreignBearer='synthetic-prod-staff', foreignProof='synthetic-prod-proof';
const hash=x=>createHash('sha256').update(x).digest('hex');
const env={VITE_CREWWARD_OWNER_MAILBOX:'true',VITE_CREWWARD_MIDAS_ORIGIN:STAGE,VITE_CREWWARD_STAGING_SITE_ORIGIN:pageOrigin,VITE_CREWWARD_STAGING_SITE_KEY:stageKey};
const policyUrl=new URL('../site/midas-build-policy.mjs',import.meta.url).href;
const oldLocation=Object.getOwnPropertyDescriptor(globalThis,'location');
Object.defineProperty(globalThis,'location',{configurable:true,value:{origin:pageOrigin}});
// Substitute only the Vite compile-time literals; the real source and request paths otherwise run unchanged.
const hook=registerHooks({load(url,context,next){
  const loaded=next(url,context);
  if(url!==policyUrl)return loaded;
  return {...loaded,source:String(loaded.source).replace(/import\.meta\.env\?\.(VITE_[A-Z_]+)/g,(_whole,key)=>JSON.stringify(env[key]))};
}});
let policy,checkAdminCode,stageAdapters,stageAdminAdapters;
try{
  policy=await import(policyUrl);
  ({checkAdminCode}=await import('../site/midas-admin.mjs'));
  ({buildOwnerMailboxAdapters:stageAdapters,buildAdminMailboxAdapters:stageAdminAdapters}=await import('../site/midas-owner-wiring.mjs'));
}finally{
  hook.deregister();
  if(oldLocation)Object.defineProperty(globalThis,'location',oldLocation);else delete globalThis.location;
}
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});

test('build policy requires a fixed issuer, explicitly ON, approved exact managed SITE and exact staged site key',()=>{
  const build={enabled:'true',issuer:STAGE,stageSite:pageOrigin,stageKey,pageOrigin};
  assert.equal(policy.selectMidasBuild({}).origin,PROD);
  assert.deepEqual(policy.selectMidasBuild(build),{origin:STAGE,stageEndpoint:meta});
  assert.equal(policy.midasBuild.stageEndpoint,meta);
  for(const bad of [
    {enabled:undefined},{enabled:'false'},{issuer:STAGE+'/'},{issuer:'https://evil.invalid'},
    {stageSite:undefined},{stageSite:pageOrigin+'/'},{pageOrigin:pageOrigin+'/path'},{pageOrigin:'https://different.midaslab-staging.app'},
    {pageOrigin:'https://synthetic-qa-fixture.midaslab.app'},
    {stageSite:'https://synthetic-qa-fixture.midaslab.app',pageOrigin:'https://synthetic-qa-fixture.midaslab.app'},
    {stageSite:'https://arbitrary.invalid',pageOrigin:'https://arbitrary.invalid'},
    {stageSite:'http://localhost:3000',pageOrigin:'http://localhost:3000'},
    {stageKey:undefined},{stageKey:'key/../../x'},{stageKey:'__?query=bad'},{stageKey:stageKey+'\n'},
    {issuer:PROD},
  ])assert.equal(policy.selectMidasBuild({...build,...bad}),undefined);
  for(const bad of [meta+'/',meta+'?x=1',meta.replace(STAGE,PROD),STAGE+'/api/site-data/other_stage_key',meta.replace('https://','http://')]){
    assert.equal(policy.trustedStaffSessionUrl(bad),null);
  }
  assert.equal(policy.trustedStaffSessionUrl(meta),meta+'/session');
});

test('stage accepts exactly one canonical staging DNS slug and no production hostname or normalized variant',()=>{
  const stage={enabled:'true',issuer:STAGE,stageKey};
  const select=origin=>policy.selectMidasBuild({...stage,stageSite:origin,pageOrigin:origin});
  for(const slug of ['a','0','a-b','a'.repeat(63)]){
    assert.deepEqual(select('https://'+slug+'.midaslab-staging.app'),{origin:STAGE,stageEndpoint:meta});
  }
  for(const origin of [
    'https://a.midaslab.app','https://synthetic-qa-fixture.midaslab.app',
    'https://midaslab-staging.app','https://nested.a.midaslab-staging.app',
    'https://a.midaslab-staging.app.evil.invalid','https://a.midaslab-staging.app.',
    'https://a.midaslab-staging.app:443','https://a.midaslab-staging.app:8443',
    'https://a.midaslab-staging.app/','https://a.midaslab-staging.app/path',
    'https://a.midaslab-staging.app?x=1','https://a.midaslab-staging.app#frag',
    'https://user@a.midaslab-staging.app','https://a.midaslab-staging.app@evil.invalid',
    'http://a.midaslab-staging.app','HTTPS://a.midaslab-staging.app',
    'https://A.midaslab-staging.app','https://a.MIDASLAB-STAGING.APP',
    'https://-a.midaslab-staging.app','https://a-.midaslab-staging.app',
    'https://a_b.midaslab-staging.app','https://%61.midaslab-staging.app',
    'https://'+ 'a'.repeat(64)+'.midaslab-staging.app',
    'https://a.midaslab-staging.app\n',' https://a.midaslab-staging.app',
  ])assert.equal(select(origin),undefined,origin);
  // A staged build refuses a transplanted production page even when key and
  // intended hostname are correct; no fallback to production occurs.
  assert.equal(policy.selectMidasBuild({...stage,stageSite:pageOrigin,pageOrigin:'https://synthetic-qa-fixture.midaslab.app'}),undefined);
  assert.equal(policy.selectMidasBuild({...stage,stageSite:pageOrigin,pageOrigin:'https://different.midaslab-staging.app'}),undefined);
  assert.equal(policy.selectMidasBuild({...stage,stageSite:pageOrigin,pageOrigin,stageKey:stageKey+'\r\n'}),undefined);
  assert.deepEqual(policy.selectMidasBuild({issuer:PROD,pageOrigin:'https://synthetic-qa-fixture.midaslab.app'}),{origin:PROD});
  assert.deepEqual(policy.selectMidasBuild({pageOrigin:'https://synthetic-qa-fixture.midaslab.app'}),{origin:PROD});
  assert.equal(policy.selectMidasBuild({...stage,issuer:PROD,stageSite:pageOrigin,pageOrigin}),undefined);
});

test('actual staged sign-in, pairing and real mailbox transport never forward foreign endpoint, bearer or proof; two distinct receipts',async()=>{
  const events=[], channels=new Map(), requests=[], asks=[];
  let exchange, refusalCount=0;
  const now=()=>Date.now();
  const send=async (url,opts)=>{
    assert.ok(url.startsWith(STAGE+'/'));
    assert.equal(opts.credentials,'omit');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.cache,'no-store');
    assert.doesNotMatch(JSON.stringify(opts.headers),/synthetic-prod/);
    requests.push({url,opts});
    const b=opts.body&&JSON.parse(opts.body);
    if(url===meta+'/session'){
      assert.deepEqual(b,{code:'synthetic-stage-code'});
      return json({role:'admin',token:fakeBearer,expiresInSeconds:120});
    }
    if(url===meta+'/crewward-pairing'){
      assert.equal(opts.headers.authorization,'Bearer '+fakeBearer);
      assert.deepEqual(Object.keys(b),['nonce']);events.push('begin');
      return new Response(null,{status:204});
    }
    if(url===STAGE+'/api/crewward/redeem'){
      assert.equal(opts.headers.authorization,undefined);
      assert.deepEqual(b,{code:'x'.repeat(43),nonce:b.nonce,adminBearerSha256:hash(fakeBearer)});
      events.push('redeem');return json({proof:fakeProof,expiresAt:now()+60_000});
    }
    assert.equal(url,meta+'/crewward-mailbox');
    assert.equal(opts.headers.authorization,'Bearer '+fakeBearer);
    assert.equal(opts.headers['X-CrewWard-Owner-Proof'],fakeProof);
    if(b?.action==='ask'){
      const id=asks.length+1;asks.push(b.idempotencyKey);
      exchange={enabled:true,state:'waiting',question:b.question,receipt:'stage_receipt_'+id+'_exact',askedAt:new Date(b.requestedAt).toISOString()};
      return json(exchange);
    }
    if(b?.action==='clear'){
      assert.equal(b.receipt,exchange.receipt);
      exchange=undefined;return json({enabled:true,state:'empty'});
    }
    return json(exchange??{enabled:true,state:'empty'});
  };
  const view={
    BroadcastChannel:class{
      constructor(key){this.key=key;channels.set(key,this);}
      close(){channels.delete(this.key);}
    },
    open(){return {location:{replace(href){
      const u=new URL(href);
      assert.equal(u.origin,STAGE);assert.equal(u.pathname,'/crewward/pair');
      assert.deepEqual([...u.searchParams.keys()],['c']);assert.equal(u.hash,'');
      const c=u.searchParams.get('c');events.push('confirm');
      queueMicrotask(()=>channels.get('midas-crewward-pairing-v1:'+c)?.onmessage({data:{code:'x'.repeat(43),c}}));
    }},close(){},get closed(){return false;}};},
  };
  const stage=stageAdapters({enabled:'true',origin:STAGE,view,send});
  const noSend=()=>{refusalCount++;throw Error('foreign request');};
  assert.deepEqual(await checkAdminCode(meta.replace(STAGE,PROD),'synthetic-prod-code',noSend),{kind:'unavailable'});
  assert.equal(refusalCount,0);
  await assert.rejects(stage.pairOwner({endpoint:meta.replace(STAGE,PROD),bearer:foreignBearer}),/unavailable/);
  await assert.rejects(stage.pairOwner({endpoint:meta,bearer:foreignBearer}),/not confirmed/);
  assert.equal(requests.length,0);
  let bearer;
  assert.equal((await checkAdminCode(meta,'synthetic-stage-code',send,x=>{bearer=x;})).kind,'accepted');
  assert.equal(bearer,fakeBearer);
  await assert.rejects(stage.pairOwner({endpoint:meta,bearer:foreignBearer}),/not confirmed/);
  assert.equal(requests.length,1);
  const receipt=await stage.pairOwner({endpoint:meta,bearer,deadline:now()+120_000});
  assert.equal(receipt.proof,fakeProof);
  assert.deepEqual(events,['begin','confirm','redeem']);
  const blocked=stage.connectMailbox(meta,bearer,foreignProof);
  assert.deepEqual(await blocked.read(),{kind:'denied'});
  assert.deepEqual(await stage.connectMailbox(meta,foreignBearer,fakeProof).read(),{kind:'denied'});
  assert.deepEqual(await stage.connectMailbox(meta,foreignBearer,foreignProof).read(),{kind:'denied'});
  assert.equal(requests.length,3);
  const mailbox=stage.connectMailbox(meta,bearer,receipt.proof);
  assert.deepEqual(await mailbox.read(),{kind:'ready',data:{state:'empty'}});
  for(const n of [1,2]){
    const q='Synthetic distinct question '+n, answer='Matching synthetic reply '+n;
    const id='12345678-1234-4aaa-8aaa-123456789ab'+n;
    const pending=await mailbox.ask(q,id,now());
    assert.equal(pending.data.question,q);assert.equal(pending.data.state,'waiting');
    exchange={...exchange,state:'answered',answer,answeredAt:new Date().toISOString()};
    const result=await mailbox.read();
    assert.equal(result.data.receipt,pending.data.receipt);
    assert.equal(result.data.question,q);assert.equal(result.data.answer,answer);
    if(n===1)assert.equal((await mailbox.clear(result.data.receipt)).data.state,'empty');
  }
  assert.equal(asks.length,2);assert.equal(new Set(asks).size,2);
  mailbox.end();assert.deepEqual(await mailbox.read(),{kind:'disabled'});
});

test('password-only staging adapter requires exact staged site and accepted admin receipt',async()=>{
 policy.forgetMidasStaff();let calls=0;
 const adapters=stageAdminAdapters({enabled:'true',origin:STAGE,send:async(url,opts)=>{
  assert.equal(url,meta+'/crewward-mailbox');assert.deepEqual(opts.headers,{authorization:'Bearer '+fakeBearer});calls++;return json({enabled:true,state:'empty'});
 }});
 assert.deepEqual(await adapters.connectMailbox(meta,fakeBearer).read(),{kind:'denied'});
 let got;await checkAdminCode(meta,'synthetic-code',async()=>json({role:'admin',token:fakeBearer,expiresInSeconds:300}),x=>{got=x;});
 assert.equal(got,fakeBearer);
 for (const wrong of [meta.replace(STAGE,PROD),STAGE+'/api/site-data/other_stage_key'])
  assert.deepEqual(await adapters.connectMailbox(wrong,fakeBearer).read(),{kind:'disabled'});
 assert.deepEqual(await adapters.connectMailbox(meta,foreignBearer).read(),{kind:'denied'});
 assert.equal(calls,0);
 assert.equal((await adapters.connectMailbox(meta,fakeBearer).read()).kind,'ready');
 assert.equal(calls,1);policy.forgetMidasStaff();
 assert.deepEqual(await adapters.connectMailbox(meta,fakeBearer).read(),{kind:'denied'});
 assert.equal(calls,1);
});
