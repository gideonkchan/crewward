// v2 asset-only fixture. Digest injected; actual generated build and bytes
// verified independently by CA, no network or authentication here.
const ENTRY="/standalone/index.html",JS="/assets/private-a.js",CSS="/assets/private-b.css";
const eq=(a,b)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error("assertion mismatch");};
const yes=v=>{if(!v)throw Error("assertion failed");};
const no=async f=>{let threw=false;try{await f();}catch{threw=true;}yes(threw);};
const bytes=s=>Uint8Array.from(Array.from(s,x=>x.charCodeAt(0)));
const makeResponse=(body,init={})=>({body,status:init.status??200,headers:init.headers??{}});
const digestHex=async a=>Array.from(a).reduce((x,y)=>(x+y)%16,0).toString(16).repeat(64);
async function fixture(){
 const entries=[{path:ENTRY,bytes:bytes("<html>private</html>")},{path:JS,bytes:bytes("module")},{path:CSS,bytes:bytes("style")}];
 const reviewedManifest=[];
 for(const [i,e] of entries.entries())reviewedManifest.push({path:e.path,size:e.bytes.length,
   mime:["text/html; charset=utf-8","application/javascript","text/css"][i],sha256:await digestHex(e.bytes)});
 return {entries,reviewedManifest,digestHex,makeResponse};
}
export async function runTests({createExactBundledAssets}){
 const out=[];async function test(name,fn){try{await fn();out.push({name,passed:true});}catch(e){out.push({name,passed:false,error:String(e)});}}
 await test("exact reviewed manifest immutable copies and only explicit generated paths",async()=>{
   const f=await fixture(),assets=await createExactBundledAssets(f);
   eq(assets.assetPaths,[JS,CSS]);eq(assets.totalBytes,f.entries.reduce((n,e)=>n+e.bytes.length,0));
   const first=assets.serveAsset(JS);eq(first.status,200);eq(first.headers["content-type"],"application/javascript");
   const expected=Array.from(first.body);first.body[0]=0;f.entries[1].bytes[0]=0;eq(Array.from(assets.serveAsset(JS).body),expected);
   for(const path of ["/","/site/admin-route.mjs","/assets/not-present.js",JS+"?x"])eq(assets.serveAsset(path).status,404);
 });
 await test("missing/extra/duplicate/unknown/mime/digest/corrupt file refuses entire bundle",async()=>{
   for(const mutate of [f=>f.entries.pop(),f=>f.entries.push(f.entries[0]),f=>{f.reviewedManifest[0].path="/index.html";},
     f=>{f.reviewedManifest[1].mime="text/html";},f=>{f.reviewedManifest[1].sha256="f".repeat(64);},
     f=>{f.entries[1].bytes=bytes("tampered");},f=>{f.reviewedManifest[1].path="/assets/../private-a.js";},
     f=>{f.entries[1].path="/assets/other.js";},f=>{f.reviewedManifest[1].path=f.reviewedManifest[0].path;}]){const f=await fixture();mutate(f);await no(()=>createExactBundledAssets(f));}
 });
 await test("manifest path/digest trailing controls rejected and conservative byte caps",async()=>{
   for(const suffix of ["\n","\r","\u2028","\u2029"]){const f=await fixture();f.entries[1].path+=suffix;f.reviewedManifest[1].path+=suffix;await no(()=>createExactBundledAssets(f));
     const g=await fixture();g.reviewedManifest[1].sha256+=suffix;await no(()=>createExactBundledAssets(g));}
   const f=await fixture();await no(()=>createExactBundledAssets({...f,maxFileBytes:1,maxTotalBytes:100}));
   await no(()=>createExactBundledAssets({...f,maxFileBytes:20,maxTotalBytes:20}));
 });
 return out;
}
