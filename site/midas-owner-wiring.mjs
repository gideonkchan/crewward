import {staffSessionUrl} from './midas-admin.mjs';
import {createMailboxSession,createAdminMailboxSession} from './midas-mailbox.mjs';
import {prototypePairOwner,PairingAccessError} from './owner-pairing-prototype.mjs';

import {midasBuild, hasMidasStaff, rememberMidasProof, hasMidasProof} from './midas-build-policy.mjs';
const MAX_RECEIPT_BYTES = 8192;
const MAX_CLOCK_WINDOW = 300_000;
const MAX_PRESENTATION = 120_000;
const TOKEN = /^[A-Za-z0-9_.~+\/-]{1,4096}={0,2}$/;
const NONCE = /^[a-f0-9]{64}$/;

function rejectDefiniteAccess(response) {
  if (response.redirected) return;
  if (response.status === 401 || response.status === 403) throw new PairingAccessError('denied');
  if (response.status === 404) throw new PairingAccessError('disabled');
}

async function ownerReceipt(response, now) {
  rejectDefiniteAccess(response);
  if (response.status !== 200 || response.redirected || !response.body ||
      !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') ||
      Number(response.headers.get('content-length')) > MAX_RECEIPT_BYTES) return null;
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', {fatal:true});
  let size = 0, text = '';
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RECEIPT_BYTES) return null;
      text += decoder.decode(value,{stream:true});
    }
    const receipt = JSON.parse(text + decoder.decode());
    if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) ||
        Object.keys(receipt).sort().join(',') !== 'expiresAt,proof' ||
        typeof receipt.proof !== 'string' || !TOKEN.test(receipt.proof) ||
        !Number.isSafeInteger(receipt.expiresAt)) return null;
    const receivedAt = now();
    if (receipt.expiresAt <= receivedAt || receipt.expiresAt - receivedAt > MAX_CLOCK_WINDOW) return null;
    // A bounded UI deadline only. The protected server validates its signed claims on every request.
    return {proof:receipt.proof,expiresAt:Math.min(receipt.expiresAt,receivedAt+MAX_PRESENTATION)};
  } catch {
    return null;
  } finally {
    void reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

export function buildOwnerMailboxAdapters({enabled,origin,send=globalThis.fetch,view=globalThis.window,
 crypto=globalThis.crypto,now=Date.now,schedule=setTimeout,cancel=clearTimeout}={}) {
  if (enabled !== 'true' || !midasBuild || origin !== midasBuild.origin || typeof send !== 'function') return undefined;
  const redeemUrl = origin+'/api/crewward/redeem';
  const post = (url,body,headers,signal) => send(url,{
    method:'POST',body:JSON.stringify(body),headers:{'content-type':'application/json',...headers},
    signal,credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
  });
  return {
    async pairOwner({endpoint,bearer,signal,deadline,onRequestCode}={}) {
      if (!staffSessionUrl(endpoint) || typeof bearer !== 'string' || !TOKEN.test(bearer))
        throw Error('Owner pairing unavailable');
      const pair = prototypePairOwner({
        midasOrigin:origin,view,crypto,now,schedule,cancel,
        externalDeadline:()=>Number.isFinite(deadline)?deadline:Infinity,
        begin:async ({nonce,bearer:session,signal})=>{
          if (!NONCE.test(nonce) || !(await hasMidasStaff(endpoint,session)) || signal.aborted) throw Error('Owner pairing unavailable');
          const r=await post(endpoint+'/crewward-pairing',{nonce},{authorization:'Bearer '+session},signal);
          rejectDefiniteAccess(r);
          if (r.status !== 204 || r.redirected) throw Error('Owner pairing unavailable');
        },
        redeem:async ({code,nonce,adminBearerSha256,signal})=>{
          return ownerReceipt(await post(redeemUrl,{code,nonce,adminBearerSha256},{},signal),now);
        },
      });
      if (!pair) throw Error('Owner pairing unavailable');
      const receipt = await pair({bearer,signal,onRequestCode});
      if (!(await rememberMidasProof(endpoint,bearer,receipt)) || signal?.aborted) throw Error('Owner pairing unavailable');
      return receipt;
    },
    connectMailbox:(endpoint,bearer,ownerProof)=>createMailboxSession(endpoint,bearer,ownerProof,
      async (url,options)=>{
        if (url !== endpoint+'/crewward-mailbox' ||
            !(await hasMidasProof(endpoint,bearer,ownerProof)) || options.signal.aborted) {
          return new Response(null,{status:403});
        }
        return send(url,options);
      }),
  };
}

 // The published page opts into this adapter only under its exact build policy.
// The verified staff receipt is required in memory, and the server is the
// authorization boundary for every read, ask and clear. No owner proof or popup.
export function buildAdminMailboxAdapters({enabled,origin,send=globalThis.fetch}={}) {
  if (enabled !== 'true' || !midasBuild || origin !== midasBuild.origin || typeof send !== 'function') return undefined;
  return {connectMailbox:(endpoint,bearer)=>createAdminMailboxSession(endpoint,bearer,
    async (url,options)=>{
      if (url !== endpoint+'/crewward-mailbox' || !(await hasMidasStaff(endpoint,bearer)) || options.signal.aborted)
        return new Response(null,{status:403});
      return send(url,options);
    })};
}
