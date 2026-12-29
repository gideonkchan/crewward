// Reply locks and answer slot, offline. The local Workerd runner covers the
// same rules over real HTTP, SQLite and alarms.
import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createQuestionStore,purgeAnswer,reconcileAnswer,CODE_TTL_MS,ANSWER_KEEP_MS} from "../server/claude-test-a-offline.mjs";
import {createQuestionProvider} from "../server/claude-test-a-provider.mjs";
import {createAccessVerifier} from "../server/claude-test-a-worker.mjs";
import {composeFiredText,createFailureLimit,createReplyEndpoint,encodeCode,readReplyConfig,replyFingerprintText,sameDigest,validAnswer,validCode}
  from "../server/claude-test-a-reply.mjs";
const T=1700000000000,OWNER="a".repeat(64),DIGEST="b".repeat(64),id=(s,t=T)=>`q2_${t}_${s}`;
const A=id("abcdefghijklmnopqrstuv"),B=id("ZYXWVUTSRQPONMLKJIHGFE");
const sha=x=>createHash("sha256").update(x).digest("hex"),CODE="c".repeat(43),HASH=sha(CODE);
const KEY="synthetic-reply-key-0123456789abcdef",CONFIG=sha("settings one"),MAIN={origin:"https://crew.example.invalid",audience:"main-app-audience-tag"},HOST="reply.example.invalid";
const LIVE={CF_VERSION_METADATA:{id:"11111111-1111-4111-8111-111111111111"},CREWWARD_REPLY_ACTIVATION:"activation-1"};
function memory(){
  const rows=new Map(),alarms=[];let queue=Promise.resolve();
  const this_={fail:false,now:T,rows,alarms,kv:{get:k=>structuredClone(rows.get(k)),put:(k,v)=>{rows.set(k,structuredClone(v));},delete:k=>rows.delete(k)},
    transactionSync(fn){const before=new Map(rows);try{return fn();}catch(e){rows.clear();for(const [k,v] of before)rows.set(k,v);throw e;}},
    sync:async()=>{},setAlarm:async t=>{if(this_.fail)throw Error("alarm");alarms.push(t);},getAlarm:async()=>alarms.at(-1)??null,
    async transaction(fn){
      const turn=queue;let done;queue=new Promise(r=>{done=r;});await turn;
      const before=new Map(rows),n=alarms.length;
      try{return await fn(this);}catch(e){rows.clear();for(const [k,v] of before)rows.set(k,v);alarms.length=n;throw e;}finally{done();}
    }};
  return this_;
}
const claim=(s,id,t=T,codeHash=HASH,ack=null,observed={receipt:null,answerState:'none'},answerAck=null)=>s.claim(OWNER,{id,digest:DIGEST,ack,observed,answerAck,createdAt:t,pendingUntil:t+30000,
  visibleUntil:t+ANSWER_KEEP_MS,...(codeHash?{codeHash,replyConfig:CONFIG}:{})});
const slot=m=>m.rows.get("crewward-test-a-answer-v1");

test("reply config needs a separate bare host, an exact mode, and in key mode 32 or more characters",()=>{
  const FIXED={version:LIVE.CF_VERSION_METADATA.id,activation:"activation-1"};
  const env={...LIVE,CREWWARD_REPLY_AUTH:"key",CREWWARD_REPLY_HOST:HOST,CREWWARD_REPLY_KEY:KEY};
  assert.deepEqual({...readReplyConfig(env,MAIN)},{origin:"https://"+HOST,mode:"key",key:KEY,...FIXED});
  const ACCESS={...LIVE,CREWWARD_REPLY_AUTH:"access",CREWWARD_REPLY_HOST:HOST,CREWWARD_REPLY_AUD:"reply-app-audience-tag"};
  assert.deepEqual({...readReplyConfig(ACCESS,MAIN)},{origin:"https://"+HOST,mode:"access",audience:"reply-app-audience-tag",...FIXED});
  for(const CREWWARD_REPLY_AUD of [undefined,"","short",MAIN.audience," "+MAIN.audience+" ","a".repeat(20)+"*"])
    assert.equal(readReplyConfig({...ACCESS,CREWWARD_REPLY_KEY:KEY,CREWWARD_REPLY_AUD},MAIN),null);
  assert.equal(readReplyConfig(ACCESS,null),null);assert.equal(readReplyConfig({...ACCESS,CREWWARD_REPLY_HOST:"crew.example.invalid"},MAIN),null);
  const main={...MAIN,issuer:"https://x.cloudflareaccess.com",ownerEmail:"O@example.invalid"};
  const prints=[env,ACCESS,{...ACCESS,CREWWARD_REPLY_AUD:"other-app-audience-tag"},{...ACCESS,CREWWARD_REPLY_HOST:"two.example.invalid"},
    {...env,CREWWARD_REPLY_KEY:KEY+"x"}].map(e=>replyFingerprintText(readReplyConfig(e,main),main));
  assert.equal(new Set(prints).size,5);
  const seen=[[ACCESS,main],[{...ACCESS,CF_VERSION_METADATA:{id:"22222222-2222-4222-8222-222222222222"}},main],[{...ACCESS,CREWWARD_REPLY_ACTIVATION:"activation-2"},main],
    [ACCESS,{...main,routineId:"trig_other"}],[ACCESS,{...main,ownerEmail:"p@example.invalid"}]].map(([e,m])=>replyFingerprintText(readReplyConfig(e,m),m));
  assert.equal(new Set(seen).size,5);
  for(const o of [{CF_VERSION_METADATA:undefined},{CF_VERSION_METADATA:{}},{CF_VERSION_METADATA:{id:""}},{CF_VERSION_METADATA:"text"},
    {CREWWARD_REPLY_ACTIVATION:undefined},{CREWWARD_REPLY_ACTIVATION:"short"},{CREWWARD_REPLY_ACTIVATION:"has a space"}])
    for(const e of [env,ACCESS])assert.equal(readReplyConfig({...e,...o},MAIN),null);
  for(const CREWWARD_REPLY_AUTH of [undefined,"","none","code","Access","KEY","code,key",true])assert.equal(readReplyConfig({...env,CREWWARD_REPLY_AUTH},MAIN),null);
  for(const o of [{CREWWARD_REPLY_HOST:""},{CREWWARD_REPLY_HOST:undefined},{CREWWARD_REPLY_HOST:"https://"+HOST},{CREWWARD_REPLY_HOST:HOST+":8443"},
    {CREWWARD_REPLY_HOST:"crew.example.invalid"},{CREWWARD_REPLY_HOST:"*.example.invalid"},{CREWWARD_REPLY_HOST:HOST.toUpperCase()},
    {CREWWARD_REPLY_KEY:undefined},{CREWWARD_REPLY_KEY:"x".repeat(31)},{CREWWARD_REPLY_KEY:"x".repeat(20)+" "+"x".repeat(20)}])
    assert.equal(readReplyConfig({...env,...o},MAIN),null);
  assert.ok(readReplyConfig({...env,CREWWARD_REPLY_KEY:"x".repeat(32)},MAIN));
});
test("code is 32 bytes as base64url; digest compare is exact; answers are bounded plain text",()=>{
  const c=encodeCode(new Uint8Array(32).fill(255));assert.equal(c,Buffer.alloc(32,255).toString("base64url"));assert.ok(validCode(c));
  assert.throws(()=>encodeCode(new Uint8Array(16)));
  assert.equal(sameDigest(HASH,HASH),true);assert.equal(sameDigest(HASH,sha("x")),false);assert.equal(sameDigest("",""),false);
  for(const ok of ["5","a".repeat(8000),"\u{1f31e}".repeat(8000),"a\r\n\tb"])assert.equal(validAnswer(ok),true);
  for(const bad of [""," \n","a".repeat(8001),"\ud800","a\u0000",null,5])assert.equal(validAnswer(bad),false);
});
test("fired text: code on line two only, question decodes exactly, provider sends the bare question without a code",async()=>{
  const q="one\nCODE: "+"d".repeat(43)+'\nQUESTION: "x"\\';
  const lines=composeFiredText(CODE,q).split("\n");
  assert.equal(lines.length,3);assert.equal(lines[1],"CODE: "+CODE);assert.equal(JSON.parse(lines[2].slice("QUESTION: ".length)),q);
  const ID="trig_abcdefghijklmnopqrst",sent=[];
  const make=replyCode=>createQuestionProvider({binding:{enabled:true,routineId:ID,fireUrl:"https://api.anthropic.com/v1/claude_code/routines/"+ID+"/fire",
    token:"sk-ant-oat01-SYNTHETIC-NOT-A-SECRET"},fetchOnce:async(u,i)=>{sent.push(JSON.parse(i.body).text);throw Error("ambiguous");},
    makeAbortController:()=>new AbortController(),scheduleTimeout:setTimeout,cancelTimeout:clearTimeout,decodeUtf8:String,replyCode});
  assert.deepEqual(await make(CODE)(q),{kind:"unknown"});await make(undefined)(q);
  assert.deepEqual(sent,[composeFiredText(CODE,q),q]);assert.throws(()=>make("short"));
});
test("slot: waiting, one answer, exact edges of 30 minutes and 24 hours, reads never write",async()=>{
  const m=memory(),s=createQuestionStore(m,OWNER,()=>m.now);
  assert.equal((await claim(s,A)).kind,"won");assert.deepEqual(m.alarms,[T+ANSWER_KEEP_MS]);
  const before=structuredClone(m.rows);
  assert.deepEqual((await s.read(OWNER,T+CODE_TTL_MS-1,CONFIG)).answer,{state:"waiting",expiresAt:T+CODE_TTL_MS});
  assert.deepEqual((await s.read(OWNER,T+CODE_TTL_MS,CONFIG)).answer,{state:"expired"});assert.deepEqual(m.rows,before);
  assert.deepEqual(await s.submit((m.now=T+CODE_TTL_MS,HASH),"late",null,CONFIG),{accepted:false});
  assert.deepEqual(await s.submit((m.now=T+1,sha("other")),"wrong",null,CONFIG),{accepted:false});assert.deepEqual(m.rows,before);
  const at=T+CODE_TTL_MS-1,all=await Promise.all(["first","second"].map(x=>s.submit((m.now=at,HASH),x,null,CONFIG)));
  assert.deepEqual(all,[{accepted:true},{accepted:false}]);assert.equal(m.alarms.at(-1),at+ANSWER_KEEP_MS);
  assert.deepEqual((await s.read(OWNER,at+ANSWER_KEEP_MS-1)).answer,{state:"answered",text:"first",answeredAt:at});
  assert.deepEqual((await s.read(OWNER,at+ANSWER_KEEP_MS)).answer,{state:"none"});
  assert.equal(purgeAnswer(m,at+ANSWER_KEEP_MS-1),at+ANSWER_KEEP_MS);assert.ok(slot(m));
  assert.equal(purgeAnswer(m,at+ANSWER_KEEP_MS),null);assert.equal(slot(m),undefined);assert.equal(purgeAnswer(m,at),null);
});
test("a new question, with or without a code, ends the previous code and answer; a lost race stores nothing",async()=>{
  for(const next of [sha("next"),null]){
    const m=memory(),s=createQuestionStore(m,OWNER,()=>m.now);await claim(s,A);await s.submit((m.now=T+1,HASH),"old answer",null,CONFIG);
    await s.finish(OWNER,A,DIGEST,{state:"unknown"},T+2);
    assert.equal((await claim(s,A,T+3,sha("retry"))).kind,"existing");assert.equal(slot(m).answer.text,"old answer");
    const actual={receipt:A,answerState:"answered"},end={receipt:A,state:"answered"};
    assert.equal((await claim(s,B,T+3,next,null,actual)).kind,"answer-ack-required");assert.equal(slot(m).answer.text,"old answer");
    assert.equal((await claim(s,B,T+3,next,null,actual,end)).kind,"conflict");assert.equal(slot(m).answer.text,"old answer");
    assert.equal((await claim(s,B,T+3,next,A,actual,end)).kind,"won");assert.ok(!JSON.stringify([...m.rows]).includes("old answer"));
    assert.deepEqual(await s.submit((m.now=T+4,HASH),"again",null,CONFIG),{accepted:false});
    assert.equal(slot(m)?.requestId,next?B:undefined);
  }
});
test("unknown keeps the code open, definite rejection closes it, a slow caller clock cannot extend it",async()=>{
  const m=memory(),s=createQuestionStore(m,OWNER,()=>m.now);await claim(s,A);await s.finish(OWNER,A,DIGEST,{state:"unknown"},T+CODE_TTL_MS);
  assert.deepEqual(await s.submit((m.now=T+5,HASH),"x",null,CONFIG),{accepted:false});
  const n=memory(),r=createQuestionStore(n,OWNER,()=>n.now);await claim(r,A);await r.finish(OWNER,A,DIGEST,{state:"rejected"},T+1);
  assert.equal(slot(n),undefined);assert.deepEqual(await r.submit((n.now=T+2,HASH),"x",null,CONFIG),{accepted:false});
});
test("failure limit counts per window and only failures",()=>{
  const f=createFailureLimit({limit:2,windowMs:100});
  assert.deepEqual([0,1,2,99,100,101,102].map(f.exceeded),[false,false,true,true,false,false,true]);
});
const url=new URL("https://"+HOST+"/mcp");
const endpoint=()=>createReplyEndpoint({digestHex:async b=>createHash("sha256").update(b).digest("hex"),encodeUtf8:x=>new TextEncoder().encode(x),
  decodeUtf8:b=>new TextDecoder().decode(b),makeResponse:(b,i)=>new Response(b,i),now:()=>T});
test("mode and origin: access mode needs the owner's assertion, key mode the key; only no origin or Claude's two exact origins pass",async()=>{
  const handle=endpoint(),submit=async()=>{throw Error("unexpected");};
  const ping=async(config,headers={})=>(await handle(new Request(url,{method:"POST",headers:{"content-type":"application/json",...headers},
    body:'{"jsonrpc":"2.0","id":1,"method":"ping"}'}),url,{submit,...config})).status;
  const right={authorization:"Bearer "+KEY},signed={"cf-access-jwt-assertion":"synthetic"};
  const access={mode:"access",verify:async()=>({verified:true,human:true,expiresAt:T+1})};
  assert.equal(await ping(access),401);assert.equal(await ping(access,right),401);assert.equal(await ping(access,signed),200);
  assert.equal(await ping({mode:"access",verify:async()=>null},{...signed,...right}),403);
  assert.equal(await ping({mode:"key",key:KEY}),401);assert.equal(await ping({mode:"key",key:KEY},signed),401);assert.equal(await ping({mode:"key",key:KEY},right),200);
  for(const mode of [undefined,"code","none"])assert.equal(await ping({mode,key:KEY},{...right,...signed}),404);
  for(const [origin,status] of [["https://claude.ai",200],["https://claude.com",200],["null",403],["",403],["http://claude.ai",403],
    ["https://claude.ai/",403],["https://www.claude.com",403],["https://claude.ai.evil.invalid",403]]){
    assert.equal(await ping(access,{...signed,origin}),status,origin);assert.equal(await ping({mode:"key",key:KEY},{...right,origin}),status,origin);}
});
test("a storage failure gives a bare 503, with no error text",async()=>{
  const handle=endpoint();
  const r=await handle(new Request(url,{method:"POST",headers:{authorization:"Bearer "+KEY,"content-type":"application/json"},
    body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"send_answer",arguments:{code:CODE,answer:"x"}}})}),url,
    {mode:"key",key:KEY,submit:async()=>{throw Error("private detail "+CODE);}});
  assert.equal(r.status,503);assert.equal(await r.text(),"");
});
test("an assertion that expires while the request is read cannot deliver an answer",async()=>{
  let t=T,sent=0;const handle=createReplyEndpoint({digestHex:async b=>createHash("sha256").update(b).digest("hex"),encodeUtf8:x=>new TextEncoder().encode(x),
    decodeUtf8:b=>{t+=1000;return new TextDecoder().decode(b);},makeResponse:(b,i)=>new Response(b,i),now:()=>t});
  const r=await handle(new Request(url,{method:"POST",headers:{"cf-access-jwt-assertion":"x","content-type":"application/json"},
    body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"send_answer",arguments:{code:CODE,answer:"x"}}})}),url,
    {mode:"access",verify:async()=>({verified:true,human:true,expiresAt:T+500}),submit:async()=>{sent++;return {accepted:true};}});
  assert.equal(r.status,403);assert.equal(sent,0);
});
test("a sign-in that ends during the wait gets neither the question nor its code",async()=>{
  let t=T;const handle=createReplyEndpoint({digestHex:async b=>createHash("sha256").update(b).digest("hex"),encodeUtf8:x=>new TextEncoder().encode(x),
    decodeUtf8:b=>new TextDecoder().decode(b),makeResponse:(b,i)=>new Response(b,i),now:()=>t});
  for(const ends of [T+500,T+5000]){t=T;
    const r=await handle(new Request(url,{method:"POST",headers:{"cf-access-jwt-assertion":"x","content-type":"application/json"},
      body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"next_question",arguments:{code:CODE}}})}),url,
      {mode:"access",verify:async()=>({verified:true,human:true,expiresAt:ends}),submit:async()=>{throw Error("unexpected");},
        next:async()=>{t+=1000;return {kind:"question",code:CODE,text:"private question"};}});
    const body=await r.text(),over=ends===T+500;assert.equal(r.status,200);assert.equal(body.includes("private question"),!over);
    assert.equal(body.includes(CODE),!over);assert.equal(body.includes("Call next_question again now"),over);
  }
});
test("one verifier, two audiences: each refuses the other's, even in a token that lists both",async()=>{
  const issuer="https://x.cloudflareaccess.com",one="main-app-audience-tag",two="reply-app-audience-tag";
  const check=(audience,refuseAudience,claims={})=>createAccessVerifier({issuer,audience,refuseAudience,ownerEmail:"owner@example.invalid",now:()=>T,
    digestOwner:async()=>OWNER,jwtVerify:async()=>({protectedHeader:{alg:"RS256",kid:"k"},payload:{iss:issuer,aud:[audience],sub:"s",
      email:"OWNER@example.invalid",type:"app",nbf:T/1000-1,exp:T/1000+60,...claims}})})({headers:new Headers({"cf-access-jwt-assertion":"x"})});
  assert.ok(await check(two,one));assert.ok(await check(one,two));assert.ok(await check(one,undefined,{aud:[one,"unrelated"]}));
  for(const claims of [{aud:[one]},{aud:one},{aud:[two,one]},{email:"other@example.invalid"},{exp:T/1000},{type:"org"},{iss:"https://y.cloudflareaccess.com"}])
    assert.equal(await check(two,one,claims),null);
  assert.equal(await check(one,two,{aud:[one,two]}),null);await assert.rejects(async()=>check(one,one));
});
test("changed or removed settings end an open code for good, never a received answer",async()=>{
  for(const now of [null,sha("settings two")]){
    const m=memory(),s=createQuestionStore(m,OWNER,()=>m.now);await claim(s,A);
    assert.deepEqual((await s.read(OWNER,T+1,now)).answer,{state:"expired"});
    assert.deepEqual(await s.submit((m.now=T+1,HASH),"x",null,now),{accepted:false});
    await reconcileAnswer(m,T+1,now);assert.deepEqual((await s.read(OWNER,T+2,CONFIG)).answer,{state:"expired"});
    assert.deepEqual(await s.submit((m.now=T+2,HASH),"x",null,CONFIG),{accepted:false});
    const n=memory(),r=createQuestionStore(n,OWNER,()=>n.now);await claim(r,A);await r.submit((n.now=T+1,HASH),"kept",null,CONFIG);
    await reconcileAnswer(n,T+2,now);assert.equal((await r.read(OWNER,T+2,now)).answer.text,"kept");
  }
});
test("no alarm, no stored claim or answer; a missing alarm is restored; overdue text goes on the next access",async()=>{
  const m=memory(),s=createQuestionStore(m,OWNER,()=>m.now);m.fail=true;
  await assert.rejects(claim(s,A));assert.equal(m.rows.size,0);
  m.fail=false;await claim(s,A);const before=structuredClone(m.rows);
  m.fail=true;await assert.rejects(s.submit((m.now=T+1,HASH),"text",null,CONFIG));assert.deepEqual(m.rows,before);
  m.fail=false;assert.deepEqual(await s.submit((m.now=T+1,HASH),"text",null,CONFIG),{accepted:true});
  m.alarms.length=0;await reconcileAnswer(m,T+2,CONFIG);assert.deepEqual(m.alarms,[T+1+ANSWER_KEEP_MS]);
  await reconcileAnswer(m,T+1+ANSWER_KEEP_MS,CONFIG);assert.equal(slot(m),undefined);
});
test("a definite rejection also drops an answer that arrived before it",async()=>{
  const m=memory(),s=createQuestionStore(m,OWNER,()=>m.now);await claim(s,A);await s.submit((m.now=T+1,HASH),"early",null,CONFIG);
  await s.finish(OWNER,A,DIGEST,{state:"rejected"},T+2,CONFIG);assert.equal(slot(m),undefined);
});
test("acceptance uses the store's own clock: exact edges, sign-in expiry, and time passing before commit",async()=>{
  const fresh=async()=>{const m=memory(),s=createQuestionStore(m,OWNER,()=>m.now);await claim(s,A);return {m,s};};
  const end=T+CODE_TTL_MS;
  for(const [now,until,ok] of [[end-1,null,true],[end,null,false],[end+1,null,false],[T+5,T+6,true],[T+5,T+5,false],[T+5,T+4,false],
    [T+5,undefined,false],[T+5,NaN,false],[T+5,Infinity,false],[T-9999,T,false],[T-9999,T+1,true]]){
    const {m,s}=await fresh(),before=structuredClone(m.rows);m.now=now;
    assert.deepEqual(await s.submit(HASH,"x",until,CONFIG),{accepted:ok},now+" "+until);
    if(!ok){assert.deepEqual(m.rows,before);assert.equal(m.alarms.length,1);}
  }
  for(const until of [null,T+50]){
    const {m,s}=await fresh(),before=structuredClone(m.rows),real=m.setAlarm;m.now=(until??end)-1;
    m.setAlarm=async t=>{await real(t);m.now++;};
    assert.deepEqual(await s.submit(HASH,"x",until,CONFIG),{accepted:false});assert.deepEqual(m.rows,before);assert.equal(m.alarms.length,1);
    // A new store object over the same rows, as after a restart, agrees.
    m.setAlarm=real;const again=createQuestionStore(m,OWNER,()=>m.now);
    assert.deepEqual(await again.submit(HASH,"x",until,CONFIG),{accepted:false});
  }
});
test("no reply path writes to the console, thrown errors included, and no server file can",async t=>{
  const {readdirSync,readFileSync}=await import("node:fs");
  const dir=new URL("../server/",import.meta.url);
  for(const f of readdirSync(dir).filter(f=>f.startsWith("claude-test-a-")&&!f.includes(".generated.")))
    assert.ok(!/\bconsole\b|\bprocess\b/.test(readFileSync(new URL(f,dir),"utf8")),f);
  const out=[];for(const k of ["log","info","warn","error","debug","trace"])t.mock.method(console,k,(...a)=>{out.push(a);});
  const secret="private "+CODE,handle=endpoint(),boom=async()=>{throw Error(secret);};
  const call=(body,config={},headers={})=>handle(new Request(url,{method:"POST",headers:{"cf-access-jwt-assertion":secret,"content-type":"application/json",...headers},body}),url,
    {mode:"access",verify:async()=>({verified:true,human:true,expiresAt:T+1}),submit:boom,...config});
  const good=JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"send_answer",arguments:{code:CODE,answer:secret}}});
  for(const [r,want] of [[await call(good),503],[await call(good,{verify:boom}),503],[await call(good,{verify:async()=>null}),403],[await call(good.slice(1)),400],
    [await call(secret),400],[await call(good+" ".repeat(65537)),413],[await call(good,{},{"content-type":"text/plain"}),415],[await call(good,{submit:async()=>({accepted:false})}),200]]){
    assert.equal(r.status,want);assert.ok(!(await r.text()).includes(CODE));}
  assert.deepEqual(out,[]);
});

test("atomic observation and exact waiting acknowledgement protect the answer slot across a stale tab and an answer arriving before claim",async()=>{
  for(const first of [A,B]){
    const other=first===A?B:A,m=memory(),s=createQuestionStore(m,OWNER,()=>m.now);
    assert.equal((await claim(s,first)).kind,"won");
    await s.finish(OWNER,first,DIGEST,{state:"launched",sessionId:"cse_0123456789abcdefghijkl",sessionUrl:"https://claude.ai/code/cse_0123456789abcdefghijkl"},T+1,CONFIG);
    const before=structuredClone(m.rows),alarms=m.alarms.slice(),actual={receipt:first,answerState:"waiting"},ending={receipt:first,state:"waiting"};
    assert.equal((await claim(s,other,T+2,sha("next"),null,{receipt:null,answerState:"none"})).kind,"observation-stale");
    assert.equal((await claim(s,other,T+2,sha("next"),null,actual)).kind,"answer-ack-required");
    assert.deepEqual(m.rows,before);assert.deepEqual(m.alarms,alarms);
    assert.equal((await claim(s,first,T+2,sha("retry"),null,undefined)).kind,"existing");
    assert.deepEqual(m.rows,before);assert.deepEqual(m.alarms,alarms);
    assert.ok((await s.submit((m.now=T+3,HASH),"first answer",null,CONFIG)).accepted);
    const answered=structuredClone(m.rows),answeredAlarms=m.alarms.slice();
    assert.equal((await claim(s,other,T+4,sha("next"),null,actual,ending)).kind,"observation-stale");
    assert.deepEqual(m.rows,answered);assert.deepEqual(m.alarms,answeredAlarms);
    assert.equal((await claim(s,other,T+4,sha("next"),null,{receipt:first,answerState:"answered"})).kind,"won");
    assert.equal(slot(m).requestId,other);
  }
});
