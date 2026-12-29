// Owner-only v2 Worker HTTP adapter. No provider transport or credentials here.
import {createQuestionLauncher} from "./claude-test-a-offline.mjs";
const CACHE="no-store, private";
const EMAIL=/^[^\s@\x00-\x1f\x7f*]{1,128}@[^\s@\x00-\x1f\x7f*]{1,128}$(?![\s\S])/;
const json=(status,body={available:false})=>new Response(JSON.stringify({
  version:2,feature:"claude-test-a",...body}),{status,headers:{
  "content-type":"application/json","cache-control":CACHE,
  "x-content-type-options":"nosniff","referrer-policy":"no-referrer",
  "cross-origin-resource-policy":"same-origin","x-robots-tag":"noindex, nofollow",
  "content-security-policy":"default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
}});
export function ownerKeyFor(email){return typeof email==="string"&&EMAIL.test(email)?email.toLowerCase():null;}
function exactOrigin(value,issuer=false){
  try{const u=new URL(value);return typeof value==="string"&&u.origin===value&&
    u.protocol==="https:"&&!u.port&&!u.username&&!u.password&&
    (!issuer||/^[a-z0-9-]+\.cloudflareaccess\.com$(?![\s\S])/.test(u.hostname));}
  catch{return false;}
}
export function pageDenied(status){
  const message=status===403?"Sign in with the approved Cloudflare Access account, then reload this page. If access still fails, contact the site owner.":
    "Test A is not available right now. Check with the site owner before trying again.";
  return new Response("<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>Private CrewWard</title><main><h1>CrewWard is private</h1><p>"+message+"</p></main></html>",
    {status,headers:{"content-type":"text/html; charset=utf-8","cache-control":CACHE,
    "x-content-type-options":"nosniff","referrer-policy":"no-referrer",
    "cross-origin-resource-policy":"same-origin","x-robots-tag":"noindex, nofollow",
    "content-security-policy":"default-src 'none'; frame-ancestors 'none'; base-uri 'none'"}});
}
// The reviewed jose wrapper verifies cryptographic signature with fixed issuer
// keys, audience and normal provider lifetime. No browser/Midas flag, no guessed
// subject, no ctx.access or user_uuid dependence. Service credentials lack a
// verified owner email/nonempty human subject and are denied. Owner email is
// case-insensitive exact match; no domain/wildcard policy.
export function createAccessVerifier({issuer,audience,ownerEmail,jwtVerify,now,digestOwner,refuseAudience}){
  const ownerKey=ownerKeyFor(ownerEmail);
  if(!exactOrigin(issuer,true)||typeof audience!=="string"||!audience||
    audience===refuseAudience||!ownerKey||typeof jwtVerify!=="function"||typeof now!=="function"||typeof digestOwner!=="function")
    throw Error("invalid Access config");
  return async function verify(req){
    try{
      const token=req?.headers?.get("cf-access-jwt-assertion");
      if(typeof token!=="string"||token.length<1||token.length>8192||token.includes(","))return null;
      const {payload:p,protectedHeader:h}=await jwtVerify(token,Object.freeze({
        issuer,audience,algorithms:["RS256"],clockTolerance:0,
        requiredClaims:["iss","aud","sub","email","exp","nbf","type"]
      }));
      const t=now(),audOk=p?.aud===audience||
        (Array.isArray(p?.aud)&&p.aud.includes(audience)&&p.aud.every(x=>typeof x==="string"&&x));
      if(!Number.isSafeInteger(t)||h?.alg!=="RS256"||typeof h?.kid!=="string"||!h.kid||
        p?.iss!==issuer||!audOk||(refuseAudience!==undefined&&[p.aud].flat().includes(refuseAudience))||p.type!=="app"||ownerKeyFor(p.email)!==ownerKey||
        typeof p.sub!=="string"||!p.sub||p.sub.length>256||/[\u0000-\u001f\u007f-\u009f]/.test(p.sub)||
        p.service_token_status===true||p.service_token_id||
        !Number.isSafeInteger(p.exp)||!Number.isSafeInteger(p.nbf)||
        !Number.isSafeInteger(p.exp*1000)||!Number.isSafeInteger(p.nbf*1000)||
        p.exp<=p.nbf||p.nbf*1000>t||p.exp*1000<=t)return null;
      const key=await digestOwner(ownerKey);
      return typeof key==="string"&&/^[a-f0-9]{64}$(?![\s\S])/.test(key)?{ownerKey:key,verified:true,human:true,expiresAt:p.exp*1000}:null;
    }catch{return null;}
  };
}
// Exact canonical JSON from the browser's JSON.stringify. Byte cap applies
// before parsing; canonical form prevents duplicate keys or alternate payload
// syntax. Plain question text remains exact and transient.
async function boundedBody(req){
  const length=req.headers.get("content-length");
  if(length!==null&&(!/^\d+$(?![\s\S])/.test(length)||Number(length)>8192))return null;
  if(req.headers.get("content-encoding")!==null&&req.headers.get("content-encoding")!=="identity")
    return null;
  if(!req.body)return null;
  const reader=req.body.getReader(),chunks=[];let count=0,iterations=0;
  try{
    for(;;){
      const {done,value}=await reader.read();if(done)break;
      if(!(value instanceof Uint8Array)||value.length>8192-count||++iterations>128){
        await reader.cancel();return null;
      }
      chunks.push(value);count+=value.length;
    }
    const bytes=new Uint8Array(count);let at=0;
    for(const c of chunks){bytes.set(c,at);at+=c.length;}
    const raw=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    const b=JSON.parse(raw);
    return b&&typeof b==="object"&&!Array.isArray(b)&&JSON.stringify(b)===raw?b:null;
  }catch{return null;}finally{reader.releaseLock();}
}
export function createPrivateTestAWorker({origin,ownerKey,verifyOwner,configured,
  store,digestQuestion,dispatchQuestion,now,assetPaths,serveAsset,issueCode,pendingMs,visibleMs,buildId}){
  if(!exactOrigin(origin)||!Array.isArray(assetPaths)||assetPaths.length>128||
    assetPaths.some(x=>typeof x!=="string"||!/^\/assets\/[A-Za-z0-9_-]+\.(?:js|css|png|webp|svg|woff2)$(?![\s\S])/.test(x))||
    new Set(assetPaths).size!==assetPaths.length||typeof serveAsset!=="function")
    throw Error("invalid standalone config");
  if(buildId!==undefined&&(typeof buildId!=="string"||!/^[a-f0-9]{64}(?![\s\S])/.test(buildId)))throw Error("invalid build identity");
  const assets=new Set(assetPaths);
  const launcher=createQuestionLauncher({origin,ownerKey,verifyOwner:r=>verifyOwner(r.request),
    configured,store,digestQuestion,dispatchQuestion,now,...(issueCode===undefined?{}:{issueCode}),
    ...(pendingMs===undefined?{}:{pendingMs}),...(visibleMs===undefined?{}:{visibleMs})});
  async function enabled(){try{return await configured()===true;}catch{return false;}}
  async function authorized(req){
    try{const a=await verifyOwner(req);return a?.verified===true&&a?.human===true&&
      a.ownerKey===ownerKey&&Number.isSafeInteger(a.expiresAt)&&a.expiresAt>now();}catch{return false;}
  }
  return async function handle(req){
    let u;try{u=new URL(req.url);}catch{return json(400);}
    const page=u.pathname==="/admin"||u.pathname==="/admin/";
    const refuse=status=>page?pageDenied(status):json(status);
    if(u.origin!==origin||u.username||u.password||u.search||u.hash)return refuse(403);
    const isApi=u.pathname==="/api/claude-test-a/status"||u.pathname==="/api/claude-test-a/launch";
    if(!isApi&&!page&&!assets.has(u.pathname))return json(404);
    if(!await authorized(req))return refuse(403);
    if(!await enabled())return refuse(503);
    if(isApi){
      const headerOrigin=req.headers.get("origin");
      if((headerOrigin!==null&&headerOrigin!==origin)||req.headers.get("sec-fetch-site")==="cross-site")
        return json(403);
      const contentType=req.headers.get("content-type");let body=null;
      if(req.method==="POST"){
        if(headerOrigin!==origin||contentType!=="application/json")return json(403);
        body=await boundedBody(req);if(!body)return json(400,{available:true,error:"invalid-request"});
      }
      let r;try{r=await launcher({request:req,path:u.pathname,method:req.method,
        origin:headerOrigin,fetchSite:req.headers.get("sec-fetch-site"),contentType,body});}
      catch{return json(503);}
      // The definitive clock refusal has a closed v2 response shape. Older
      // pages require exactly these keys to clear the newly attempted id and
      // restore any earlier unknown. Never turn another refusal into this code.
      const clockRefusal=r.status===400&&r.body?.error==="request-clock-ahead";
      return json(r.status,r.body?.available===true&&buildId&&!clockRefusal?{...r.body,buildId}:r.body);
    }
    if(req.method!=="GET")return refuse(405);
    const path=page?"/standalone/index.html":u.pathname;
    try{
      const r=await serveAsset(path);
      if(!await authorized(req))return refuse(403);
      if(!await enabled()||r?.status!==200||r.redirected||r.headers.has("location"))
        return refuse(503);
      const ct=r.headers.get("content-type");if(!ct)return refuse(503);
      return new Response(r.body,{status:200,headers:{
        "content-type":ct,"cache-control":CACHE,"x-content-type-options":"nosniff",
        "referrer-policy":"no-referrer","cross-origin-resource-policy":"same-origin",
        "x-robots-tag":"noindex, nofollow",
        "content-security-policy":"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'"
      }});
    }catch{return refuse(503);}
  };
}
