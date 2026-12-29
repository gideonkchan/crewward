import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
const ORIGIN="https://crew.example.invalid",ISSUER="https://local-test.cloudflareaccess.com",
  AUD="audience-for-local-test",EMAIL="owner@example.invalid",OWNER=createHash("sha256").update("crewward-test-a-owner\0"+EMAIL).digest("hex");
const T=1700000000000, id=s=>`q2_${T}_${s}`;
const A=id("abcdefghijklmnopqrstuv"),B=id("ZYXWVUTSRQPONMLKJIHGFE"),C=id("another-request-id-0001");
const Q1="what is 31 plus 27?",Q2="  \u4f60\u597d\n \ud83c\udf1e? ";
const SID="cse_0123456789abcdefghijkl",LINK="https://claude.ai/code/"+SID;
const STARTED={kind:"confirmedStarted",payload:{type:"routine_fire",
  claude_code_session_id:SID,claude_code_session_url:LINK}};
const GET="/api/claude-test-a/status",POST="/api/claude-test-a/launch";
function sqlite(){
 const db=new DatabaseSync(":memory:");db.exec("CREATE TABLE kv (k TEXT PRIMARY KEY,v TEXT NOT NULL)");
 let syncFail=false,writes=0,transactions=0;
 return {kv:{get:k=>{const r=db.prepare("SELECT v FROM kv WHERE k=?").get(k);return r?JSON.parse(r.v):undefined;},
   put:(k,v)=>{writes++;db.prepare("INSERT INTO kv VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(k,JSON.stringify(v));}},
   transactionSync(fn){transactions++;db.exec("BEGIN IMMEDIATE");try{const r=fn();db.exec("COMMIT");return r;}
     catch(e){db.exec("ROLLBACK");throw e;}},
   sync:async()=>{if(syncFail)throw Error("ambiguous");},failSync:v=>{syncFail=v;},writes:()=>writes,
   transactions:()=>transactions,raw:()=>JSON.stringify(db.prepare("SELECT k,v FROM kv").all())};
}
export async function runTests({createAccessVerifier,createPrivateTestAWorker,ownerKeyFor,createQuestionStore}){
 const results=[];
 async function test(name,fn){try{await fn();results.push({name,passed:true});}catch(e){results.push({name,passed:false,error:String(e)});}}
 function fixture(overrides={}){
   let t=T,enabled=true,badsig=false,calls=[],checks=0,assets=0;
   let p={iss:ISSUER,aud:[AUD],email:EMAIL,sub:"verified-human",exp:T/1000+9000000,nbf:T/1000-10,type:"app"};
   const jwtVerify=async(token,o)=>{checks++;assert.equal(token,"synthetic-assertion");
     assert.equal(o.issuer,ISSUER);assert.equal(o.audience,AUD);assert.deepEqual(o.algorithms,["RS256"]);
     if(badsig)throw Error("wrong signature");return {protectedHeader:{alg:"RS256",kid:"key"},payload:p};};
   const now=()=>t,verifyOwner=createAccessVerifier({issuer:ISSUER,audience:AUD,ownerEmail:EMAIL,jwtVerify,now,digestOwner:async x=>createHash("sha256").update("crewward-test-a-owner\0"+x).digest("hex")});
   const storage=sqlite(),store=createQuestionStore(storage,OWNER);
   const deps={origin:ORIGIN,ownerKey:OWNER,verifyOwner,configured:async()=>enabled,store,now,
     digestQuestion:async(id,text)=>createHash("sha256").update(id+"\0"+text).digest("hex"),
     dispatchQuestion:async(q,...extra)=>{assert.equal(extra.length,0);calls.push(q);return STARTED;},
     assetPaths:["/assets/private-1.js","/assets/private-2.css"],
     serveAsset:async path=>{assets++;return new Response("private fixture",{headers:{
       "content-type":path.endsWith(".js")?"application/javascript":path.endsWith(".css")?"text/css":"text/html",
       "set-cookie":"discard=1"}});},pendingMs:500,visibleMs:5000,...overrides};
   const handle=createPrivateTestAWorker(deps);
   const req=(path,method="GET",body,extra={})=>new Request(path.startsWith("https://")?path:ORIGIN+path,
     {method,...(body===undefined?{}:{body}),headers:{"cf-access-jwt-assertion":"synthetic-assertion",
       ...(method==="POST"?{origin:ORIGIN,"content-type":"application/json"}:{}),...extra}});
   return {handle,req,deps,store,storage,calls:()=>calls,checks:()=>checks,assets:()=>assets,
     claims:v=>{p={...p,...v};},enabled:v=>{enabled=v;},badsig:v=>{badsig=v;},jump:v=>{t+=v;}};
 }
 const seen=new WeakMap(),empty={receipt:null,answerState:"none"};
 const observe=async(f,r)=>{const b=await r.clone().json();if(b.available===true&&Object.hasOwn(b,"receipt"))
   seen.set(f,{receipt:b.receipt,answerState:b.answer?.state??"none"});return r;};
 const stat=async f=>observe(f,await f.handle(f.req(GET)));
 const post=async(f,id=A,text=Q1,ack=null,observed=seen.get(f)??empty)=>observe(f,await f.handle(f.req(POST,"POST",JSON.stringify({version:2,requestId:id,text,
   ...(observed===false?{}:{observed}),...(ack===null?{}:{acknowledgesUnknown:ack})}))));
 const body=r=>r.json();
 await test("signed app exact email case-insensitive, actual normal expiry, no ctx or guessed subject",async()=>{
   const f=fixture();f.claims({email:"OWNER@EXAMPLE.INVALID",sub:"other-verified-human-subject",aud:AUD});
   assert.equal(ownerKeyFor("OWNER@EXAMPLE.INVALID"),EMAIL);
   assert.equal((await stat(f)).status,200);assert.equal(f.storage.writes(),0);
 });
 await test("invalid signed issuer/audience/email/service/type/expiry/nbf/bad signature deny",async()=>{
   for(const p of [{iss:"https://other.invalid"},{aud:["wrong"]},{email:"other@example.invalid"},
     {sub:""},{service_token_status:true},{service_token_id:"x"},{type:"org"},{exp:T/1000},{nbf:T/1000+1}]){
     const f=fixture();f.claims(p);assert.equal((await stat(f)).status,403);assert.equal(f.storage.writes(),0);}
   const g=fixture();g.badsig(true);assert.equal((await stat(g)).status,403);
 });
 await test("denied admin returns readable private HTML, API bounded JSON; no leaked assertions",async()=>{
   const f=fixture();f.badsig(true);
   const a=await f.handle(f.req("/admin"));assert.equal(a.status,403);
   assert.match(a.headers.get("content-type"),/text\/html/);const html=await a.text();assert.match(html,/Sign in/);assert.ok(html.includes('name="viewport" content="width=device-width, initial-scale=1"'));
   const b=await stat(f);assert.equal(b.status,403);assert.deepEqual(await b.json(),{version:2,feature:"claude-test-a",available:false});
 });
 await test("protected entry and exact assets, unknown paths deny; opening no SQLite writes",async()=>{
   const f=fixture();for(const p of ["/admin","/admin/","/assets/private-1.js","/assets/private-2.css"]){
     const r=await f.handle(f.req(p));assert.equal(r.status,200);assert.equal(r.headers.get("set-cookie"),null);}
   assert.equal((await f.handle(f.req("/standalone/index.html"))).status,404);
   assert.equal((await body(await stat(f))).state,"ready");assert.equal(f.storage.writes(),0);assert.equal(f.storage.transactions(),0);
   f.jump(5001);assert.equal((await body(await stat(f))).state,"ready");assert.equal(f.storage.writes(),0);
 });
 await test("exact typed questions through real HTTP + SQLite; terminal allows new, no plaintext durable rows",async()=>{
   const f=fixture();assert.equal((await body(await post(f,A,Q1))).state,"launched");
   assert.equal((await body(await post(f,B,Q2))).sessionUrl,LINK);
   assert.deepEqual(f.calls(),[Q1,Q2]);assert.ok(!f.storage.raw().includes(Q1)&&!f.storage.raw().includes(Q2)&&!f.storage.raw().includes(EMAIL));
   assert.equal((await post(f,A,Q1)).status,409);assert.equal((await post(f,B,Q1)).status,409);
   assert.deepEqual(f.calls(),[Q1,Q2]);
 });
 await test("canonical JSON duplicate keys, extra fields, oversize, controls, cross-site and wrong MIME reject",async()=>{
   const f=fixture();for(const b of [JSON.stringify({version:2,requestId:A,text:Q1,url:"x"}),
     '{"version":2,"requestId":"'+A+'","requestId":"'+B+'","text":"x"}',
     JSON.stringify({version:2,requestId:A,text:"x".repeat(1001)}),
     JSON.stringify({version:2,requestId:A,text:"a\r"}),"x".repeat(8193)])
     assert.equal((await f.handle(f.req(POST,"POST",b))).status,400);
   const q=JSON.stringify({version:2,requestId:A,text:Q1});
   for(const headers of [{origin:"https://other.invalid"},{"sec-fetch-site":"cross-site"},{"content-type":"text/plain"}])
     assert.equal((await f.handle(f.req(POST,"POST",q,headers))).status,403);
   assert.equal(f.storage.writes(),0);assert.deepEqual(f.calls(),[]);
 });
 await test("concurrent HTTP same ID reads pending; different/ACK while pending blocked",async()=>{
   let release,entered,n=0;const wait=new Promise(r=>{release=r;});const reached=new Promise(r=>{entered=r;});
   const f=fixture({dispatchQuestion:async()=>{n++;entered();await wait;return STARTED;}});
   const p=post(f,A);await reached;assert.equal((await body(await post(f,A))).state,"pending");
   assert.equal((await post(f,B,Q2)).status,409);assert.equal((await post(f,B,Q2,A)).status,409);
   release();assert.equal((await body(await p)).state,"launched");assert.equal(n,1);
 });
 await test("explicit absent-ID ACK atomically tombstones delayed old HTTP send using actual SQLite",async()=>{
   const f=fixture();assert.equal((await body(await post(f,B,Q2,A))).state,"launched");
   assert.equal((await post(f,A,Q1)).status,409);assert.deepEqual(f.calls(),[Q2]);
   const reopened=createQuestionStore(f.storage,OWNER);assert.equal((await reopened.read(OWNER,T)).current.id,B);
 });
 await test("sync failure preserves pending and no call; manual unknown ACK required",async()=>{
   const f=fixture();f.storage.failSync(true);assert.equal((await post(f,A)).status,503);
   assert.deepEqual(f.calls(),[]);f.storage.failSync(false);f.jump(501);
   assert.equal((await body(await stat(f))).state,"unknown");assert.equal((await post(f,B,Q2)).status,409);
   assert.equal((await body(await post(f,B,Q2,A))).state,"launched");assert.deepEqual(f.calls(),[Q2]);
 });
 await test("disabled/private setup and alternate origin deny without provider",async()=>{
   const f=fixture();f.enabled(false);assert.equal((await f.handle(f.req("/admin"))).status,503);
   assert.match(await (await f.handle(f.req("/admin"))).text(),/not available/);
   const g=fixture();assert.equal((await g.handle(g.req("https://other.invalid/admin"))).status,403);
   assert.deepEqual(g.calls(),[]);
 });
 await test("future clock error through real HTTP is explicit for attempted ID and read-only",async()=>{
 const ahead=`q2_${T+300001}_abcdefghijklmnopqrstuv`,buildId="a".repeat(64);
 const expected={version:2,feature:"claude-test-a",available:true,error:"request-clock-ahead",requestId:ahead};
 for(const legacy of [false,true]){
   const f=fixture({buildId});
   const r=await post(f,ahead,Q1,null,legacy?false:{receipt:null,answerState:"none"});assert.equal(r.status,400);
   assert.deepEqual(await r.json(),expected);assert.equal(f.storage.writes(),0);assert.deepEqual(f.calls(),[]);
   assert.equal((await body(await stat(f))).buildId,buildId);
   // A previously uncertain receipt must survive even the older payload shape.
   f.storage.failSync(true);assert.equal((await post(f,A)).status,503);f.storage.failSync(false);f.jump(501);
   assert.equal((await body(await stat(f))).state,"unknown");
   const before=f.storage.raw(),writes=f.storage.writes(),future=`q2_${T+301000}_abcdefghijklmnopqrstuv`;
   const ack=await post(f,future,Q2,A,legacy?false:{receipt:A,answerState:"none"});assert.equal(ack.status,400);
   assert.deepEqual(await ack.json(),{...expected,requestId:future});assert.equal(f.storage.raw(),before);
   assert.equal(f.storage.writes(),writes);assert.deepEqual(f.calls(),[]);
   assert.equal((await body(await stat(f))).receipt,A);
 }
 });
 await test("real HTTP and SQLite reject stale/null new observations without mutation; legacy same-ID still reads",async()=>{
   for(const first of [A,B]){
     const f=fixture(),other=first===A?B:A,empty={receipt:null,answerState:"none"};
     assert.equal((await post(f,first,Q1,null,empty)).status,200);
     const before=f.storage.raw(),writes=f.storage.writes();
     const stale=await body(await post(f,other,Q2,null,empty));assert.equal(stale.error,"launch-observation-stale");assert.equal(stale.requestId,other);assert.equal(stale.receipt,first);
     assert.equal((await body(await post(f,other,Q2,null,false))).error,"launch-precondition-required");
     assert.equal((await post(f,first,Q1,null,false)).status,200);
     assert.equal(f.storage.raw(),before);assert.equal(f.storage.writes(),writes);assert.deepEqual(f.calls(),[Q1]);
     assert.equal((await post(f,other,Q2,null,{receipt:first,answerState:"none"})).status,200);assert.deepEqual(f.calls(),[Q1,Q2]);
   }
 });
 await test("immutable build ID only on authenticated no-store status, never denied or disabled; no claim on read",async()=>{
   const buildId="a".repeat(64),f=fixture({buildId});
   const r=await stat(f);assert.equal(r.headers.get("cache-control"),"no-store, private");
   assert.equal((await r.json()).buildId,buildId);assert.equal(f.storage.writes(),0);
   f.badsig(true);assert.equal((await (await stat(f)).json()).buildId,undefined);f.badsig(false);
   f.enabled(false);assert.equal((await (await stat(f)).json()).buildId,undefined);
   assert.throws(()=>fixture({buildId:buildId+"\n"}),/build identity/);
   const g=fixture();assert.equal((await (await stat(g)).json()).buildId,undefined);
 });
 return results;
}
