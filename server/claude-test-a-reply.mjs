// "Claude's answer inside CrewWard": the reply hostname's only surface, one
// stateless MCP endpoint with two tools. Two locks: who is calling (mode "access":
// the owner's own signed Cloudflare Access assertion; mode "key": a connector
// key), then a one-time 256-bit code per question.
// Nothing here logs, and no refusal says which check failed.
export const REPLY_PATH="/mcp";
export const ANSWER_MAX=8000;
export const REPLY_BODY_MAX=65_536;
export const PROTOCOL_VERSIONS=Object.freeze(["2025-11-25","2025-06-18","2025-03-26"]);
export const FAILURE_LIMIT=20,FAILURE_WINDOW_MS=60_000;
// Browser-side callers other than Claude itself are refused; none sent is fine.
const ORIGINS=Object.freeze([null,"https://claude.ai","https://claude.com"]);
const HOST=/^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$(?![\s\S])/;
const KEY=/^[A-Za-z0-9._~+\/=-]{32,512}$(?![\s\S])/;
const AUD=/^[A-Za-z0-9_-]{16,256}$(?![\s\S])/;
// Both change on every enabling: Cloudflare's id of the deployed Worker version,
// and the activation name Infra renews.
const VERSION=/^[A-Za-z0-9-]{16,64}$(?![\s\S])/,ACTIVATION=/^[A-Za-z0-9._-]{8,64}$(?![\s\S])/;
const CODE=/^[A-Za-z0-9_-]{43}$(?![\s\S])/;
const HASH=/^[a-f0-9]{64}$(?![\s\S])/;
const trim=v=>typeof v==="string"?v.trim():v;
export const validCode=v=>typeof v==="string"&&CODE.test(v);
// The hostname alone decides routing; it is live only with an explicit mode.
export function readReplyHost(env){
  const v=trim(env.CREWWARD_REPLY_HOST);
  return typeof v==="string"&&HOST.test(v)?v:null;
}
// main is the checked main-host config. Its audience must never open this host.
export function readReplyConfig(env,main){
  const host=readReplyHost(env),mode=trim(env.CREWWARD_REPLY_AUTH);
  if(!host||!main||"https://"+host===main.origin)return null;
  const version=env.CF_VERSION_METADATA?.id,activation=trim(env.CREWWARD_REPLY_ACTIVATION);
  if(typeof version!=="string"||!VERSION.test(version)||typeof activation!=="string"||!ACTIVATION.test(activation))return null;
  const origin="https://"+host;
  if(mode==="access"){
    const audience=trim(env.CREWWARD_REPLY_AUD);
    return typeof audience==="string"&&AUD.test(audience)&&audience!==main.audience?
      Object.freeze({origin,mode,audience,version,activation}):null;
  }
  const key=trim(env.CREWWARD_REPLY_KEY);
  return mode==="key"&&typeof key==="string"&&KEY.test(key)?Object.freeze({origin,mode,key,version,activation}):null;
}
// Hashed, then stored beside each code: a code lives only under the exact
// settings, owner, routine and deployed version it was issued with.
export function replyFingerprintText(reply,main){
  return JSON.stringify(["crewward-reply-config-v2",reply.version,reply.activation,reply.mode,reply.origin,reply.audience??reply.key,
    main.origin,main.audience,
    main.issuer,main.ownerEmail.toLowerCase(),main.routineId]);
}
export function sameDigest(a,b){
  if(typeof a!=="string"||typeof b!=="string"||!HASH.test(a)||!HASH.test(b))return false;
  let d=0;for(let i=0;i<64;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);
  return d===0;
}
export function encodeCode(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.length!==32)throw Error("private Test A unavailable");
  return btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
}
// Exactly three lines. The question is one JSON string, so a line break typed
// by the owner is escaped and can never start a second CODE line.
export function composeFiredText(code,question){
  if(!validCode(code)||typeof question!=="string")throw Error("private Test A unavailable");
  return "CREWWARD-REPLY v1\nCODE: "+code+"\nQUESTION: "+JSON.stringify(question);
}
// The same three lines for a follow-up, then what to do with it.
export function composeNextText(code,question){
  return composeFiredText(code,question).replace("CREWWARD-REPLY v1","CREWWARD-NEXT v1")+
    "\nThis is the owner's next message in this conversation. Answer it with send_answer, using this code. Then call next_question with this code.";
}
export const NO_QUESTION="No question yet. Call next_question again now with the same code. Don't write anything in between.";
export const CONVERSATION_ENDED="The conversation has ended. Stop here.";
export function validAnswer(x){
  if(typeof x!=="string"||x.length>ANSWER_MAX*2||!x.trim()||!x.isWellFormed()||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(x))return false;
  return [...x].length<=ANSWER_MAX;
}
// A per-instance backstop, not a lock: it resets with the instance and is not
// shared between them. Counts failures only. Callers check the credential FIRST, so a flood of bad
// attempts can never refuse the right key or the right code.
export function createFailureLimit({limit=FAILURE_LIMIT,windowMs=FAILURE_WINDOW_MS}={}){
  let start=0,count=0;
  return Object.freeze({exceeded(t){
    if(t<start||t-start>=windowMs){start=t;count=0;}
    if(count>=limit)return true;
    count++;return false;
  }});
}
const TOOL=Object.freeze({name:"send_answer",title:"Send the answer to CrewWard",
  description:"Send the plain-text answer to the owner's CrewWard question. Call once per question, with the code from that question's CODE line.",
  inputSchema:{type:"object",properties:{
    code:{type:"string",description:"The one-time code from the CODE line."},
    answer:{type:"string",minLength:1,maxLength:ANSWER_MAX,description:"The answer as plain text, 1 to 8,000 characters."}
  },required:["code","answer"],additionalProperties:false},
  annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false}});
const NEXT_TOOL=Object.freeze({name:"next_question",title:"Wait for the next CrewWard question",
  description:"After send_answer, wait for the owner's next question in this conversation. Use the code of the question you just answered. If there is no question yet, call it again.",
  inputSchema:{type:"object",properties:{
    code:{type:"string",description:"The code of the question you just answered."}
  },required:["code"],additionalProperties:false},
  annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}});
const plain=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
export function createReplyEndpoint({digestHex,encodeUtf8,decodeUtf8,makeResponse,now}){
  const keyFailures=createFailureLimit();
  const HEADERS={"cache-control":"no-store","x-content-type-options":"nosniff",
    "referrer-policy":"no-referrer","x-robots-tag":"noindex, nofollow"};
  const empty=(status,extra={})=>makeResponse(null,{status,headers:{...HEADERS,...extra}});
  const send=(body,status=200)=>makeResponse(JSON.stringify({jsonrpc:"2.0",...body}),
    {status,headers:{...HEADERS,"content-type":"application/json"}});
  const fail=(id,code,message,status=200)=>send({id,error:{code,message}},status);
  const toolText=(id,text,isError)=>send({id,result:{content:[{type:"text",text}],isError}});
  const limited=()=>empty(429,{"retry-after":"60"});
  async function authorized(request,key){
    // Claude's documented request headers: authorization (value sent exactly as
    // typed, so the scheme is included) or x-api-key.
    const auth=request.headers.get("authorization");
    const given=auth===null?request.headers.get("x-api-key"):/^bearer +(\S+)$/i.exec(auth)?.[1];
    const candidate=typeof given==="string"&&given.length<=512?given:"";
    const [a,b]=await Promise.all([digestHex(encodeUtf8(candidate)),digestHex(encodeUtf8(key))]);
    return sameDigest(a,b);
  }
  // undefined = over the cap; null = not readable UTF-8 text.
  async function readBody(request){
    const length=request.headers.get("content-length");
    if(length!==null&&(!/^\d+$/.test(length)||Number(length)>REPLY_BODY_MAX))return undefined;
    if(!request.body)return null;
    const reader=request.body.getReader(),chunks=[];let size=0,reads=0;
    try{
      for(;;){
        const {done,value}=await reader.read();if(done)break;
        if(!(value instanceof Uint8Array)||value.length>REPLY_BODY_MAX-size||++reads>1024){await reader.cancel();return undefined;}
        chunks.push(value);size+=value.length;
      }
      const bytes=new Uint8Array(size);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.length;}
      return decodeUtf8(bytes);
    }catch{return null;}finally{try{reader.releaseLock();}catch{}}
  }
  async function callTool(id,params,{submit,next},authorizedUntil){
    if(!plain(params)||![TOOL.name,NEXT_TOOL.name].includes(params.name))return fail(id,-32602,"Unknown tool");
    const a=params.arguments,keys=plain(a)?Object.keys(a):[];
    if(params.name===NEXT_TOOL.name){
      if(keys.length!==1||typeof a.code!=="string")return toolText(id,"Send exactly one field: code.",true);
      if(authorizedUntil!==null&&authorizedUntil<=now())return empty(403);
      const r=await next(await digestHex(encodeUtf8(a.code.slice(0,256))),authorizedUntil);
      // The wait can outlast the sign-in. Then nothing is told but "call again":
      // that call needs a fresh sign-in, and gets any question held back here.
      if(authorizedUntil!==null&&authorizedUntil<=now())return toolText(id,NO_QUESTION,false);
      if(r?.kind==="question")return toolText(id,composeNextText(r.code,r.text),false);
      if(r?.kind==="none")return toolText(id,NO_QUESTION,false);
      if(r?.kind==="ended")return toolText(id,CONVERSATION_ENDED,false);
      if(r?.accepted!==false)return empty(503);
      return r.limited===true?limited():toolText(id,"The code was not accepted.",true);
    }
    if(keys.length!==2||!Object.hasOwn(a,"code")||!Object.hasOwn(a,"answer")||
      typeof a.code!=="string"||!validAnswer(a.answer))
      return toolText(id,"Send exactly two fields: code, and answer as plain text of 1 to 8,000 characters.",true);
    if(authorizedUntil!==null&&authorizedUntil<=now())return empty(403);
    // A misshapen code takes the same path and answer as a wrong one.
    const r=await submit(await digestHex(encodeUtf8(a.code.slice(0,256))),a.answer,authorizedUntil);
    if(r?.accepted===true)return toolText(id,"Answer delivered. Now call next_question with the same code.",false);
    if(r?.accepted!==false)return empty(503);
    return r.limited===true?limited():toolText(id,"The answer was not accepted.",true);
  }
  return async function handle(request,url,{mode,key,verify,submit,next}){
    try{
      if(url.pathname!==REPLY_PATH||url.search||url.hash||url.username||url.password)return empty(404);
      if(request.method!=="POST")return empty(405,{allow:"POST"});
      // Bare refusals: Access in front supplies the OAuth discovery, not us.
      let authorizedUntil=null;
      if(mode==="access"){
        if(!request.headers.get("cf-access-jwt-assertion"))return empty(401);
        const owner=await verify(request);
        if(owner?.verified!==true||owner.human!==true)return empty(403);
        authorizedUntil=owner.expiresAt;
      }else if(mode!=="key")return empty(404);
      else if(!await authorized(request,key))return keyFailures.exceeded(now())?limited():empty(401);
      if(!ORIGINS.includes(request.headers.get("origin")))return empty(403);
      if(!/^application\/json(?:\s*;\s*charset\s*=\s*"?utf-8"?)?$/i.test(request.headers.get("content-type")??"")||
        !["identity",null].includes(request.headers.get("content-encoding")))return empty(415);
      const raw=await readBody(request);
      if(raw===undefined)return empty(413);
      let m;try{m=JSON.parse(raw);}catch{return fail(null,-32700,"Parse error",400);}
      const hasId=plain(m)&&Object.hasOwn(m,"id");
      if(!plain(m)||m.jsonrpc!=="2.0"||typeof m.method!=="string"||
        (hasId&&!(typeof m.id==="string"&&m.id.length<=256)&&!Number.isSafeInteger(m.id))||
        (Object.hasOwn(m,"params")&&!plain(m.params)))return fail(null,-32600,"Invalid Request",400);
      const version=request.headers.get("mcp-protocol-version");
      if(m.method!=="initialize"&&version!==null&&!PROTOCOL_VERSIONS.includes(version))
        return fail(hasId?m.id:null,-32600,"Unsupported protocol version",400);
      // Notifications never act and never get a body, whatever their name.
      if(!hasId)return empty(202);
      switch(m.method){
        case "initialize":{
          const asked=m.params?.protocolVersion;
          if(typeof asked!=="string")return fail(m.id,-32602,"Invalid params");
          return send({id:m.id,result:{protocolVersion:PROTOCOL_VERSIONS.includes(asked)?asked:PROTOCOL_VERSIONS[0],
            capabilities:{tools:{}},serverInfo:{name:"crewward-reply",version:"1.1.0"}}});
        }
        case "ping":return send({id:m.id,result:{}});
        case "tools/list":return send({id:m.id,result:{tools:[TOOL,NEXT_TOOL]}});
        case "tools/call":return await callTool(m.id,m.params,{submit,next},authorizedUntil);
        default:return fail(m.id,-32601,"Method not found");
      }
    }catch{return empty(503);}
  };
}
