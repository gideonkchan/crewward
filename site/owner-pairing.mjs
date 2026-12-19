// Local handshake primitive only. The actual Midas owner confirmer and atomic
// durable nonce store are not wired; production must not enable this adapter.
import {staffSessionUrl} from './midas-admin.mjs';

const MIDAS = 'https://www.midasapp.ai';
const CHANNEL = 'crewward-owner-pairing-v1';
const MAX_AGE_MS = 120_000;

export function createOwnerPairing({page, confirmationUrl, timeoutMs = MAX_AGE_MS, crypto = globalThis.crypto}) {
  let url;
  try { url = new URL(confirmationUrl); } catch { return null; }
  if (url.origin !== MIDAS || url.username || url.password || url.search || url.hash || !page?.open ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_AGE_MS) return null;
  return function pairOwner({endpoint, bearer, signal}) {
    if (!staffSessionUrl(endpoint) || typeof bearer !== 'string' || !bearer ||
        signal?.aborted || !crypto?.subtle || !crypto?.getRandomValues) return Promise.reject(new Error('Owner pairing unavailable'));
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(32)), b=>b.toString(16).padStart(2,'0')).join('');
    // Called from the user's click so popup opening need not wait for SHA-256.
    const popup = page.open(url.href, '_blank', 'popup');
    if (!popup) return Promise.reject(new Error('Owner pairing window unavailable'));
    return new Promise((resolve, reject) => {
      let ended = false, ready = false, sent = false, digest, timer;
      const finish = (confirmation) => {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        page.removeEventListener('message', onMessage);
        signal?.removeEventListener('abort', abort);
        try { popup.close(); } catch { /* no proof is retained */ }
        if (confirmation) resolve(confirmation); else reject(new Error('Owner confirmation incomplete'));
      };
      const abort = () => finish();
      const send = () => {
        if (ended || sent || !ready || !digest) return;
        sent = true;
        try { popup.postMessage({channel:CHANNEL,kind:'challenge',nonce,bearerDigest:digest}, MIDAS); }
        catch { finish(); }
      };
      function onMessage(event) {
        if (ended || event.origin !== MIDAS || event.source !== popup || event.data?.channel !== CHANNEL) return;
        const {kind} = event.data;
        if (kind === 'ready') { ready = true; send(); return; }
        if (!sent || event.data.nonce !== nonce) return;
        if (kind === 'rejected') return finish();
        if (kind !== 'confirmed') return;
        const {proof, expiresAt} = event.data;
        const now = Date.now();
        if (typeof proof === 'string' && proof.length >= 16 && proof.length <= 4096 &&
            /^[A-Za-z0-9._~-]+$/.test(proof) && Number.isSafeInteger(expiresAt) &&
            expiresAt > now && expiresAt - now <= 300_000) finish({proof, expiresAt});
      }
      page.addEventListener('message', onMessage);
      signal?.addEventListener('abort', abort, {once:true});
      timer = setTimeout(abort, timeoutMs);
      if (signal?.aborted) return abort();
      const bytes = new TextEncoder().encode(bearer);
      // Neither the raw staff credential nor proof enters the popup URL.
      void crypto.subtle.digest('SHA-256', bytes).then(result=>{
        if (ended) return;
        digest = Array.from(new Uint8Array(result), b=>b.toString(16).padStart(2,'0')).join('');
        send();
      }, abort).finally(()=>bytes.fill(0));
    });
  };
}
