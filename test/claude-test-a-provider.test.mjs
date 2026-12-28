// Exact offline fixture. All responses, timeouts and tokens are synthetic.
const URL="https://api.anthropic.com/v1/claude_code/routines/trig_abcdefghijklmnopqrst/fire";
const ID="trig_abcdefghijklmnopqrst",TOKEN="sk-ant-oat01-SYNTHETIC-NOT-A-SECRET";
const QUESTION="what is 31 plus 27?";
const SID="cse_0123456789abcdefghijkl",LINK="https://claude.ai/code/"+SID;
const SUCCESS={type:"routine_fire",claude_code_session_id:SID,claude_code_session_url:LINK};
const eq=(a,b)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error("expected "+JSON.stringify(b)+" got "+JSON.stringify(a));};
const assert=v=>{if(!v)throw Error("assertion failed");};
const bytes=s=>Uint8Array.from(Array.from(s,x=>x.charCodeAt(0)));
function response({status=200,url=URL,redirected=false,payload=SUCCESS,headers={},chunks}={}){
  const h={"content-type":"application/json",...headers};
  let i=0;const values=chunks??[bytes(JSON.stringify(payload))];
  return {status,url,redirected,headers:{get:k=>h[k]??null},body:{getReader:()=>({
    read:async()=>i<values.length?{done:false,value:values[i++]}:{done:true},
    cancel:async()=>{},releaseLock:()=>{}
  })}};
}
function fixture(create,options={}){
 let callback=null,aborted=0,clears=0,calls=[];
 const binding={enabled:true,routineId:ID,fireUrl:URL,token:TOKEN,...options.binding};
 const deps={binding,
  fetchOnce:async(url,init)=>{calls.push({url,init});return options.reply?options.reply(url,init):response();},
  makeAbortController:()=>({signal:{mock:true},abort:()=>{aborted++;}}),
  scheduleTimeout:(cb,ms)=>{eq(ms,5000);callback=cb;return 1;},
  cancelTimeout:id=>{eq(id,1);clears++;},decodeUtf8:a=>{if(a.some(x=>x>127))throw Error("fixture nonascii");return String.fromCharCode(...a);},
  ...options.deps
 };
 return {launch:create(deps),binding,calls:()=>calls,abort:()=>aborted,clear:()=>clears,
   timeout:()=>{if(!callback)throw Error("timer unavailable");callback();}};
}
export async function runTests(create){
 const out=[];
 async function test(name,fn){try{await fn();out.push({name,passed:true});}catch(e){out.push({name,passed:false,error:String(e)});}}
 const unknown={kind:"unknown"},launched={kind:"confirmedStarted",payload:SUCCESS};
 const reject={kind:"definitelyRejected"};
 const fx=o=>fixture(create,o);
 await test("exact reviewed destination, method, headers, exact owner-entered harmless math question, private body",async()=>{
   const f=fx();eq(await f.launch(QUESTION),launched);const [c]=f.calls();eq(c.url,URL);
   eq(c.init,{method:"POST",redirect:"manual",cache:"no-store",signal:{mock:true},
     headers:{authorization:"Bearer "+TOKEN,"anthropic-version":"2026-10-21","content-type":"application/json",accept:"application/json"},
     body:'{"text":"what is 31 plus 27?"}'});
   eq(f.calls().length,1);eq(f.clear(),1);eq(f.abort(),0);
 });
 await test("target configuration rejects alternate host, path, id, scheme, query, fragment, username, port",async()=>{
   for(const patch of [
     {fireUrl:"https://other.invalid/v1/claude_code/routines/"+ID+"/fire"},
     {fireUrl:URL.replace("https:","http:")},{fireUrl:URL+"?x=1"},{fireUrl:URL+"#x"},
     {fireUrl:URL.replace("api.anthropic.com","api.anthropic.com:443")},
     {fireUrl:URL.replace("api.anthropic.com","user@api.anthropic.com")},
     {fireUrl:URL+"/"},{fireUrl:URL.replace(ID,"trig_wrongabcdefghijkl")},
     {fireUrl:URL.replace("/fire","/../fire")},{fireUrl:URL.replace("api.","API.")},
     {routineId:"routine_abcdefghijkl"},{routineId:ID+"/fire"},
     {token:"not-the-right-scope"},{token:TOKEN+"\r\nextra"},{enabled:false}
   ]){let threw=false;try{fx({binding:patch});}catch(e){threw=true;eq(String(e),"Error: fixed Test A unavailable");}assert(threw);}
 });
 await test("routine, scoped token and session identifiers with trailing controls are never accepted",async()=>{
   for(const suffix of ["\n","\r","\u2028","\u2029"]){
     for(const patch of [{routineId:ID+suffix,fireUrl:URL.replace(ID,ID+suffix)},{token:TOKEN+suffix}]){
       let threw=false;try{fx({binding:patch});}catch{threw=true;}assert(threw);
     }
     const f=fx({reply:async()=>response({payload:{...SUCCESS,claude_code_session_id:SID+suffix,claude_code_session_url:LINK+suffix}})});
     eq(await f.launch(QUESTION),unknown);eq(f.calls().length,1);
   }
 });
 await test("configuration getter failure is generic and never includes private details",async()=>{
   let threw=false;try{create({binding:{get enabled(){throw Error(TOKEN)}}});}catch(e){threw=true;eq(String(e),"Error: fixed Test A unavailable");}assert(threw);
 });
 await test("arguments cannot replace fixed payload or destination, no fetch at all",async()=>{
   const f=fx();eq(await f.launch({text:"different",url:"https://evil.invalid",token:"sensitive"}),unknown);
   eq(await f.launch(QUESTION,{url:"https://evil.invalid"}),unknown);
   eq(f.calls().length,0);eq(await f.launch(QUESTION),launched);eq(f.calls().length,1);
 });
 await test("exact accepted Unicode/whitespace question passes unchanged; invalid input never calls provider",async()=>{
   const q="  \u4f60\u597d?\n \ud83c\udf1e ";const f=fx();eq(await f.launch(q),launched);eq(JSON.parse(f.calls()[0].init.body),{text:q});
   for(const bad of [""," ","a".repeat(1001),"a\r","\ud800",{},null]){
     const g=fx();eq(await g.launch(bad),unknown);eq(g.calls().length,0);}
 });
 await test("mutable binding is snapshotted at validation, caller cannot redirect after creation",async()=>{
   const f=fx();f.binding.fireUrl="https://evil.invalid";f.binding.routineId="other";f.binding.token="changed";
   eq(await f.launch(QUESTION),launched);eq(f.calls()[0].url,URL);eq(f.calls()[0].init.headers.authorization,"Bearer "+TOKEN);
 });
 await test("one-shot adapter returns unknown on all repeat calls",async()=>{
   const f=fx();eq(await f.launch(QUESTION),launched);eq(await f.launch(QUESTION),unknown);eq(f.calls().length,1);
 });
 await test("concurrent requests cannot issue two synthetic provider calls",async()=>{
   let release,arrived;const wait=new Promise(r=>{release=r;});const entered=new Promise(r=>{arrived=r;});
   const f=fx({reply:async()=>{arrived();await wait;return response();}});
   const first=f.launch(QUESTION);await entered;eq(await f.launch(QUESTION),unknown);eq(f.calls().length,1);release();eq(await first,launched);
 });
 await test("manual redirect hard-stop, no follow or second call",async()=>{
   for(const options of [{status:301},{status:302,headers:{location:URL}},
     {status:307,headers:{location:"https://evil.invalid"}},{status:308},
     {status:200,redirected:true},{status:200,url:"https://other.invalid"},
     {status:200,headers:{location:URL}}]){
       const f=fx({reply:async()=>response(options)});eq(await f.launch(QUESTION),unknown);
       eq(f.calls().length,1);eq(await f.launch(QUESTION),unknown);eq(f.calls().length,1);
   }
 });
 await test("success must be exact matching cse_ or session_ fresh link with no extra origin/path syntax",async()=>{
   for(const payload of [{...SUCCESS,type:"other"},{...SUCCESS,claude_code_session_url:"https://evil.invalid/code/"+SID},
     {...SUCCESS,claude_code_session_url:LINK+"?x=1"},{...SUCCESS,claude_code_session_url:LINK+"/"},
     {...SUCCESS,claude_code_session_url:LINK+"#fragment"},{...SUCCESS,claude_code_session_id:"cse_differentabcdefghijkl"},
     {...SUCCESS,claude_code_session_id:"session_short",claude_code_session_url:"https://claude.ai/code/session_short"},
     {type:"routine_fire",claude_code_session_id:SID},null]){
       const f=fx({reply:async()=>response({payload})});eq(await f.launch(QUESTION),unknown);
   }
 });
 await test("verified known rejection is terminal, only documented error status/type pairs",async()=>{
   for(const [status,type] of [[400,"invalid_request_error"],[401,"authentication_error"],[403,"permission_error"],[404,"not_found_error"],[429,"rate_limit_error"]]){
     const f=fx({reply:async()=>response({status,payload:{type:"error",error:{type,message:"private synthetic detail"}}})});
     eq(await f.launch(QUESTION),reject);eq(await f.launch(QUESTION),unknown);eq(f.calls().length,1);
   }
   const f=fx({reply:async()=>response({status:400,payload:{type:"error",error:{type:"not_found_error"}}})});
   eq(await f.launch(QUESTION),unknown);
 });
 await test("unexpected HTTP status or malformed body never confirms or retries",async()=>{
   for(const status of [0,201,204,418,500,502,503]){
     const f=fx({reply:async()=>response({status})});eq(await f.launch(QUESTION),unknown);eq(await f.launch(QUESTION),unknown);eq(f.calls().length,1);
   }
   for(const chunks of [[bytes("not-json")],[Uint8Array.of(0xff)],[]]){
     const f=fx({reply:async()=>response({chunks})});eq(await f.launch(QUESTION),unknown);
   }
 });
 await test("response byte and chunk caps and exact JSON content type",async()=>{
   for(const cfg of [{headers:{"content-length":"4097"}},{headers:{"content-length":"not-a-number"}},
     {headers:{"content-type":"text/html"}},{headers:{"content-type":"application/json; charset=bogus"}},
     {chunks:[new Uint8Array(4097)]},{chunks:Array.from({length:129},()=>new Uint8Array(0))}]){
     const f=fx({reply:async()=>response(cfg)});eq(await f.launch(QUESTION),unknown);eq(f.calls().length,1);
   }
   const f=fx({reply:async()=>response({headers:{"content-type":"Application/JSON; charset=UTF-8"}})});
   eq(await f.launch(QUESTION),launched);
 });
 await test("timeout wins and aborts even if synthetic provider ignores abort; late result cannot retry",async()=>{
   let release,arrived;const wait=new Promise(r=>{release=r;});const entered=new Promise(r=>{arrived=r;});
   const f=fx({reply:async()=>{arrived();await wait;return response();}});
   const p=f.launch(QUESTION);await entered;f.timeout();eq(await p,unknown);eq(f.abort(),1);eq(f.clear(),1);release();
   eq(await f.launch(QUESTION),unknown);eq(f.calls().length,1);
 });
 await test("timeout also bounds a stalled synthetic response stream",async()=>{
   let entered;const reading=new Promise(r=>{entered=r;});
   const f=fx({reply:async()=>({...response(),body:{getReader:()=>({read:async()=>{entered();return new Promise(()=>{});},releaseLock:()=>{}})}})});
   const p=f.launch(QUESTION);await reading;f.timeout();eq(await p,unknown);eq(f.abort(),1);eq(await f.launch(QUESTION),unknown);eq(f.calls().length,1);
 });
 await test("timer setup failure or missing handle prevents dispatch",async()=>{
   for(const scheduleTimeout of [()=>{throw Error("timer failure");},()=>undefined]){
     const f=fx({deps:{scheduleTimeout}});eq(await f.launch(QUESTION),unknown);eq(f.calls().length,0);
   }
 });
 await test("transport exceptions are unknown without private error details, no retry",async()=>{
   const f=fx({reply:async()=>{throw Error(TOKEN+" response failure");}});
   eq(await f.launch(QUESTION),unknown);eq(await f.launch(QUESTION),unknown);eq(f.calls().length,1);
 });
 await test("documented session_ ID and exact matching link accepted, mismatches or trailing controls refused",async()=>{
  const sid="session_0123456789abcdefghijkl",payload={...SUCCESS,claude_code_session_id:sid,claude_code_session_url:"https://claude.ai/code/"+sid};
  const f=fx({reply:async()=>response({payload})});eq(await f.launch(QUESTION),{kind:"confirmedStarted",payload});
  for(const bad of [{...payload,claude_code_session_url:LINK},{...payload,claude_code_session_url:payload.claude_code_session_url+"/"},{...payload,claude_code_session_id:sid+"\n",claude_code_session_url:payload.claude_code_session_url+"\n"}]){
    const g=fx({reply:async()=>response({payload:bad})});eq(await g.launch(QUESTION),unknown);eq(g.calls().length,1);
  }
 });
 return out;
}
