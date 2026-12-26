import {rememberMidasStaff, trustedStaffSessionUrl, beginMidasStaffCheck} from './midas-build-policy.mjs';

export const staffSessionUrl = trustedStaffSessionUrl;

export async function checkAdminCode(meta, code, send = globalThis.fetch, receiveSession) {
  const url = staffSessionUrl(meta);
  if (!url) return {kind:'unavailable'};
  if (typeof code !== 'string' || !code) return {kind:'rejected'};
  const epoch = typeof receiveSession === 'function' ? beginMidasStaffCheck() : undefined;
  try {
    const result = await send(url,{
      method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code}),
      credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
    });
    if (result.status === 401 || result.status === 403) return {kind:'rejected'};
    if (result.status === 429) return {kind:'limited'};
    if (result.status === 400) return {kind:'blocked'};
    if (!result.ok) return {kind:'unavailable'};
    const received = await result.json();
    if (received?.role !== 'admin') return {kind:'rejected'};
    if (typeof received.token !== 'string' || !received.token || !Number.isSafeInteger(received.expiresInSeconds) || received.expiresInSeconds < 1) return {kind:'unavailable'};
    // Return only the sign-in receipt. The inline client may receive the session
    // in memory for the server-authorized mailbox; callers without it discard the bearer.
    const expiresInSeconds = Math.min(received.expiresInSeconds,1800);
    if (typeof receiveSession === 'function') {
      if (!(await rememberMidasStaff(meta,received.token,expiresInSeconds,epoch))) return {kind:'unavailable'};
      receiveSession(received.token);
    }
    return {kind:'accepted',expiresInSeconds};
  } catch {
    return {kind:'unavailable'};
  }
}
