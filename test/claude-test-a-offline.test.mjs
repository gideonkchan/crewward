// Offline v2 tests. Fake synchronous transaction storage and provider, no HTTP.
const T=1700000000000, DAY=86400000;
const id=(s,t=T)=>`q2_${t}_${s}`;
const ORIGIN="https://crew.example.invalid",OWNER="a".repeat(64),
  A=id("abcdefghijklmnopqrstuv"),B=id("ZYXWVUTSRQPONMLKJIHGFE"),C=id("another-request-id-0001");
const SID="cse_0123456789abcdefghijkl",LINK="https://claude.ai/code/"+SID;
const Q1="what is 31 plus 27?",Q2="How are you? \u4f60\u597d \ud83c\udf1e";
const STARTED={kind:"confirmedStarted",payload:{type:"routine_fire",
  claude_code_session_id:SID,claude_code_session_url:LINK}};
const eq=(a,b)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error("assertion mismatch: "+JSON.stringify(a)+" != "+JSON.stringify(b));};
const yes=v=>{if(!v)throw Error("assertion failed");};
const no=async f=>{let threw=false;try{await f();}catch{threw=true;}yes(threw);};
const copy=x=>JSON.parse(JSON.stringify(x));
const GET={method:"GET",path:"/api/claude-test-a/status",fetchSite:"same-origin"};
const POST=(id=A,text=Q1,ack=null,extra={})=>({method:"POST",path:"/api/claude-test-a/launch",
  fetchSite:"same-origin",origin:ORIGIN,contentType:"application/json",
  body:{version:2,requestId:id,text,observed:{receipt:null,answerState:'none'},...(ack===null?{}:{acknowledgesUnknown:ack})},...extra});
function memory(){
  const rows=new Map();let writes=0,reads=0,tx=0,fail=false;
  return {kv:{get:k=>{reads++;return rows.has(k)?copy(rows.get(k)):undefined;},
    put:(k,v)=>{writes++;rows.set(k,copy(v));}},
    transactionSync(fn){tx++;const before=new Map(rows);try{return fn();}catch(e){
      rows.clear();for(const [k,v] of before)rows.set(k,v);throw e;}},
    sync:async()=>{if(fail)throw Error("ambiguous sync");},
    fail:v=>{fail=v;},writes:()=>writes,reads:()=>reads,transactions:()=>tx,
    snapshot:()=>JSON.stringify([...rows]),corrupt:(k,v)=>rows.set(k,v)};
}
// Deterministic fake digest only; actual entry uses WebCrypto SHA-256 with ID.
const digest=async(id,text)=>((id+":"+text).split("").reduce((a,c)=>((a*33+c.charCodeAt(0))>>>0),5381)).toString(16).padStart(8,"0").repeat(8);
export async function runTests({createQuestionLauncher,createQuestionStore,validQuestion,QUESTION_MAX}){
 const results=[];
 async function test(name,fn){try{await fn();results.push({name,passed:true});}catch(e){results.push({name,passed:false,error:String(e)});}}
 function fixture(overrides={}){
  let t=T,enabled=true,active=true,expiry=T+DAY*4,calls=[],hashes=[];
  const storage=memory(),store=createQuestionStore(storage,OWNER);
  const deps={origin:ORIGIN,ownerKey:OWNER,verifyOwner:async()=>({ownerKey:OWNER,verified:active,human:true,expiresAt:expiry}),
    configured:async()=>enabled,store,now:()=>t,pendingMs:20,visibleMs:200,
    digestQuestion:async(id,text)=>{hashes.push({id,text});return digest(id,text);},
    dispatchQuestion:async(text,...extra)=>{eq(extra,[]);calls.push(text);return STARTED;},...overrides};
  return {handle:createQuestionLauncher(deps),deps,storage,store,
    calls:()=>calls,hashes:()=>hashes,jump:v=>{t+=v;},change:v=>{t=v;},
    active:v=>{active=v;},enabled:v=>{enabled=v;},expiry:v=>{expiry=v;}};
 }
 const fx=o=>fixture(o);
 const body=(state,receipt=null,extra={})=>({version:2,feature:"claude-test-a",available:true,state,receipt,...extra});
 const seen=new WeakMap(),empty={receipt:null,answerState:"none"};
 const observe=(f,r)=>{if(r.body?.available===true&&Object.hasOwn(r.body,"receipt"))seen.set(f,{receipt:r.body.receipt,answerState:r.body.answer?.state??"none"});return r;};
 const read=async f=>observe(f,await f.handle(GET)),send=async(f,id,text=Q1,ack=null,observed=seen.get(f)??empty,answerAck)=>observe(f,await f.handle(POST(id,text,ack,{body:{version:2,requestId:id,text,
   ...((observed===false)?{}:{observed}),...(ack===null?{}:{acknowledgesUnknown:ack}),...(answerAck?{acknowledgesAnswer:answerAck}:{})}})));
 const noText=f=>{const snap=f.storage.snapshot();yes(!snap.includes(Q1)&&!snap.includes(Q2));};
 await test("opening status is read-only forever before first explicit submit",async()=>{
   const f=fx();eq((await read(f)).body,body("ready"));eq(f.storage.writes(),0);eq(f.storage.transactions(),0);
   f.jump(10000);eq((await read(f)).body,body("ready"));eq(f.storage.writes(),0);eq(f.calls(),[]);
 });
 await test("exact typed text sent once with salted digest only persisted; no history",async()=>{
   const f=fx(),r=await send(f,A,Q2);eq(r.body,body("launched",A,{sessionUrl:LINK}));
   eq(f.calls(),[Q2]);eq(f.hashes(),[{id:A,text:Q2}]);noText(f);
   eq((await read(f)).body,r.body);eq((await send(f,A,Q2)).body,r.body);eq(f.calls(),[Q2]);
 });
 await test("success and clear rejection permit distinct new explicit IDs; old link/digest removed",async()=>{
   const f=fx();const a=await send(f,A,Q1);eq(a.body.state,"launched");
   const b=await send(f,B,Q2);eq(b.body.receipt,B);eq(f.calls(),[Q1,Q2]);noText(f);
   const snap=f.storage.snapshot();yes(snap.includes(A)&&!snap.includes(await digest(A,Q1)));
   eq((await send(f,A,Q1)).status,409);eq(f.calls().length,2);
   let n=0;const g=fx({dispatchQuestion:async()=>++n===1?{kind:"definitelyRejected"}:STARTED});
   eq((await send(g,A)).body.state,"rejected");eq((await send(g,B,Q2)).body.state,"launched");eq(n,2);
 });
 await test("same request ID with mismatched text or old tombstone cannot dispatch",async()=>{
   const f=fx();await send(f,A,Q1);eq((await send(f,A,Q2)).status,409);eq(f.calls(),[Q1]);
   await send(f,B,Q2);eq((await send(f,A,Q1)).status,409);eq(f.calls(),[Q1,Q2]);
 });
 await test("unknown result blocks replacement except exact deliberate new-ID ACK",async()=>{
   let n=0;const f=fx({dispatchQuestion:async()=>++n===1?{kind:"unknown"}:STARTED});
   eq((await send(f,A)).body.state,"unknown");eq((await send(f,B,Q2)).status,409);
   eq((await send(f,B,Q2,C)).status,409);eq((await send(f,A)).body.state,"unknown");
   eq((await send(f,B,Q2,A)).body.state,"launched");eq(n,2);eq((await send(f,A)).status,409);
 });
 await test("absent prior ID ACK atomically creates tombstone; delayed old request cannot launch",async()=>{
   const f=fx();eq((await read(f)).body.state,"ready");
   eq((await send(f,B,Q2,A)).body.state,"launched");eq(f.calls(),[Q2]);
   eq((await send(f,A,Q1)).status,409);eq(f.calls(),[Q2]);yes(f.storage.snapshot().includes(A));
 });
 await test("absent prior ID ACK with unrelated definite terminal is allowed, but stale terminal ACK rejected",async()=>{
   const f=fx();await send(f,A,Q1);
   eq((await send(f,C,Q2,A)).status,409);eq(f.calls().length,1);
   eq((await send(f,C,Q2,B)).body.state,"launched");
   eq((await send(f,B,Q1)).status,409);eq(f.calls(),[Q1,Q2]);
 });
 await test("pending current cannot be overridden by different or ACKed ID; same ID reads pending",async()=>{
   let release,entered,n=0;const wait=new Promise(r=>{release=r;});const reached=new Promise(r=>{entered=r;});
   const f=fx({dispatchQuestion:async()=>{n++;entered();await wait;return STARTED;}});
   const p=send(f,A);await reached;eq((await send(f,A)).body.state,"pending");
   eq((await send(f,B,Q2)).status,409);eq((await send(f,B,Q2,A)).status,409);
   eq((await send(f,B,Q2,C)).status,409);eq(n,1);release();eq((await p).body.state,"launched");
 });
 await test("expired pending becomes unknown read-only; late old completion cannot overwrite acknowledged new claim",async()=>{
   let release,entered,n=0;const wait=new Promise(r=>{release=r;});const reached=new Promise(r=>{entered=r;});
   const f=fx({dispatchQuestion:async()=>{n++;if(n===1){entered();await wait;}return STARTED;}});
   const old=send(f,A);await reached;const writes=f.storage.writes();f.jump(21);
   eq((await read(f)).body.state,"unknown");eq(f.storage.writes(),writes);
   eq((await send(f,B,Q2,C)).status,409);
   eq((await send(f,B,Q2,A)).body.state,"launched");release();
   eq((await old).status,503);eq((await read(f)).body.receipt,B);eq(n,2);
 });
 await test("terminal visibility expires read-only and allows new; ambiguity never expires to ready",async()=>{
   const f=fx();await send(f,A);const n=f.storage.writes();f.jump(201);
   eq((await read(f)).body,body("expired",A));eq(f.storage.writes(),n);eq((await send(f,B,Q2)).body.state,"launched");
   const g=fx({dispatchQuestion:async()=>({kind:"unknown"})});await send(g,A);g.jump(201);
   eq((await read(g)).body.state,"unknown");eq((await send(g,B,Q2)).status,409);
 });
 await test("bounded 32 ID ledger fails closed, including absent ACK tombstones",async()=>{
   const f=fx();for(let i=0;i<32;i++){const requestId=id("abcdefghijklmnop"+String(i).padStart(6,"0"));
     eq((await send(f,requestId)).body.state,"launched");}
   eq(f.calls().length,32);eq((await read(f)).body.canSubmit,false);
   const cap=await send(f,id("abcdefghijklmnop999999"));
   eq(cap.status,409);eq(cap.body.error,"pilot-cap-reached");eq(cap.body.canSubmit,false);eq(f.calls().length,32);
   const g=fx();for(let i=0;i<31;i++)await send(g,id("abcdefghijklmnop"+String(i).padStart(6,"0")));
   eq((await send(g,B,Q2,A)).body.error,"pilot-cap-reached");eq(g.calls().length,31);
 });
 await test("plain text limit uses UTF-16, exact whitespace/Unicode retained, controls/surrogates denied",async()=>{
   eq(QUESTION_MAX,1000);for(const q of [" ","",null,"a".repeat(1001),"\ud83c\udf1e".repeat(501),
     "a\r","a\t","a\u007f","a\u0085","a\u2028","a\u2029","a\ud800","\udc00a"]){
      eq(validQuestion(q),false);const f=fx();eq((await send(f,A,q)).status,400);eq(f.hashes(),[]);eq(f.calls(),[]);}
   const f=fx(),q="  \u554f\u984c\n"+ "\ud83c\udf1e".repeat(20)+"  ";eq(validQuestion(q),true);
   eq(validQuestion("\ud83c\udf1e".repeat(500)),true);await send(f,A,q);eq(f.calls(),[q]);
 });
 await test("auth/disabled/malformed/cross-origin fail before hashing or storage",async()=>{
   for(const change of ["active","enabled","expiry"]){
     const f=fx();f[change](change==="expiry"?T:false);
     eq((await read(f)).status,change==="enabled"?503:403);
     eq((await send(f,A)).status,change==="enabled"?503:403);eq(f.storage.reads(),0);eq(f.calls(),[]);
   }
   const f=fx();for(const b of [{version:1,requestId:A,text:Q1},{version:2,requestId:A,text:Q1,url:"x"},
     {version:2,requestId:A,text:Q1,acknowledgesUnknown:A},{version:2,requestId:A+"\n",text:Q1}])
     eq((await f.handle(POST(A,Q1,null,{body:b}))).status,400);
   for(const o of [{origin:"https://evil.invalid"},{origin:null},{contentType:"text/plain"},{fetchSite:"cross-site"}])
     eq((await f.handle(POST(A,Q1,null,o))).status,403);
   eq(f.calls(),[]);eq(f.storage.writes(),0);
 });
 await test("ambiguous claim sync failure cannot call; later unknown requires exact ACK",async()=>{
   const f=fx();f.storage.fail(true);eq((await send(f,A)).status,503);eq(f.calls(),[]);
   f.storage.fail(false);eq((await read(f)).body.state,"pending");f.jump(21);
   eq((await read(f)).body.state,"unknown");eq((await send(f,B,Q2)).status,409);
   eq((await send(f,B,Q2,A)).body.state,"launched");eq(f.calls(),[Q2]);
 });
 await test("provider success followed by ambiguous terminal sync never resends ID",async()=>{
   const st=memory(),real=createQuestionStore(st,OWNER);
   const f=fx({store:{...real,finish:async()=>{throw Error("ambiguous terminal sync");}}});
   eq((await send(f,A)).status,503);eq(f.calls(),[Q1]);
   eq((await read(f)).body.state,"pending");f.jump(21);
   eq((await read(f)).body.state,"unknown");eq((await send(f,A)).body.state,"unknown");
   eq(f.calls(),[Q1]);
 });
 await test("legacy receipt or changed owner config never creates fresh ledger; owner restart retains IDs",async()=>{
   const st=memory();st.corrupt("crewward-test-a-v1",{legacy:true});
   const l=createQuestionStore(st,OWNER);await no(()=>l.read(OWNER,T));
   const f=fx();await send(f,A);const reopen=createQuestionStore(f.storage,OWNER);
   eq((await reopen.read(OWNER,T)).current.id,A);
   const other=createQuestionStore(f.storage,"b".repeat(64));await no(()=>other.read("other@example.invalid"));
 });
 await test("provider malformed or mismatched link yields unknown; exact text not in stored error",async()=>{
   const f=fx({dispatchQuestion:async q=>({kind:"confirmedStarted",payload:{...STARTED.payload,claude_code_session_url:"https://other.invalid/"+q}})});
   eq((await send(f,A)).body.state,"unknown");noText(f);
 });
 await test("request ID window gives cap recovery, pruned delayed original cannot dispatch, clock rollback fails closed",async()=>{
 const f=fx(); for(let i=0;i<32;i++)await send(f,id("abcdefghijklmnop"+String(i).padStart(6,"0")));
 const writes=f.storage.writes();f.jump(DAY+1);eq((await read(f)).body.canSubmit,undefined);eq(f.storage.writes(),writes);
 const fresh=id("newly-created-question0",T+DAY+1);eq((await send(f,fresh)).body.state,"launched");
 eq((await send(f,id("abcdefghijklmnop000000"))).status,409);eq(f.calls().length,33);
 f.change(T);eq((await send(f,A)).status,503);eq(f.calls().length,33);
});
 await test("old unknown remains protected, exact acknowledgement can settle it after window",async()=>{
 let count=0;const f=fx({dispatchQuestion:async()=>++count===1?{kind:"unknown"}:STARTED});
 await send(f,A);f.jump(DAY+1);const fresh=id("newly-created-question0",T+DAY+1);
 eq((await read(f)).body.state,"unknown");eq((await send(f,fresh)).status,409);
 eq((await send(f,fresh,Q2,A)).body.state,"launched");eq(count,2);eq((await send(f,A)).status,409);
});
 await test("timestamp skew, stale absent ACK and explicit length error",async()=>{
 const f=fx(),ahead=id("abcdefghijklmnopqrstuv",T+300001);
 const r=await send(f,ahead);eq(r.status,400);eq(r.body,{version:2,feature:"claude-test-a",available:true,error:"request-clock-ahead",requestId:ahead});
 eq(f.storage.writes(),0);eq(f.calls(),[]);
 eq((await send(f,id("abcdefghijklmnopqrstuv",T-DAY-1))).status,409);
 eq((await send(f,A,"a".repeat(1001))).body.error,"question-too-long");
 eq((await send(f,B,Q2,id("late-absent-request0001",T-DAY-1))).body.state,"launched");eq(f.calls(),[Q2]);
});
 await test("future clock rejection with exact prior ACK never alters earlier unknown receipt",async()=>{
 const f=fx({dispatchQuestion:async()=>({kind:"unknown"})});await send(f,A);
 const before=f.storage.snapshot(),writes=f.storage.writes(),ahead=id("abcdefghijklmnopqrstuv",T+300001);
 const r=await send(f,ahead,Q2,A);eq(r.status,400);eq(r.body.requestId,ahead);
 eq(f.storage.snapshot(),before);eq(f.storage.writes(),writes);eq((await read(f)).body.state,"unknown");
 eq((await read(f)).body.receipt,A);eq(f.calls(),[]);
 });
 await test("both exact provider session prefixes accepted; mismatch or malformed link remains unknown",async()=>{
 const documented="session_0123456789abcdefghijkl",payload={...STARTED.payload,claude_code_session_id:documented,claude_code_session_url:"https://claude.ai/code/"+documented};
 const f=fx({dispatchQuestion:async()=>({kind:"confirmedStarted",payload})});eq((await send(f,A)).body.sessionUrl,payload.claude_code_session_url);
 for(const bad of [{...payload,claude_code_session_id:SID},{...payload,claude_code_session_url:payload.claude_code_session_url+"?x=1"},{...payload,claude_code_session_id:"session_short",claude_code_session_url:"https://claude.ai/code/session_short"}]){
   const g=fx({dispatchQuestion:async()=>({kind:"confirmedStarted",payload:bad})});eq((await send(g,A)).body.state,"unknown");
 }
 });
 await test("legacy new launch fails closed; existing matching receipt remains idempotent before the observation check",async()=>{
   const f=fx(),r=await send(f,A,Q1,null,false);eq(r.status,409);eq(r.body.error,"launch-precondition-required");eq(r.body.requestId,A);
   eq(f.storage.writes(),0);eq(f.calls(),[]);
   eq((await send(f,A)).body.state,"launched");const before=f.storage.snapshot(),writes=f.storage.writes();
   eq((await send(f,A,Q1,null,false)).body.state,"launched");eq(f.storage.snapshot(),before);eq(f.storage.writes(),writes);eq(f.calls(),[Q1]);
   eq((await send(f,B,Q2,null,false)).body.error,"launch-precondition-required");eq(f.storage.snapshot(),before);eq(f.calls(),[Q1]);
 });
 await test("two tabs claim from the same empty observation; stale new ID is definitely unsent with no write or dispatch",async()=>{
   for(const first of [A,B]){
     const f=fx(),second=first===A?B:A,empty={receipt:null,answerState:"none"};
     eq((await send(f,first,Q1,null,empty)).body.state,"launched");const before=f.storage.snapshot(),writes=f.storage.writes();
     const r=await send(f,second,Q2,null,empty);eq(r.status,409);eq(r.body.error,"launch-observation-stale");eq(r.body.requestId,second);eq(r.body.receipt,first);
     eq(f.storage.snapshot(),before);eq(f.storage.writes(),writes);eq(f.calls(),[Q1]);
     eq((await send(f,second,Q2,null,{receipt:first,answerState:"none"})).body.state,"launched");
     eq(f.calls(),[Q1,Q2]);
   }
 });
 return results;
}
