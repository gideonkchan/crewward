// PRIVATE PROTOTYPE ONLY. Not imported by the app and supplies no HTTP adapters.
// Only fixed, sanitized server refusal categories cross this local seam.
export class PairingAccessError extends Error {
 constructor(kind) {
   super('Owner pairing not confirmed.');
   this.kind = kind === 'disabled' ? 'disabled' : 'denied';
 }
}
export const channelPrefix='midas-crewward-pairing-v1:';
const domain='midas:crewward-pairing-nonce:v1:';
const codeShape=/^[A-Za-z0-9_-]{43}$/;
const hexBuffer=buffer=>Array.from(new Uint8Array(buffer),x=>x.toString(16).padStart(2,'0')).join('');
export async function pairingChallenge(nonce,crypto=globalThis.crypto){
 if(typeof nonce!=='string'||!/^[A-Za-z0-9_-]{32,128}$/.test(nonce))throw new Error('Invalid local pairing nonce');
 return hexBuffer(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(domain+nonce)));
}

// The short code is a display-only comparison aid. Never use it for matching,
// authorization, transfer, persistence or replacing the full pairing challenge.
export async function pairingRequestCode(challenge,crypto=globalThis.crypto){
 if(typeof challenge!=='string'||challenge.length!==64||!/^[a-f0-9]{64}$/.test(challenge))throw new Error('Invalid local pairing challenge');
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(challenge));
 return hexBuffer(hash).slice(0,6).toUpperCase();
}

export function prototypePairOwner({begin,redeem,midasOrigin,view=globalThis.window,crypto=globalThis.crypto,
 now=Date.now, schedule=setTimeout, cancel=clearTimeout, update=()=>{}, externalDeadline=()=>Infinity}={}){
 if(typeof begin!=='function'||typeof redeem!=='function'||!view?.BroadcastChannel||
    !crypto?.subtle||!crypto?.getRandomValues||typeof midasOrigin!=='string')return;
 const origin=new URL(midasOrigin);
 if(origin.origin!==midasOrigin||origin.protocol!=='https:')throw new Error('Midas origin must be fixed HTTPS origin');
 let active=false;
 return ({bearer,signal,onRequestCode}={})=>new Promise((resolve,reject)=>{
   if(active||typeof bearer!=='string'||!bearer||signal?.aborted)return reject(new Error('Owner pairing unavailable'));
   let popup, channel, timer, done=false, armed=false, used=false, nonce, adminBearerSha256;
   const request=new AbortController();
   const showCode=(code,until)=>{
     try{onRequestCode?.(code,until);}catch{/* A display callback is not part of authorization. */}
   };
   const finish=(failure,response)=>{
     if(done)return;done=true;active=false;showCode();
     signal?.removeEventListener('abort',abort);
     if(timer!==undefined)cancel(timer);
     request.abort();channel?.close();
     try{if(!popup?.closed)popup?.close();}catch{/* COOP may have severed the reference */}
     bearer=nonce=adminBearerSha256=undefined;
     if(failure){const error=failure instanceof PairingAccessError ? failure : new Error(failure);update(error.message);reject(error);}
     else{update('Synthetic pairing exchange complete.');resolve(response);}
   };
   const abort=()=>finish('Owner pairing cancelled. Start again to confirm.');
   const deadline=Math.min(now()+120_000,externalDeadline());
   const notCurrent=()=>done||request.signal.aborted||now()>=deadline;
   const expire=()=>finish('Owner pairing expired. Start again and explicitly confirm. An unsent draft is not sent.');
   if(!(deadline>now()))return expire();
   try {
     // Open synchronously on explicit gesture. No reads or messages through opener.
     popup=view.open('about:blank','_blank','popup');
     if(!popup)return finish('Could not open the confirmation window. Start again.');
     active=true;signal?.addEventListener('abort',abort,{once:true});
     timer=schedule(expire,deadline-now());
   }catch{return finish('Could not open the confirmation window. Start again.');}
   void(async()=>{
     try{
       nonce=hexBuffer(crypto.getRandomValues(new Uint8Array(32)).buffer);
       const c=await pairingChallenge(nonce,crypto);
       if(notCurrent())return expire();
       adminBearerSha256=hexBuffer(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(bearer)));
       if(notCurrent())return expire();
       channel=new view.BroadcastChannel(channelPrefix+c);
       channel.onmessage=async({data})=>{
         if(!armed||used||done||typeof data?.code!=='string'||!codeShape.test(data.code)||data.c!==c||Object.keys(data).length!==2)return;
         if(notCurrent())return expire();
         used=true;channel.close();
         try{
           const result=await redeem({code:data.code,nonce,adminBearerSha256,signal:request.signal});
           if(notCurrent())return expire();
           if(typeof result?.proof!=='string'||!result.proof||!Number.isSafeInteger(result.expiresAt)||
             result.expiresAt<=now()||result.expiresAt-now()>120_000)throw new Error('Malformed fixture receipt');
           finish(null,result);
         }catch(error){if(notCurrent())return expire();finish(error instanceof PairingAccessError ? error : 'Owner pairing not confirmed. Start again. No question was sent.');}
       };
       // Intentionally no endpoint names or network semantics; future review owns both adapters.
       await begin({nonce,adminBearerSha256,bearer,signal:request.signal});
       bearer=undefined;
       if(notCurrent())return expire();
       const confirm=new URL('/crewward/pair',origin.origin);
       confirm.searchParams.set('c',c);
       armed=true;popup.location.replace(confirm.href);
       update('Confirm workspace owner access in the separate Midas window.');
       // The popup and protocol are already armed. Never wait for this optional
       // display digest, and never publish its result after redemption begins.
       if(typeof onRequestCode==='function'){
         void pairingRequestCode(c,crypto).then(displayCode=>{
           if(!notCurrent()&&armed&&!used)showCode(displayCode,deadline);
         },()=>{/* An unavailable display aid is not a proof failure. */});
       }
     }catch(error){if(notCurrent())return expire();finish(error instanceof PairingAccessError ? error : 'Owner pairing not confirmed. Start again. No question was sent.');}
   })();
 });
}
