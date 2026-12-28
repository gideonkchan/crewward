// LOCAL Miniflare 5 / Worker acceptance runner; CA runs exact bundle offline.
// Upstream compatibility converter is used intentionally, not removed v4 discovery.
// No production credentials, network, deploy or fake signature validation.
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {join,resolve,dirname} from "node:path";
import {tmpdir} from "node:os";
import {Miniflare,convertV4MiniflareOptions,Response as MiniflareResponse} from "miniflare";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
const ORIGIN="https://crew.example.invalid",ISSUER="https://local-test.cloudflareaccess.com",
  AUD="audience-for-local-test",EMAIL="owner@example.invalid",OWNER="local-owner-subject",
  ID="trig_abcdefghijklmnopqrst";
const URL="https://api.anthropic.com/v1/claude_code/routines/"+ID+"/fire",
  TOKEN="sk-ant-oat01-SYNTHETIC-NOT-A-SECRET";
const Q1="what is 31 plus 27?",Q2="what is 9 plus 4?\n\u4f60\u597d";
const T=Date.now(),day=86400000,id=(s,t=T)=>`q2_${t}_${s}`;
const A=id("abcdefghijklmnopqrstuv"),B=id("ZYXWVUTSRQPONMLKJIHGFE"),C=id("another-request-id-0001"),D=id("another-request-id-0002");
const FIXED_NAME="crewward-owner-test-a-v1",LEDGER_KEY="crewward-test-a-questions-v3";
const GET="/api/claude-test-a/status",POST="/api/claude-test-a/launch",STATS="/__local-fixture/stats";
const link=n=>"https://claude.ai/code/cse_0123456789abcdefghijkl"+n;
async function signedFixtures(){
  const pair=await generateKeyPair("RS256",{extractable:true}),other=await generateKeyPair("RS256",{extractable:true});
  const jwk={...await exportJWK(pair.publicKey),alg:"RS256",use:"sig",kid:"local-rsa-public"};
  const now=Math.floor(Date.now()/1000);
  const sign=async({issuer=ISSUER,aud=[AUD],sub=OWNER,email=EMAIL,type="app",
    iat=now-2,nbf=now-2,exp=now+600,key=pair.privateKey}={})=>
    new SignJWT({email,type}).setProtectedHeader({alg:"RS256",kid:jwk.kid})
      .setIssuer(issuer).setAudience(aud).setSubject(sub).setIssuedAt(iat)
      .setNotBefore(nbf).setExpirationTime(exp).sign(key);
  return {jwks:{keys:[jwk]},valid:await sign(),wrongEmail:await sign({email:"other@example.invalid"}),
    service:await sign({sub:""}),wrongAud:await sign({aud:["other-local-audience"]}),
    wrongIssuer:await sign({issuer:"https://other.cloudflareaccess.com"}),
    wrongType:await sign({type:"org"}),expired:await sign({iat:now-120,nbf:now-120,exp:now-1}),
    future:await sign({nbf:now+60}),forged:await sign({key:other.privateKey}),
    upperEmail:await sign({email:EMAIL.toUpperCase()}),
    differentSubject:await sign({sub:"other-signed-human"}),
    longSession:await sign({exp:now+86400*2}),multiAud:await sign({aud:[AUD,"other-local-audience"]})};
}
// The documented v5 conversion helper takes the prior option representation;
// the new constructor gets ONLY converted options. No automatic module graph.
function v5Options(options){
  const c={...convertV4MiniflareOptions(options),enableDevRegistry:false,
    unsafeEnableSharedStorage:false,telemetry:{enabled:false},
    unsafeLocalExplorer:false,unsafeObservability:false,unsafeInspectDurableObjects:false};
  const w=c.workers?.[0],manifest=w?.config?.manifest;
  // Refuse startup if the pinned version did not convert the isolated fixture
  // exactly: these checks are on local config, not a runtime/security claim.
  assert.equal(c.workers?.length,1);
  assert.equal(c.cf,false);assert.equal(c.host,"127.0.0.1");
  assert.equal(c.resourcePersistencePath,options.resourcePersistencePath);
  assert.equal(w?.dev?.unsafeRegisterWorker,false);
  assert.equal(w?.dev?.outboundService?.type,"fetcher");
  assert.equal(w.dev.outboundService.handler,options.outboundService);
  assert.equal(Object.keys(manifest?.modules??{}).length,1);
  assert.equal(manifest.modules[manifest.mainModule]?.type,"esm");
  if(options.durableObjects){
    assert.equal(w.config.exports?.CrewWardTestAOwner?.storage,"sqlite");
    assert.equal(w.config.env?.CREWWARD_TEST_A_OWNER?.exportName,"CrewWardTestAOwner");
    assert.equal(w.config.env.CREWWARD_TEST_A_OWNER.worker,w.config.name);
  }
  return c;
}
export async function runExactLocalRuntimeTests({bundlePath}){
  if(typeof bundlePath!=="string"||!bundlePath)throw Error("exact local fixture bundle required");
  const f=await signedFixtures(),root=await mkdtemp(join(tmpdir(),"crewward-test-a-v2-local-"));
  const outcomes=[];let live=[],unexpectedOutbound=0;
  const denyOutbound=async()=>{unexpectedOutbound++;return new MiniflareResponse("local fixture blocked outbound",{status:403});};
  const test=async(name,fn)=>{try{await fn();outcomes.push({name,passed:true});}
    catch(e){outcomes.push({name,passed:false,error:String(e).replaceAll(TOKEN,"[synthetic token]").replaceAll(URL,"[fixed synthetic URL]").replace(/eyJ[A-Za-z0-9_.-]{10,}/g,"[synthetic JWT]").slice(0,600)});}};
  const base={CREWWARD_TEST_A_ENABLED:"true",CREWWARD_TEST_A_ORIGIN:ORIGIN,
    CREWWARD_TEST_A_ACCESS_ISSUER:ISSUER,CREWWARD_TEST_A_ACCESS_AUD:AUD,
    CREWWARD_TEST_A_OWNER_EMAIL:EMAIL,CREWWARD_TEST_A_ROUTINE_ID:ID,
    CREWWARD_TEST_A_URL:URL,CREWWARD_TEST_A_TOKEN:TOKEN,TEST_A_LOCAL_ONLY:"SYNTHETIC-NO-NETWORK",
    TEST_A_SYNTHETIC_JWKS:JSON.stringify(f.jwks)};
  async function instance(scenario,persist,overrides={}){
    const entry=resolve(bundlePath);
    const mf=new Miniflare(v5Options({modules:[{type:"ESModule",path:entry}],modulesRoot:dirname(entry),
      unsafeRegisterWorker:false,
      compatibilityDate:"2026-07-30",cf:false,host:"127.0.0.1",port:0,
      outboundService:denyOutbound,bindings:{...base,TEST_A_SYNTHETIC_SCENARIO:scenario,...overrides},
      durableObjects:{CREWWARD_TEST_A_OWNER:{className:"CrewWardTestAOwner",useSQLite:true}},
      resourcePersistencePath:persist}));
    live.push(mf);await mf.ready;return mf;
  }
  async function dispose(mf){await mf.dispose();live=live.filter(x=>x!==mf);}
  async function req(mf,path,{method="GET",token=f.valid,payload,origin=ORIGIN}={}){
    const headers={};if(token)headers["cf-access-jwt-assertion"]=token;
    if(method==="POST"){headers.origin=origin;headers["content-type"]="application/json";}
    const r=await mf.dispatchFetch(ORIGIN+path,{method,redirect:"manual",headers,...(payload===undefined?{}:{body:JSON.stringify(payload)})});
    const text=await r.text();
    for(const x of [TOKEN,URL,"synthetic private provider detail",...Object.values(f).filter(v=>typeof v==="string")])
      assert.ok(!text.includes(x),"synthetic sensitive value appeared in response");
    return {status:r.status,headers:r.headers,text,json:()=>JSON.parse(text)};
  }
  const stats=async mf=>(await req(mf,STATS,{token:null})).json();
  const status=async(mf,o={})=>req(mf,GET,o);
  const post=async(mf,id,text=Q1,ack=null,o={})=>req(mf,POST,{method:"POST",
    payload:{version:2,requestId:id,text,...(ack===null?{}:{acknowledgesUnknown:ack})},...o});
  async function ledger(mf){
    const ns=await mf.getDurableObjectNamespace("CREWWARD_TEST_A_OWNER");
    const stub=ns.get(ns.idFromName(FIXED_NAME));
    return stub.inspectLocalLedger();
  }
  async function cleanLedger(mf){
    const l=await ledger(mf),raw=JSON.stringify(l);
    assert.ok(l&&!raw.includes(Q1)&&!raw.includes(Q2)&&!raw.includes(TOKEN)&&!raw.includes(URL)&&!raw.includes(EMAIL));
    return l;
  }
  try{
    const persistence=join(root,"success");
    let mf=await instance("success",persistence);
    await test("standard jose signed app token: wrong identity, claims, forged/expired/missing/service all refused",async()=>{
      for(const token of [null,f.wrongEmail,f.service,f.wrongAud,f.wrongIssuer,f.wrongType,f.expired,f.future,f.forged])
        assert.equal((await status(mf,{token})).status,403);
      assert.equal((await stats(mf)).providerCalls,0);
      assert.equal(await ledger(mf),undefined);
    });
    await test("plain denied HTML; valid case-insensitive email, different signed subject, normal expiry and multi-aud",async()=>{
      const denied=await req(mf,"/admin",{token:null});assert.equal(denied.status,403);
      assert.match(denied.headers.get("content-type"),/text\/html/);assert.match(denied.text,/Sign in/);assert.ok(denied.text.includes('name="viewport" content="width=device-width, initial-scale=1"'));
      for(const token of [f.upperEmail,f.differentSubject,f.longSession,f.multiAud]){
        const r=await status(mf,{token});assert.equal(r.status,200);assert.equal(r.json().state,"ready");}
      assert.equal(await ledger(mf),undefined);assert.equal((await stats(mf)).providerCalls,0);
    });
    await test("actual reviewed private entry/assets and repeated GET remain read-only",async()=>{
      const a=await req(mf,"/admin");assert.equal(a.status,200);assert.ok(a.headers.get("content-security-policy")?.includes("frame-ancestors 'none'"));
      assert.equal(a.headers.get("cache-control"),"no-store, private");
      for(let i=0;i<3;i++){const r=await status(mf);assert.equal(r.json().state,"ready");assert.equal(r.json().receipt,null);}
      assert.equal(await ledger(mf),undefined);assert.equal((await req(mf,"/standalone/index.html")).status,404);assert.equal((await req(mf,"/__local-fixture/ledger")).status,404);
    });
    await test("extra payload, origin or invalid text rejected before provider or ledger",async()=>{
      const extra=await req(mf,POST,{method:"POST",payload:{version:2,requestId:A,text:Q1,url:"other"}});
      assert.equal(extra.status,400);assert.equal((await post(mf,A,Q1,null,{origin:"https://other.example.invalid"})).status,403);
      assert.equal((await post(mf,A,"a".repeat(1001))).status,400);assert.equal(await ledger(mf),undefined);
      assert.equal((await stats(mf)).providerCalls,0);
    });
    await test("future phone clock reported definitely not sent, exact receipt, no ledger or provider",async()=>{
      const ahead=id("abcdefghijklmnopqrstuv",Date.now()+600000);
      const r=await post(mf,ahead);assert.equal(r.status,400);
      assert.deepEqual(r.json(),{version:2,feature:"claude-test-a",available:true,error:"request-clock-ahead",requestId:ahead});
      assert.equal(await ledger(mf),undefined);assert.equal((await stats(mf)).providerCalls,0);
    });
    await test("actual concurrent same-ID HTTP/SQLite claims: one typed provider call, canonical link",async()=>{
      const [a,b]=await Promise.all([post(mf,A,Q1),post(mf,A,Q1)]);
      for(const v of [a,b]){assert.equal(v.status,200);assert.ok(["pending","launched"].includes(v.json().state));}
      const c=(await status(mf)).json();assert.equal(c.state,"launched");assert.equal(c.sessionUrl,link(1));
      const n=await stats(mf);assert.equal(n.providerCalls,1);assert.equal(n.firstQuestion,1);assert.equal(n.badRequests,0);
      await cleanLedger(mf);
    });
    await test("terminal allows second distinct explicit question; old/mismatch never reissues; no plaintext",async()=>{
      assert.equal((await post(mf,A,Q2)).status,409);
      assert.equal((await post(mf,B,Q2)).json().sessionUrl,link(2));
      assert.equal((await post(mf,A,Q1)).status,409);
      const n=await stats(mf);assert.equal(n.providerCalls,2);assert.equal(n.secondQuestion,1);
      const l=await cleanLedger(mf);assert.ok(l.tombstones.includes(A));assert.equal(l.current.id,B);
    });
    await test("restart same SQLite directory retains terminal link/tombstones and no repeat",async()=>{
      await dispose(mf);mf=await instance("success",persistence);
      const c=(await status(mf,{token:f.differentSubject})).json();assert.equal(c.sessionUrl,link(2));
      assert.equal((await post(mf,B,Q2)).json().sessionUrl,link(2));
      assert.equal((await post(mf,A,Q1)).status,409);assert.equal((await stats(mf)).providerCalls,0);
    });
    await dispose(mf);
    await test("absent-ID explicit ACK creates tombstone, delayed original blocked, earlier terminal also allowed",async()=>{
      const x=await instance("success",join(root,"absent"));
      try{assert.equal((await post(x,B,Q2,A)).json().state,"launched");
        assert.equal((await post(x,A,Q1)).status,409);
        assert.equal((await post(x,D,Q1,C)).json().state,"launched");
        assert.equal((await post(x,C,Q2)).status,409);
        const l=await cleanLedger(x);assert.ok(l.tombstones.includes(A)&&l.tombstones.includes(C));
        assert.equal((await stats(x)).providerCalls,2);
      }finally{await dispose(x);}
    });
    await test("pending blocks even ACK; timeout unknown requires exact deliberate different-ID acknowledgement",async()=>{
      const x=await instance("timeout-once",join(root,"timeout"));
      try{
        const p=post(x,A,Q1);let seen=false;
        for(let i=0;i<30;i++){const r=(await status(x)).json();if(r.state==="pending"){seen=true;break;}
          await new Promise(r=>setTimeout(r,30));}
        assert.ok(seen,"pending not observed");
        assert.equal((await post(x,B,Q2,A)).status,409);assert.equal((await p).json().state,"unknown");
        assert.equal((await post(x,B,Q2)).status,409);assert.equal((await post(x,B,Q2,C)).status,409);
        assert.equal((await post(x,B,Q2,A)).json().state,"launched");
        assert.equal((await post(x,A,Q1)).status,409);
        const n=await stats(x);assert.equal(n.providerCalls,2);assert.equal(n.providerAborts,1);await cleanLedger(x);
      }finally{await dispose(x);}
    });
    await test("definite rejection permits new explicit question without acknowledgement",async()=>{
      const x=await instance("reject-once",join(root,"rejected"));
      try{assert.equal((await post(x,A,Q1)).json().state,"rejected");
        assert.equal((await post(x,B,Q2)).json().state,"launched");assert.equal((await stats(x)).providerCalls,2);}
      finally{await dispose(x);}
    });
    await test("rolling pilot cap recovers only after the safe window, stale original remains blocked",async()=>{
      const persist=join(root,"cap"); let x=await instance("success",persist);
      try{for(let i=0;i<32;i++)assert.equal((await post(x,id("abcdefghijklmnop"+String(i).padStart(6,"0")),Q1)).json().state,"launched");
        assert.equal((await status(x)).json().canSubmit,false);
        const r=await post(x,id("abcdefghijklmnop999999"),Q2);assert.equal(r.status,409);assert.equal(r.json().error,"pilot-cap-reached");
        assert.equal((await stats(x)).providerCalls,32);
        await dispose(x);x=await instance("success",persist,{TEST_A_SYNTHETIC_TIME_OFFSET:"86400001"});
        assert.equal((await status(x,{token:f.longSession})).json().canSubmit,undefined);
        assert.equal((await post(x,id("newly-created-question0",Date.now()+day+1),Q2,null,{token:f.longSession})).json().state,"launched");
        assert.equal((await post(x,id("abcdefghijklmnop000000"),Q1,null,{token:f.longSession})).status,409);
        assert.equal((await stats(x)).providerCalls,1);}
      finally{await dispose(x);}
    });
    await test("documented session_ links accepted through real Worker with synthetic provider reply",async()=>{
      const x=await instance("documented-session",join(root,"documented-session"));
      try{const r=(await post(x,A,Q1)).json();assert.equal(r.state,"launched");
        assert.equal(r.sessionUrl,"https://claude.ai/code/session_0123456789abcdefghijkl1");
        assert.equal((await status(x)).json().sessionUrl,r.sessionUrl);assert.equal((await stats(x)).providerCalls,1);
      }finally{await dispose(x);}
    });
    await test("disabled deployment and manual redirect unknown with no repeat",async()=>{
      const off=await instance("success",join(root,"disabled"),{CREWWARD_TEST_A_ENABLED:"false"});
      try{assert.equal((await status(off)).status,503);assert.equal((await stats(off)).providerCalls,0);}finally{await dispose(off);}
      const x=await instance("redirect",join(root,"redirect"));
      try{assert.equal((await post(x,A,Q1)).json().state,"unknown");
        assert.equal((await post(x,A,Q1)).json().state,"unknown");assert.equal((await stats(x)).providerCalls,1);}
      finally{await dispose(x);}
    });
    await test("public JWKS redirect mock fails closed; no provider or ledger",async()=>{
      const x=await instance("jwks-redirect",join(root,"keys"));
      try{assert.equal((await status(x)).status,403);const n=await stats(x);assert.equal(n.publicKeys,1);
        assert.equal(n.providerCalls,0);assert.equal(await ledger(x),undefined);}
      finally{await dispose(x);}
    });
    await test("native Workerd manual redirect via strict local outboundService, no external network",async()=>{
      let outbound=0;
      const x=new Miniflare(v5Options({cf:false,host:"127.0.0.1",port:0,unsafeRegisterWorker:false,
        compatibilityDate:"2026-07-30",
        outboundService:async request=>{
          outbound++;assert.equal(request.url,"https://redirect-fixture.invalid/start");
          assert.equal(request.method,"POST");assert.equal(request.headers.get("authorization"),"Bearer synthetic-only");
          return new MiniflareResponse("",{status:307,headers:{location:"https://unfollowed-fixture.invalid/next"}});
        },modules:[{type:"ESModule",path:"native-redirect-fixture.mjs",contents:`export default {async fetch(){
          const r=await fetch("https://redirect-fixture.invalid/start",{method:"POST",redirect:"manual",
            headers:{authorization:"Bearer synthetic-only"}});
          return new Response(JSON.stringify({status:r.status,url:r.url,redirected:r.redirected,
            location:r.headers.get("location")}));}}`}]}));
      live.push(x);
      try{const r=await x.dispatchFetch("http://local.example.invalid/",{redirect:"manual"});const b=await r.json();
        assert.equal(b.status,307);assert.equal(b.redirected,false);
        assert.equal(b.url,"https://redirect-fixture.invalid/start");
        assert.equal(b.location,"https://unfollowed-fixture.invalid/next");assert.equal(outbound,1);
      }finally{await dispose(x);}
    });
    await test("all fixture Worker native outbound requests are blocked and none occurred",async()=>{assert.equal(unexpectedOutbound,0);});
  }finally{
    for(const x of live)try{await x.dispose();}catch{}
    await rm(root,{recursive:true,force:true});
  }
  return outcomes;
}
