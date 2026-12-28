// Private Worker entry runtime candidate. No deployment configuration.
// Dependencies are provided by the reviewed Worker composition root (or tests).
import {createExactBundledAssets} from "./claude-test-a-composition.mjs";
import {createAccessVerifier,createPrivateTestAWorker,ownerKeyFor} from "./claude-test-a-worker.mjs";
import {createQuestionProvider} from "./claude-test-a-provider.mjs";
export const FIXED_DO_NAME="crewward-owner-test-a-v1";
const ROUTINE=/^trig_[A-Za-z0-9]{12,80}$(?![\s\S])/;
const TOKEN=/^sk-ant-oat01-[A-Za-z0-9_-]{8,512}$(?![\s\S])/;
const FIRE="https://api.anthropic.com/v1/claude_code/routines/";
const ISSUER=/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$(?![\s\S])/;
const AUD=/^[A-Za-z0-9_-]{16,256}$(?![\s\S])/;
const EMAIL=/^[^\s@\x00-\x1f\x7f]{1,128}@[^\s@\x00-\x1f\x7f]{1,128}$(?![\s\S])/;
const REQUIRED=Object.freeze(["iss","aud","sub","email","exp","nbf","type"]);
const JWKS_MAX_BYTES=32_768;
const MAX_KEYS=8;
const KEY_TTL_MS=300_000;
const KEY_TIMEOUT_MS=3000;
const keyId=/^[A-Za-z0-9_-]{1,128}$(?![\s\S])/;
const modulus=/^[A-Za-z0-9_-]{342,1024}$(?![\s\S])/;
const exponent=/^[A-Za-z0-9_-]{1,16}$(?![\s\S])/;
export const trimConfig=v=>typeof v==="string"?v.replace(/^[ \t\r\n]+|[ \t\r\n]+$(?![\s\S])/g,""):v;
const stripSlash=v=>typeof v==="string"&&v.endsWith("/")?v.slice(0,-1):v;
function generic(){return Error("private Test A unavailable");}
function exactOrigin(value,parseUrl){
  try{const u=parseUrl(value);return typeof value==="string"&&u.origin===value&&
    u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash;}
  catch{return false;}
}
// Values remain strictly server-only. Explicit enable, exact issuer/audience,
// exact owner email and exact routine URL/ID must all be configured. No user
// form or request can choose these. This guard verifies shape, not ownership of
// the actual token or provider permission (separate owner acceptance gate).
export function readTestAConfig(env,parseUrl){
  let enabled,origin,issuer,audience,ownerEmail,routineId,fireUrl,token;
  try{enabled=env.CREWWARD_TEST_A_ENABLED;origin=env.CREWWARD_TEST_A_ORIGIN;
    issuer=env.CREWWARD_TEST_A_ACCESS_ISSUER;audience=env.CREWWARD_TEST_A_ACCESS_AUD;
    ownerEmail=env.CREWWARD_TEST_A_OWNER_EMAIL;routineId=env.CREWWARD_TEST_A_ROUTINE_ID;
    fireUrl=env.CREWWARD_TEST_A_URL;token=env.CREWWARD_TEST_A_TOKEN;}
  catch{return null;}
  [enabled,origin,issuer,audience,ownerEmail,routineId,fireUrl,token]=[enabled,origin,issuer,audience,ownerEmail,routineId,fireUrl,token].map(trimConfig);
  origin=stripSlash(origin);issuer=stripSlash(issuer);fireUrl=stripSlash(fireUrl);
  if(enabled!=="true"||!exactOrigin(origin,parseUrl)||typeof issuer!=="string"||
    !ISSUER.test(issuer)||!exactOrigin(issuer,parseUrl)||typeof audience!=="string"||!AUD.test(audience)||
    typeof ownerEmail!=="string"||!EMAIL.test(ownerEmail)||ownerEmail.includes("*")||typeof routineId!=="string"||
    !ROUTINE.test(routineId)||typeof fireUrl!=="string"||fireUrl!==FIRE+routineId+"/fire"||
    typeof token!=="string"||!TOKEN.test(token))return null;
  return Object.freeze({origin,issuer,audience,ownerEmail,routineId,fireUrl,token});
}
// Public keys only. Reject unknown/private key material and duplicate kid.
// JOSE independently validates actual RSA keys/signatures; this is just bounded
// input normalization, not custom cryptography.
function normalizeKeys(value){
  if(!value||!Array.isArray(value.keys)||value.keys.length<1||value.keys.length>MAX_KEYS)throw generic();
  const seen=new Set(),keys=[];
  for(const k of value.keys){
    if(!k||k.kty!=="RSA"||k.alg!=="RS256"||k.use!=="sig"||
      typeof k.kid!=="string"||!keyId.test(k.kid)||seen.has(k.kid)||
      typeof k.n!=="string"||!modulus.test(k.n)||typeof k.e!=="string"||!exponent.test(k.e)||
      ["d","p","q","dp","dq","qi","oth","k"].some(x=>Object.hasOwn(k,x)))
      throw generic();
    seen.add(k.kid);keys.push({kty:"RSA",alg:"RS256",use:"sig",kid:k.kid,n:k.n,e:k.e});
  }
  return {keys};
}
async function boundedPublicJson(response,decodeUtf8){
  let reader;
  try{
    const ct=response.headers.get("content-type"),length=response.headers.get("content-length");
    if(typeof ct!=="string"||!/^application\/json(?:\s*;\s*charset\s*=\s*utf-8)?$(?![\s\S])/i.test(ct)||
      length!==null&&(!/^\d+$(?![\s\S])/.test(length)||Number(length)>JWKS_MAX_BYTES)||
      typeof response.body?.getReader!=="function")throw generic();
    reader=response.body.getReader();
    const chunks=[];let size=0,count=0;
    for(;;){
      const r=await reader.read();if(r.done===true)break;
      if(!(r.value instanceof Uint8Array)||r.value.length>JWKS_MAX_BYTES-size||++count>128){
        try{await reader.cancel();}catch{}throw generic();
      }
      chunks.push(r.value);size+=r.value.length;
    }
    const bytes=new Uint8Array(size);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.length;}
    return JSON.parse(decodeUtf8(bytes));
  }catch{throw generic();}finally{if(reader)try{reader.releaseLock();}catch{}}
}
// Fixed issuer's public certificates endpoint only, no redirects, no assertion
// or cookie sent; key refresh is bounded by a cache lifetime, not token kid.
// Never accept stale keys after failed refresh. Actual JOSE functions injected
// by the production entry, synthetic JOSE keys by local runtime tests.
export function createPublicJwksVerifier({issuer,audience,fetchPublicKeys,
  createLocalJWKSet,jwtVerify,makeAbortController,scheduleTimeout,cancelTimeout,
  decodeUtf8,now}){
  if(typeof issuer!=="string"||!ISSUER.test(issuer)||typeof audience!=="string"||!AUD.test(audience)||
    [fetchPublicKeys,createLocalJWKSet,jwtVerify,makeAbortController,scheduleTimeout,
      cancelTimeout,decodeUtf8,now].some(x=>typeof x!=="function"))throw generic();
  const endpoint=issuer+"/cdn-cgi/access/certs";
  let cached=null,loadedAt=0,inFlight=null;
  async function loadPublicKeys(){
    let timer,controller,expired=false;
    try{
      controller=makeAbortController();
      if(!controller?.signal||typeof controller.abort!=="function")throw generic();
      let rejectTimeout;
      const timeout=new Promise((_,reject)=>{rejectTimeout=reject;});
      timer=scheduleTimeout(()=>{expired=true;try{controller.abort();}catch{}rejectTimeout(generic());},KEY_TIMEOUT_MS);
      if(timer==null)throw generic();
      const attempt=Promise.resolve().then(async()=>{
        if(expired)throw generic();
        const r=await fetchPublicKeys(endpoint,{method:"GET",redirect:"manual",cache:"no-store",
          signal:controller.signal,headers:{accept:"application/json"}});
        if(expired||!r||r.status!==200||r.redirected!==false||r.url!==endpoint||
          typeof r.headers?.get!=="function"||r.headers.get("location")!==null)throw generic();
        const value=await boundedPublicJson(r,decodeUtf8);
        if(expired)throw generic();
        return createLocalJWKSet(normalizeKeys(value));
      });
      return await Promise.race([timeout,attempt]);
    }catch{throw generic();}finally{if(timer!==undefined)try{cancelTimeout(timer);}catch{}}
  }
  async function localKeys(){
    const t=now();
    if(!Number.isSafeInteger(t))throw generic();
    if(cached&&t>=loadedAt&&t-loadedAt<KEY_TTL_MS)return cached;
    cached=null;
    if(inFlight){await inFlight;if(!cached)throw generic();return cached;}
    inFlight=loadPublicKeys().then(keys=>{
      const at=now();if(!Number.isSafeInteger(at)||at<t)throw generic();
      cached=keys;loadedAt=at;
    });
    try{await inFlight;if(!cached)throw generic();return cached;}
    catch{cached=null;throw generic();}finally{inFlight=null;}
  }
  return async function verifyAssertion(assertion,expected){
    try{
      if(typeof assertion!=="string"||assertion.length>8192||
        expected?.issuer!==issuer||expected.audience!==audience||
        !Array.isArray(expected.algorithms)||expected.algorithms.length!==1||
        expected.algorithms[0]!=="RS256"||expected.clockTolerance!==0)throw generic();
      const keys=await localKeys();
      return await jwtVerify(assertion,keys,{issuer,audience,algorithms:["RS256"],
        clockTolerance:0,requiredClaims:[...REQUIRED]});
    }catch{throw generic();}
  };
}
const sameConfig=(a,b)=>a&&b&&["origin","issuer","audience","ownerEmail",
  "routineId","fireUrl","token"].every(k=>a[k]===b[k]);
// No token, JWT assertion or arbitrary network destination is ever forwarded
// to the Durable Object. Its name is constant across subject/config changes.
export function createEntryRuntime({reviewedManifest,entries,digestHex,makeResponse,
  parseUrl,fetchPublicKeys,fetchProvider,createLocalJWKSet,jwtVerify,
  makeAbortController,scheduleTimeout,cancelTimeout,decodeUtf8,encodeUtf8,now}){
  if([digestHex,makeResponse,parseUrl,fetchPublicKeys,fetchProvider,createLocalJWKSet,
    jwtVerify,makeAbortController,scheduleTimeout,cancelTimeout,decodeUtf8,encodeUtf8,now].some(x=>typeof x!=="function"))throw generic();
  let assetsPromise=null,verifierKey=null,verifier=null;
  const deny=(status,page=false)=>makeResponse(page?
    "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>Private CrewWard</title><main><h1>CrewWard is private</h1><p>"+
      (status===403?"Sign in with the approved Cloudflare Access account, then reload this page. If access still fails, contact the site owner.":
      "Test A is not available right now. Check with the site owner before trying again.")+"</p></main></html>":
    JSON.stringify({version:2,feature:"claude-test-a",available:false}),{status,headers:{"content-type":page?"text/html; charset=utf-8":"application/json",
    "cache-control":"no-store, private","x-content-type-options":"nosniff",
    "referrer-policy":"no-referrer","cross-origin-resource-policy":"same-origin",
    "content-security-policy":"default-src 'none'; frame-ancestors 'none'; base-uri 'none'"}});
  // Manifest verification is cached per isolate, never client-provided.
  function assets(){
    if(!assetsPromise)assetsPromise=createExactBundledAssets({reviewedManifest,entries,digestHex,makeResponse});
    return assetsPromise;
  }
  function jwt(config){
    const key=config.issuer+"\n"+config.audience;
    if(key!==verifierKey){
      verifier=createPublicJwksVerifier({issuer:config.issuer,audience:config.audience,
        fetchPublicKeys,createLocalJWKSet,jwtVerify,makeAbortController,scheduleTimeout,
        cancelTimeout,decodeUtf8,now});verifierKey=key;
    }
    return verifier;
  }
  return Object.freeze({async fetch(request,env){
    let page=false;
    try{
      const u=parseUrl(request.url);page=u.pathname==="/admin"||u.pathname==="/admin/";
      const config=readTestAConfig(env,parseUrl);
      if(!config)return deny(503,page);
      if(u.origin!==config.origin||u.username||u.password||u.search||u.hash)return deny(403,page);
      const digestOwner=email=>digestHex(encodeUtf8("crewward-test-a-owner\0"+email));
      const ownerKey=await digestOwner(ownerKeyFor(config.ownerEmail));
      // Verified signed application token is the sole identity proof. Cache only
      // in this invocation; no context/user_uuid comparison, raw assertion log,
      // or token persistence. Access edge policy remains required at deploy.
      const verify=createAccessVerifier({issuer:config.issuer,audience:config.audience,
        ownerEmail:config.ownerEmail,jwtVerify:jwt(config),now,digestOwner});
      const assertion=request.headers.get("cf-access-jwt-assertion");
      const verified=await verify(request);
      if(!verified)return deny(403,page);
      const verifyOwner=async candidate=>candidate===request&&
        candidate.headers.get("cf-access-jwt-assertion")===assertion&&verified.expiresAt>now()?verified:null;
      const fixed=env.CREWWARD_TEST_A_OWNER;
      if(typeof fixed?.getByName!=="function")return deny(503,page);
      const stub=fixed.getByName(FIXED_DO_NAME);
      const durable={
        read:(key,t)=>stub.read(key,t),
        claim:(key,value)=>stub.claim(key,value),
        finish:(key,id,digest,value,t)=>stub.finish(key,id,digest,value,t)
      };
      const enabled=async()=>sameConfig(config,readTestAConfig(env,parseUrl))===true;
      const bundle=await assets();
      const entry=createPrivateTestAWorker({origin:config.origin,ownerKey,verifyOwner,
        configured:enabled,store:durable,now,assetPaths:bundle.assetPaths,serveAsset:bundle.serveAsset,
        digestQuestion:(id,text)=>digestHex(encodeUtf8(id+"\0"+text)),
        dispatchQuestion:async(text)=>{
          // Core calls only after a durable single claim. Provider adapter
          // receives only fixed, snapshotted server config and one invocation.
          if(await enabled()!==true)throw generic();
          const send=createQuestionProvider({binding:{enabled:true,routineId:config.routineId,
            fireUrl:config.fireUrl,token:config.token},fetchOnce:fetchProvider,
            makeAbortController,scheduleTimeout,cancelTimeout,decodeUtf8});
          return send(text);
        }});
      return await entry(request);
    }catch{return deny(503,page);}
  }});
}
