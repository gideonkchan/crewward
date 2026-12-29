// Offline deterministic tests for entry config and bounded public JWKS adapter.
// Cryptographic functions and transports here are fake; local Workerd runner
// uses standard jose signed synthetic fixtures for actual signature verification.
import {createHash} from "node:crypto";
const ORIGIN="https://crew.example.invalid",ISSUER="https://local-test.cloudflareaccess.com",
  AUD="audience-for-local-test",EMAIL="owner@example.invalid",ID="trig_abcdefghijklmnopqrst";
const FIRE="https://api.anthropic.com/v1/claude_code/routines/"+ID+"/fire",
  TOKEN="sk-ant-oat01-SYNTHETIC-NOT-A-SECRET",ENDPOINT=ISSUER+"/cdn-cgi/access/certs";
const CONFIG={CREWWARD_TEST_A_ENABLED:"true",CREWWARD_TEST_A_ORIGIN:ORIGIN,
  CREWWARD_TEST_A_ACCESS_ISSUER:ISSUER,CREWWARD_TEST_A_ACCESS_AUD:AUD,
  CREWWARD_TEST_A_OWNER_EMAIL:EMAIL,CREWWARD_TEST_A_ROUTINE_ID:ID,CREWWARD_TEST_A_URL:FIRE,
  CREWWARD_TEST_A_TOKEN:TOKEN};
const KEY={kty:"RSA",alg:"RS256",use:"sig",kid:"synthetic-key-id",n:"A".repeat(342),e:"AQAB"};
const EXPECTED={issuer:ISSUER,audience:AUD,algorithms:["RS256"],clockTolerance:0};
const equal=(a,b)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error("assertion mismatch");};
const assert=v=>{if(!v)throw Error("assertion failure");};
const rejects=async f=>{let x;try{await f();}catch(e){x=e;}assert(x);equal(String(x),"Error: private Test A unavailable");};
const bytes=s=>Uint8Array.from(Array.from(s,x=>x.charCodeAt(0)));
const decode=a=>{if(a.some(x=>x>127))throw Error("invalid synthetic UTF-8");return String.fromCharCode(...a);};
function fakeUrl(v){
 const m=/^(https:\/\/([^/?#]+))(\/[^?#]*)?(\?[^#]*)?(#.*)?$/.exec(v);
 if(!m)throw Error("invalid synthetic URL");return {origin:m[1],protocol:"https:",hostname:m[2],
  pathname:m[3]??"/",search:m[4]??"",hash:m[5]??"",port:m[2].includes(":")?"443":"",
  username:m[2].includes("@")?"user":"",password:""};
}
function response({status=200,url=ENDPOINT,redirected=false,payload={keys:[KEY]},headers={},chunks}={}){
 const h={"content-type":"application/json",...headers};let i=0;const arr=chunks??[bytes(JSON.stringify(payload))];
 return {status,url,redirected,headers:{get:k=>h[k]??null},body:{getReader:()=>({
  read:async()=>i<arr.length?{done:false,value:arr[i++]}:{done:true},releaseLock:()=>{},cancel:async()=>{}
 })}};
}
function fixture(create,overrides={}){
 let timer,aborts=0,clears=0,calls=[],verified=0,t=1000;
 const deps={issuer:ISSUER,audience:AUD,fetchPublicKeys:async(url,init)=>{
  calls.push({url,init});return overrides.reply?overrides.reply():response();},
  createLocalJWKSet:keys=>({keys}),jwtVerify:async(token,resolver,opts)=>{
   verified++;if(token==="wrong")throw Error("synthetic private assertion detail");
   equal(resolver.keys.keys,[KEY]);equal(opts.issuer,ISSUER);equal(opts.audience,AUD);
   equal(opts.algorithms,["RS256"]);equal(opts.clockTolerance,0);return {verified:true};
  },makeAbortController:()=>({signal:{test:true},abort:()=>{aborts++;}}),
  scheduleTimeout:(cb,ms)=>{equal(ms,3000);timer=cb;return 1;},cancelTimeout:id=>{equal(id,1);clears++;},
  decodeUtf8:decode,now:()=>t,...overrides.deps};
 return {verify:create(deps),calls:()=>calls,verified:()=>verified,aborts:()=>aborts,clears:()=>clears,
   jump:v=>{t+=v;},timeout:()=>timer()};
}
export async function runTests({readTestAConfig,createPublicJwksVerifier,createEntryRuntime,createQuestionStore,FIXED_DO_NAME}){
 const result=[];
 async function test(name,fn){try{await fn();result.push({name,passed:true});}catch(e){result.push({name,passed:false,error:String(e)});}}
 const fx=x=>fixture(createPublicJwksVerifier,x);
 await test("fixed server config accepts only exact enabled owner/task and endpoint",async()=>{
  const c=readTestAConfig(CONFIG,fakeUrl);assert(c);equal(c.fireUrl,FIRE);
  const padded=Object.fromEntries(Object.entries(CONFIG).map(([k,v])=>[k," \t"+v+(["CREWWARD_TEST_A_ORIGIN","CREWWARD_TEST_A_ACCESS_ISSUER","CREWWARD_TEST_A_URL"].includes(k)?"/":"")+"\r\n"]));
  equal(readTestAConfig(padded,fakeUrl),c);
  for(const extra of ["/other","//","/?x","/@x"])equal(readTestAConfig({...CONFIG,CREWWARD_TEST_A_URL:FIRE+extra},fakeUrl),null);
  for(const o of [{CREWWARD_TEST_A_ENABLED:"false"},{CREWWARD_TEST_A_URL:FIRE+"?x"},
   {CREWWARD_TEST_A_URL:FIRE.replace("api.anthropic.com","other.invalid")},
   {CREWWARD_TEST_A_ORIGIN:"https://crew.example.invalid:443"},{CREWWARD_TEST_A_ACCESS_ISSUER:"https://other.invalid"},
   {CREWWARD_TEST_A_OWNER_EMAIL:"*@example.invalid"},{CREWWARD_TEST_A_ACCESS_AUD:"short"},{CREWWARD_TEST_A_TOKEN:"plain"}]){
    equal(readTestAConfig({...CONFIG,...o},fakeUrl),null);
  }
  for(const suffix of ["\u2028","\u2029","\u0000"]){
    for(const k of ["CREWWARD_TEST_A_ROUTINE_ID","CREWWARD_TEST_A_ACCESS_AUD","CREWWARD_TEST_A_TOKEN","CREWWARD_TEST_A_OWNER_EMAIL"]){
      const v={...CONFIG,[k]:CONFIG[k]+suffix};
      if(k==="CREWWARD_TEST_A_ROUTINE_ID")v.CREWWARD_TEST_A_URL=FIRE.replace(ID,ID+suffix);
      equal(readTestAConfig(v,fakeUrl),null);
    }
  }
 });
 await test("exact public key destination, no auth or body, local resolver and fixed jose options",async()=>{
  const f=fx();equal(await f.verify("valid",EXPECTED),{verified:true});const [c]=f.calls();
  equal(c.url,ENDPOINT);equal(c.init,{method:"GET",redirect:"manual",cache:"no-store",signal:{test:true},headers:{accept:"application/json"}});
  equal(f.calls().length,1);equal(f.clears(),1);equal(f.aborts(),0);
 });
 await test("cached resolver does not refresh for arbitrary bad assertion; expiry refreshes independently",async()=>{
  const f=fx();await f.verify("valid",EXPECTED);await rejects(()=>f.verify("wrong",EXPECTED));
  equal(f.calls().length,1);f.jump(300001);await f.verify("valid",EXPECTED);equal(f.calls().length,2);
 });
 await test("caller expected issuer/aud/algorithm mismatch cannot choose another JWKS destination",async()=>{
  const f=fx();for(const o of [{issuer:"https://evil.invalid"},{audience:"other"},{algorithms:["HS256"]},{clockTolerance:10}]){
    await rejects(()=>f.verify("valid",{...EXPECTED,...o}));}equal(f.calls().length,0);
 });
 await test("redirect, wrong final URL, location, malformed or private key set fails closed",async()=>{
  for(const cfg of [{status:307,headers:{location:"https://other.invalid"}},
    {status:200,redirected:true},{url:"https://other.invalid"},{headers:{location:ENDPOINT}},
    {payload:{keys:[KEY,KEY]}},{payload:{keys:[{...KEY,d:"synthetic-private"}]}},
    {payload:{keys:[{...KEY,kty:"oct"}]}},{payload:{keys:[]}},{payload:{keys:Array.from({length:9},(_,i)=>({...KEY,kid:"key"+i}))}},
    {chunks:[new Uint8Array(32769)]},{headers:{"content-length":"32769"}},{headers:{"content-type":"text/html"}}]){
      const f=fx({reply:async()=>response(cfg)});await rejects(()=>f.verify("valid",EXPECTED));equal(f.verified(),0);
  }
  for(const suffix of ["\n","\r","\u2028","\u2029"]){
    const f=fx({reply:async()=>response({payload:{keys:[{...KEY,kid:KEY.kid+suffix}]}})});
    await rejects(()=>f.verify("valid",EXPECTED));equal(f.verified(),0);
  }
 });
 await test("concurrent unknown-key checks use one bounded public load, no stale key after failed refresh",async()=>{
  let n=0;const f=fx({reply:async()=>{n++;if(n>1)throw Error("public keys failure");return response();}});
  await Promise.all([f.verify("valid",EXPECTED),f.verify("valid",EXPECTED)]);equal(f.calls().length,1);
  f.jump(300001);await rejects(()=>f.verify("valid",EXPECTED));equal(f.verified(),2);equal(f.calls().length,2);
 });
 await test("timeout aborts public fetch and returns only generic error",async()=>{
  let reached;const ready=new Promise(r=>{reached=r;});
  const f=fx({reply:async()=>{reached();return new Promise(()=>{});}});
  const p=f.verify("valid",EXPECTED);await ready;f.timeout();await rejects(()=>p);equal(f.aborts(),1);equal(f.verified(),0);
 });
 await test("entry missing signed assertion or bad exact origin denies before egress/DO/manifest",async()=>{
  let network=0,store=0;const runtime=createEntryRuntime({reviewedManifest:[],entries:[],digestHex:async b=>createHash("sha256").update(b).digest("hex"),
    makeResponse:(body,init)=>({body,status:init.status,headers:init.headers}),parseUrl:fakeUrl,
    fetchPublicKeys:()=>{network++;throw Error("unexpected");},fetchProvider:()=>{network++;throw Error("unexpected");},
    createLocalJWKSet:()=>{throw Error("unexpected");},jwtVerify:()=>{throw Error("unexpected");},
    makeAbortController:()=>{throw Error("unexpected");},scheduleTimeout:()=>{},cancelTimeout:()=>{},decodeUtf8:decode,
    now:()=>1000,encodeUtf8:bytes});
  const env={...CONFIG,CREWWARD_TEST_A_OWNER:{getByName:()=>{store++;throw Error("unexpected");}}};
  const denied=await runtime.fetch({url:ORIGIN+"/admin",headers:{get:()=>null}},env);equal(denied.status,403);
  assert(denied.body.includes('name="viewport" content="width=device-width, initial-scale=1"'));
  equal((await runtime.fetch({url:"https://other.invalid/admin"},env)).status,403);
  equal((await runtime.fetch({url:ORIGIN+"/admin"},{...env,CREWWARD_TEST_A_ENABLED:"false"})).status,503);
  equal(network,0);equal(store,0);
 });
 await test("full v2 entry composition through actual Node HTTP, fake JOSE/public/provider and no plaintext ledger",async()=>{
  const rows=new Map();let writes=0,calls=0,keys=0,wire=[];
  const storage={kv:{get:k=>rows.get(k),put:(k,v)=>{writes++;rows.set(k,v);}},
    transactionSync:fn=>fn(),sync:async()=>{}};
  const T=1700000000000;
  const store=createQuestionStore(storage,createHash("sha256").update("crewward-test-a-owner\0"+EMAIL).digest("hex"));
  const entryPath="/standalone/index.html",data=bytes("<html>private</html>");
  const digestHex=async b=>createHash("sha256").update(b).digest("hex");
  const rtime=createEntryRuntime({reviewedManifest:[{path:entryPath,size:data.length,
    mime:"text/html; charset=utf-8",sha256:await digestHex(data)}],entries:[{path:entryPath,bytes:data}],
    digestHex,makeResponse:(b,o)=>new Response(b,o),parseUrl:x=>new URL(x),
    fetchPublicKeys:async(url,init)=>{keys++;equal(url,ENDPOINT);equal(init.headers,{accept:"application/json"});return response();},
    fetchProvider:async(url,init)=>{calls++;equal(url,FIRE);wire.push(JSON.parse(init.body));
      return {status:200,url:FIRE,redirected:false,headers:new Headers({"content-type":"application/json"}),
        body:new Response(JSON.stringify({type:"routine_fire",claude_code_session_id:"cse_abcdefghijklmnopqrst",
          claude_code_session_url:"https://claude.ai/code/cse_abcdefghijklmnopqrst"})).body};},
    createLocalJWKSet:keys=>keys,jwtVerify:async(token,keys,opts)=>{
      equal(token,"synthetic-assertion");equal(opts.issuer,ISSUER);equal(opts.audience,AUD);
      return {protectedHeader:{alg:"RS256",kid:"key"},payload:{iss:ISSUER,aud:[AUD],
        sub:"different-signed-human",email:EMAIL.toUpperCase(),type:"app",nbf:T/1000-10,exp:T/1000+9000000}};},
    makeAbortController:()=>new AbortController(),scheduleTimeout:(fn,ms)=>setTimeout(fn,ms),
    cancelTimeout:id=>clearTimeout(id),decodeUtf8:a=>new TextDecoder("utf-8",{fatal:true}).decode(a),
    encodeUtf8:x=>new TextEncoder().encode(x),now:()=>T});
  const env={...CONFIG,CREWWARD_TEST_A_OWNER:{getByName:name=>{equal(name,FIXED_DO_NAME);return store;}}};
  const req=(path,method="GET",b)=>new Request(ORIGIN+path,{method,
    headers:{"cf-access-jwt-assertion":"synthetic-assertion",...(method==="POST"?{origin:ORIGIN,"content-type":"application/json"}:{})},
    ...(b===undefined?{}:{body:JSON.stringify(b)})});
  const get=await rtime.fetch(req("/api/claude-test-a/status"),env);equal((await get.json()).state,"ready");
  equal(writes,0);equal(calls,0);equal(keys,1);
  let observed={receipt:null,answerState:'none'};
  for(const [id,text] of [["abcdefghijklmnopqrstuv","what is 31 plus 27?"],["ZYXWVUTSRQPONMLKJIHGFE","Exact second question"]]){
    const r=await rtime.fetch(req("/api/claude-test-a/launch","POST",{version:2,requestId:`q2_${T}_${id}`,text,observed}),env);
    equal(r.status,200);const b=await r.json();equal(b.state,"launched");observed={receipt:b.receipt,answerState:b.answer?.state??'none'};}
  equal(wire,[{text:"what is 31 plus 27?"},{text:"Exact second question"}]);equal(calls,2);equal(keys,1);
  const stored=JSON.stringify([...rows]);assert(!stored.includes("what is 31 plus 27?")&&!stored.includes("Exact second question")&&!stored.includes(EMAIL));
 });
 return result;
}
