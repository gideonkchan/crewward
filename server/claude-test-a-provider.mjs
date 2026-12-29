// Standalone owner-only Test A question adapter candidate. Server-only configuration.
// No real fetch binding, default network client, credentials or deployment here.
import {validQuestion} from "./claude-test-a-offline.mjs";
import {composeFiredText,validCode} from "./claude-test-a-reply.mjs";
const PREFIX="https://api.anthropic.com/v1/claude_code/routines/";
const ROUTINE=/^trig_[A-Za-z0-9]{12,80}$(?![\s\S])/;
const TOKEN=/^sk-ant-oat01-[A-Za-z0-9_-]{8,512}$(?![\s\S])/;
const SESSION=/^(?:cse_|session_)[A-Za-z0-9]{12,80}$(?![\s\S])/;
const LINK="https://claude.ai/code/";
const API_VERSION="2026-10-21";
const MAX_BYTES=4096;
const MAX_CHUNKS=128;
const UNKNOWN=()=>({kind:"unknown"});
const KNOWN_REJECTION=Object.freeze({
  400:"invalid_request_error",401:"authentication_error",
  403:"permission_error",404:"not_found_error",429:"rate_limit_error"
});
async function boundedJson(r,decodeUtf8){
  let reader;
  try{
    const type=r.headers.get("content-type");
    if(typeof type!=="string"||
      !/^application\/json(?:\s*;\s*charset\s*=\s*utf-8)?$(?![\s\S])/i.test(type))return null;
    const length=r.headers.get("content-length");
    if(length!==null&&(!/^\d+$(?![\s\S])/.test(length)||Number(length)>MAX_BYTES))return null;
    if(!r.body||typeof r.body.getReader!=="function")return null;
    reader=r.body.getReader();
    const chunks=[];let size=0,count=0;
    for(;;){
      const {done,value}=await reader.read();
      if(done===true)break;
      if(!(value instanceof Uint8Array)||value.length>MAX_BYTES-size||++count>MAX_CHUNKS){
        try{await reader.cancel();}catch{}
        return null;
      }
      chunks.push(value);size+=value.length;
    }
    const bytes=new Uint8Array(size);let offset=0;
    for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
    return JSON.parse(decodeUtf8(bytes));
  }catch{return null;}finally{if(reader)try{reader.releaseLock();}catch{}}
}
// Each injected primitive must be independently reviewed and tested in the
// target Worker. The fetch function is supplied by the authorized composition
// root; this module never chooses a network client, URL, prompt or token from
// request data. Durable core grants dispatch only after one persisted claim.
export function createQuestionProvider({binding,fetchOnce,makeAbortController,
  scheduleTimeout,cancelTimeout,decodeUtf8,replyCode,timeoutMs=5000}){
  let enabled,routineId,fireUrl,token;
  try{({enabled,routineId,fireUrl,token}=binding??{});}catch{throw Error("fixed Test A unavailable");}
  if(enabled!==true||typeof routineId!=="string"||
    !ROUTINE.test(routineId)||typeof fireUrl!=="string"||
    fireUrl!==PREFIX+routineId+"/fire"||
    typeof token!=="string"||!TOKEN.test(token)||
    typeof fetchOnce!=="function"||typeof makeAbortController!=="function"||
    typeof scheduleTimeout!=="function"||typeof cancelTimeout!=="function"||
    typeof decodeUtf8!=="function"||(replyCode!==undefined&&!validCode(replyCode))||!Number.isSafeInteger(timeoutMs)||
    timeoutMs<=0||timeoutMs>15_000)throw Error("fixed Test A unavailable");
  let consumed=false;
  return async function dispatchQuestion(text,...extra){
    if(extra.length!==0||!validQuestion(text)||consumed)return UNKNOWN();
    consumed=true;
    let controller,timer,expired=false;
    try{
      controller=makeAbortController();
      if(!controller?.signal||typeof controller.abort!=="function")return UNKNOWN();
      let resolveTimeout;
      const hardTimeout=new Promise(resolve=>{resolveTimeout=resolve;});
      timer=scheduleTimeout(()=>{
        expired=true;
        try{controller.abort();}catch{}
        resolveTimeout(UNKNOWN());
      },timeoutMs);
      if(timer==null)return UNKNOWN();
      const attempt=Promise.resolve().then(async()=>{
        if(expired)return UNKNOWN();
        // Only the exact validated owner question is supplied to the existing
        // harmless T1387 routine, under its one-time reply code when replies are on. No repo, task, model, URL or token override.
        const r=await fetchOnce(fireUrl,{
          method:"POST",redirect:"manual",cache:"no-store",signal:controller.signal,
          headers:{"authorization":"Bearer "+token,"anthropic-version":API_VERSION,
            "content-type":"application/json","accept":"application/json"},
          body:JSON.stringify({text:replyCode===undefined?text:composeFiredText(replyCode,text)})
        });
        // Never follow Location, including same-host redirects. If the runtime
        // cannot prove the response URL was this exact path, mark unknown.
        if(expired||!r||r.redirected!==false||r.url!==fireUrl||
          typeof r.headers?.get!=="function"||r.headers.get("location")!==null||
          !Number.isSafeInteger(r.status)||r.status>=300&&r.status<400)return UNKNOWN();
        if(r.status!==200&&!Object.hasOwn(KNOWN_REJECTION,r.status))return UNKNOWN();
        const p=await boundedJson(r,decodeUtf8);
        if(expired||!p||typeof p!=="object"||Array.isArray(p))return UNKNOWN();
        if(r.status===200&&p.type==="routine_fire"&&
          typeof p.claude_code_session_id==="string"&&SESSION.test(p.claude_code_session_id)&&
          p.claude_code_session_url===LINK+p.claude_code_session_id){
          return {kind:"confirmedStarted",payload:{type:"routine_fire",
            claude_code_session_id:p.claude_code_session_id,
            claude_code_session_url:p.claude_code_session_url}};
        }
        if(Object.hasOwn(KNOWN_REJECTION,r.status)&&p.type==="error"&&
          p.error?.type===KNOWN_REJECTION[r.status])return {kind:"definitelyRejected"};
        return UNKNOWN();
      }).catch(()=>UNKNOWN());
      return await Promise.race([hardTimeout,attempt]);
    }catch{return UNKNOWN();}finally{if(timer!==undefined)try{cancelTimeout(timer);}catch{}}
  };
}
