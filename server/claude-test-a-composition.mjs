// Private v2 exact in-bundle asset manifest verifier. No auth or storage side effects.
const ENTRY="/standalone/index.html";
const DIGEST=/^[a-f0-9]{64}$(?![\s\S])/;
const MIME=Object.freeze({js:"application/javascript",css:"text/css",png:"image/png",
  webp:"image/webp",svg:"image/svg+xml",woff2:"font/woff2"});
const pathMime=p=>{
  if(p===ENTRY)return "text/html; charset=utf-8";
  const m=typeof p==="string"&&/^\/assets\/[A-Za-z0-9_-]+\.(js|css|png|webp|svg|woff2)$(?![\s\S])/.exec(p);
  return m?MIME[m[1]]:null;
};
// Contract: reviewedManifest is the exact reviewed build list, not a client
// input. Built bytes are supplied from generated module code. Digest must be a
// standard trusted SHA-256 implementation. No filesystem or asset network.
// Conservative app caps are policy proposals, NOT measured Workers limits.
export async function createExactBundledAssets({reviewedManifest,entries,digestHex,
  makeResponse,maxFileBytes=2_097_152,maxTotalBytes=16_777_216}){
  if(!Array.isArray(entries)||!Array.isArray(reviewedManifest)||entries.length<1||
    entries.length>129||entries.length!==reviewedManifest.length||
    typeof digestHex!=="function"||typeof makeResponse!=="function"||
    !Number.isSafeInteger(maxFileBytes)||!Number.isSafeInteger(maxTotalBytes)||
    maxFileBytes<1||maxTotalBytes<maxFileBytes)throw Error("invalid asset manifest");
  const reviewed=new Map();
  for(const r of reviewedManifest){
    if(!r||!pathMime(r.path)||r.mime!==pathMime(r.path)||typeof r.sha256!=="string"||
      !DIGEST.test(r.sha256)||!Number.isSafeInteger(r.size)||r.size<1||
      r.size>maxFileBytes||reviewed.has(r.path))throw Error("invalid asset manifest");
    reviewed.set(r.path,{mime:r.mime,sha256:r.sha256,size:r.size});
  }
  if(!reviewed.has(ENTRY))throw Error("missing private entry");
  const data=new Map();let total=0;
  for(const e of entries){
    const r=reviewed.get(e?.path);
    if(!r||data.has(e.path)||!(e.bytes instanceof Uint8Array)||
      e.bytes.length!==r.size||r.size>maxTotalBytes-total)throw Error("asset mismatch");
    const bytes=new Uint8Array(e.bytes);
    if(await digestHex(bytes)!==r.sha256)throw Error("asset digest mismatch");
    data.set(e.path,{bytes,mime:r.mime});total+=r.size;
  }
  if(data.size!==reviewed.size)throw Error("asset mismatch");
  const assetPaths=Object.freeze([...data.keys()].filter(p=>p!==ENTRY).sort());
  return Object.freeze({assetPaths,totalBytes:total,serveAsset(path){
    const e=data.get(path);
    if(!e)return makeResponse(null,{status:404,headers:{"cache-control":"no-store"}});
    return makeResponse(new Uint8Array(e.bytes),{status:200,headers:{"content-type":e.mime}});
  }});
}
