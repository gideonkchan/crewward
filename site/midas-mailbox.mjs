import {staffSessionUrl} from './midas-admin.mjs';

const ID = /^[a-z0-9_-]{16,128}$/i;
const DATE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_.~+\/-]{1,4096}={0,2}$/;
const MAX_RESPONSE = 8192;
const text = (v,n) => typeof v === 'string' && v.trim() && v.length <= n &&
  !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v) ? v : null;
const instant = v => typeof v === 'string' && DATE.test(v) &&
  Number.isFinite(Date.parse(v)) ? v : null;
const rejected = (kind,httpStatus) => Number.isInteger(httpStatus) && httpStatus >= 400 && httpStatus <= 599
  ? {kind,httpStatus} : {kind};

export function mailboxUrl(meta) {
  return staffSessionUrl(meta) ? meta + '/crewward-mailbox' : null;
}

export function mailboxState(v) {
  if (!v || Array.isArray(v) || typeof v !== 'object' || v.enabled !== true) return null;
  if (v.state === 'empty') return {state:'empty'};
  if (!['waiting','answered'].includes(v.state) ||
      typeof v.receipt !== 'string' || !ID.test(v.receipt)) return null;
  const q = text(v.question,600);
  const askedAt = instant(v.askedAt);
  if (!q || !askedAt) return null;
  const base = {state:v.state,receipt:v.receipt,question:q,askedAt};
  if (v.state === 'waiting') return base;
  const answer = text(v.answer,1800);
  const answeredAt = instant(v.answeredAt);
  if (!answer || !answeredAt || Date.parse(answeredAt) < Date.parse(askedAt)) return null;
  return {...base,answer,answeredAt};
}

async function limitedJson(res) {
  if (!res.headers.get('content-type')?.toLowerCase().startsWith('application/json') ||
      Number(res.headers.get('content-length')) > MAX_RESPONSE || !res.body) throw Error();
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8',{fatal:true});
  let bytes = 0, output = '';
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE) throw Error();
      output += decoder.decode(value,{stream:true});
    }
    return JSON.parse(output + decoder.decode());
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
}

// In-memory session only. Redirects, other API origins, and absent server authorization fail closed.
function createSession(meta, initialBearer, initialOwnerProof, send, needsProof) {
  const url = mailboxUrl(meta);
  let bearer = typeof initialBearer === 'string' && TOKEN.test(initialBearer) ? initialBearer : null;
  let ownerProof = typeof initialOwnerProof === 'string' && TOKEN.test(initialOwnerProof) ? initialOwnerProof : null;
  initialBearer = initialOwnerProof = null;
  let active;
  const end = () => {bearer = ownerProof = null; active?.abort();};
  async function request(body) {
    if (!url || !bearer || (needsProof && !ownerProof)) return rejected('disabled');
    if (active) return rejected('busy');
    const ctrl = active = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 7000);
    try {
      const res = await send(url,{
        method:body ? 'POST' : 'GET',
        headers:{authorization:'Bearer ' + bearer,...(needsProof ? {'X-CrewWard-Owner-Proof':ownerProof} : {}),...(body ? {'content-type':'application/json'} : {})},
        ...(body ? {body:JSON.stringify(body)} : {}),
        signal:ctrl.signal,
        credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
      });
      if (!bearer) return rejected('ended');
      // Only explicit failed sends expose a classified HTTP status. Keep the
      // existing read and clear result contracts unchanged.
      const rejectResponse = kind => rejected(kind,body?.action === 'ask' ? res.status : undefined);
      if (res.status === 401 || res.status === 403) {
        end();
        return rejectResponse('denied');
      }
      if (res.status === 404) {
        end();
        return rejectResponse('disabled');
      }
      if (res.status === 409) return rejectResponse('conflict');
      if (res.status === 429) return rejectResponse('limited');
      if (!res.ok) return rejectResponse('unavailable');
      const data = mailboxState(await limitedJson(res));
      if (!bearer) return rejected('ended');
      if (!data) return rejected('unavailable');
      if ((body?.action === 'ask' && (data.state === 'empty' || data.question !== body.question)) ||
          (body?.action === 'clear' && data.state !== 'empty')) return rejected('conflict');
      return {kind:'ready',data};
    } catch {
      return rejected(bearer ? 'unavailable' : 'ended');
    } finally {
      clearTimeout(timeout);
      active = null;
    }
  }
  return {
    read:() => request(),
    ask:(question,idempotencyKey,requestedAt) => text(question,600) && typeof idempotencyKey === 'string' &&
      UUID_V4.test(idempotencyKey) && Number.isSafeInteger(requestedAt) && requestedAt > 0
      ? request({action:'ask',question:question.trim(),idempotencyKey,requestedAt}) : Promise.resolve(rejected('invalid')),
    clear:receipt => typeof receipt === 'string' && ID.test(receipt)
      ? request({action:'clear',receipt}) : Promise.resolve(rejected('invalid')),
    end,
  };
}

 // Legacy pairing prototype remains separately testable, not used by the page.
export function createMailboxSession(meta,bearer,ownerProof,send=globalThis.fetch) {
  return createSession(meta,bearer,ownerProof,send,true);
}
// Password-only pilot backend still verifies the exact site's current admin
// bearer and authorized project on every request. Never attach an owner proof.
export function createAdminMailboxSession(meta,bearer,send=globalThis.fetch) {
  return createSession(meta,bearer,undefined,send,false);
}
