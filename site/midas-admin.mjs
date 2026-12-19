const GATEWAY = 'https://www.midasapp.ai';
const ENDPOINT = /^https:\/\/www\.midasapp\.ai\/api\/site-data\/[A-Za-z0-9_-]{8,64}$/;

export function staffSessionUrl(meta) {
  if (typeof meta !== 'string' || meta.trim() !== meta || !ENDPOINT.test(meta) || !meta.startsWith(GATEWAY + '/')) return null;
  return meta + '/session';
}

export async function checkAdminCode(meta, code, send = globalThis.fetch, receiveSession) {
  const url = staffSessionUrl(meta);
  if (!url) return {kind:'unavailable'};
  if (typeof code !== 'string' || !code) return {kind:'rejected'};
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
    if (typeof receiveSession === 'function') receiveSession(received.token);
    return {kind:'accepted',expiresInSeconds:Math.min(received.expiresInSeconds,1800)};
  } catch {
    return {kind:'unavailable'};
  }
}
