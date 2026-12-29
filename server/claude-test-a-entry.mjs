// Private candidate owner-only v2 Worker entry. Do not deploy from this
// file alone. Production requires owner approval, reviewed exact generated
// asset module, pinned jose, fixed SQLite binding and verified Access policy.
// No Static Assets router, scheduled handler, event, generic proxy or fake auth.
import {createLocalJWKSet,jwtVerify} from "jose";
import {reviewedManifest,entries,buildId} from "./claude-test-a-assets.generated.mjs";
import {createEntryRuntime} from "./claude-test-a-entry-core.mjs";
export {CrewWardTestAOwner} from "./claude-test-a-owner-do.mjs";
if(typeof buildId!=="string"||! /^[a-f0-9]{64}(?![\s\S])/.test(buildId))throw Error("missing reviewed build identity");
const runtime=createEntryRuntime({
  reviewedManifest,entries,buildId,createLocalJWKSet,jwtVerify,
  digestHex:async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
    b=>b.toString(16).padStart(2,"0")).join(""),
  makeResponse:(body,init)=>new Response(body,init),parseUrl:value=>new URL(value),
  fetchPublicKeys:(url,init)=>fetch(url,init),
  fetchProvider:(url,init)=>fetch(url,init),
  makeAbortController:()=>new AbortController(),scheduleTimeout:(fn,ms)=>setTimeout(fn,ms),
  cancelTimeout:id=>clearTimeout(id),decodeUtf8:bytes=>new TextDecoder("utf-8",{fatal:true}).decode(bytes),
  encodeUtf8:text=>new TextEncoder().encode(text),now:()=>Date.now(),
  randomBytes:n=>crypto.getRandomValues(new Uint8Array(n))
});
export default {fetch(request,env){return runtime.fetch(request,env);}};
